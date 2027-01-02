import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
	execCommand,
	spawnProcess,
	terminateProcess,
} from "@getpaseo/plugin/server";
import type {
	addCommentRpc,
	CiState,
	Comment,
	ciRpc,
	commentsRpc,
	commitsRpc,
	DiffFile,
	DiffFileStatus,
	deleteCommentRpc,
	detailRpc,
	diffRpc,
	editCommentRpc,
	ItemState,
	imageRpc,
	Kind,
	Label,
	ListFilter,
	labelsRpc,
	listRpc,
	MergeInfo,
	MergeMethod,
	mergeRpc,
	PullRequestCommit,
	RepositoryRef,
	searchRpc,
} from "../shared/github";
import {
	COMMENT_LIMIT,
	COMMIT_SHA_PATTERN,
	editLabelsRpc,
	LABEL_LIMIT,
	LIST_LIMIT,
	MAX_COMMENT_CHARS,
	MAX_DIFF_FILES,
	MAX_DIFF_LINES,
	MAX_PR_COMMITS,
	parseAttachment,
	parseRepositoryImage,
	repositoryKey,
} from "../shared/github";

const EXEC_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 50;
const MAX_SHOWN_WORKFLOWS = 8;
/** Maximum page size of the GitHub REST API. */
const COMMIT_PAGE_SIZE = 100;
const MAX_BODY_CHARS = 40_000;
const GH_MAX_BUFFER = 10 * 1024 * 1024;
/** Its base64 form has to fit in `GH_MAX_BUFFER`. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SHOWN_IMAGE_TYPE = /^image\/(?:png|jpeg|gif|webp)$/u;
/**
 * Worst-case JSON/UTF-8 expansion for one full comments response: each body has
 * up to MAX_COMMENT_CHARS UTF-16 code units, which can become six ASCII bytes
 * when JSON-escaped (`\uXXXX`). Metadata fits in the slack.
 */
const JSON_BYTES_PER_CHAR = 6;
const COMMENTS_MAX_BUFFER =
	COMMENT_LIMIT * MAX_COMMENT_CHARS * JSON_BYTES_PER_CHAR + 4 * 1024 * 1024;
const REPOSITORY_CHANGED =
	"The repository changed since this item was loaded. Refresh the panel and try again.";
const PR_REVISION_CHANGED =
	"The pull request changed since it was loaded. Refresh the panel and try again.";
const COMMENT_MAYBE_POSTED =
	"The comment may have been posted. Check the thread before retrying.";
const EDIT_MAYBE_APPLIED =
	"The edit may have been applied. Check the thread before retrying.";
const DELETE_MAYBE_DELETED =
	"The comment may have been deleted. Check the thread before retrying.";
const MERGE_MAYBE_APPLIED =
	"The pull request may have been merged. Check it before retrying.";
const HEX_COLOR = /^[0-9a-f]{6}$/iu;
const RUN_FIELDS =
	"databaseId,workflowDatabaseId,workflowName,name,status,conclusion,url,headBranch,headSha,createdAt,event";

const PR_FIELDS =
	"number,state,title,url,author,headRefName,headRefOid,updatedAt,isDraft";
const ISSUE_FIELDS = "number,state,title,url,author,labels,updatedAt";
const WHITESPACE = /\s+/u;
const CSV_SPECIAL = /[",]/u;
/** A login, a GitHub App (`app/name`, as `gh` prints it) or the viewer. */
const USER_PATTERN = /^(?:@me|(?:app\/)?[\w-]+(?:\[bot\])?)$/u;

type ListResult = RpcOutput<typeof listRpc>;
const cache = new Map<string, ListResult>();
const inFlight = new Map<string, Promise<ListResult>>();

/** Raw `gh --json` object; fields are coerced before they leave this module. */
// biome-ignore lint/suspicious/noExplicitAny: untyped `gh` JSON, coerced field by field.
type Raw = Record<string, any>;

/** The client names a workspace; only the daemon decides which directory that is. */
async function directoryOf(
	{ paseo }: PluginHandlerContext,
	workspaceId: string
): Promise<string> {
	const workspace = await paseo.workspaces.ref(workspaceId).refresh();
	if (!workspace?.workspaceDirectory) {
		throw new Error(`Unknown workspace: ${workspaceId}`);
	}
	return workspace.workspaceDirectory;
}

/** `GH_REPO` would make `gh` ignore the repository of the workspace directory. */
function ghEnv(): NodeJS.ProcessEnv {
	const env = { ...process.env };
	Reflect.deleteProperty(env, "GH_REPO");
	return env;
}

async function ghText(
	cwd: string,
	args: string[],
	maxBuffer = GH_MAX_BUFFER
): Promise<string> {
	try {
		const { stdout } = await execCommand("gh", args, {
			cwd,
			env: ghEnv(),
			timeout: EXEC_TIMEOUT_MS,
			maxBuffer,
		});
		return String(stdout).trim();
	} catch (error) {
		const stderr = String((error as Raw).stderr ?? "").trim();
		throw new Error(stderr || (error as Error).message, { cause: error });
	}
}

async function gh<T = Raw>(
	cwd: string,
	args: string[],
	maxBuffer?: number
): Promise<T> {
	const text = await ghText(cwd, args, maxBuffer);
	return (text ? JSON.parse(text) : []) as T;
}

interface GhWriteMessages {
	failure: (detail: string) => string;
	spawn: string;
	timeout: string;
}

const POST_MESSAGES: GhWriteMessages = {
	timeout: `Posting the comment timed out. ${COMMENT_MAYBE_POSTED}`,
	spawn: "Could not start gh; the comment was not posted.",
	failure: (detail) =>
		detail
			? `Could not post the comment: ${detail}\n\n${COMMENT_MAYBE_POSTED}`
			: `Could not post the comment. ${COMMENT_MAYBE_POSTED}`,
};

const EDIT_MESSAGES: GhWriteMessages = {
	timeout: `Editing the comment timed out. ${EDIT_MAYBE_APPLIED}`,
	spawn: "Could not start gh; the comment was not edited.",
	failure: (detail) =>
		detail
			? `Could not edit the comment: ${detail}\n\n${EDIT_MAYBE_APPLIED}`
			: `Could not edit the comment. ${EDIT_MAYBE_APPLIED}`,
};

const DELETE_MESSAGES: GhWriteMessages = {
	timeout: `Deleting the comment timed out. ${DELETE_MAYBE_DELETED}`,
	spawn: "Could not start gh; the comment was not deleted.",
	failure: (detail) =>
		detail
			? `Could not delete the comment: ${detail}\n\n${DELETE_MAYBE_DELETED}`
			: `Could not delete the comment. ${DELETE_MAYBE_DELETED}`,
};

function labelMessages(partial: boolean): GhWriteMessages {
	const warning = partial
		? "Some label changes were applied. Refresh before retrying."
		: "Label changes may have been applied. Refresh before retrying.";
	return {
		timeout: `Editing labels timed out. ${warning}`,
		spawn: partial
			? `Could not start gh to edit labels. ${warning}`
			: "Could not start gh to edit labels.",
		failure: (detail) =>
			detail
				? `Could not edit labels: ${detail}. ${warning}`
				: `Could not edit labels. ${warning}`,
	};
}

const MERGE_MESSAGES: GhWriteMessages = {
	timeout: `Merging timed out. ${MERGE_MAYBE_APPLIED}`,
	spawn: "Could not start gh; the pull request was not merged.",
	failure: (detail) => {
		if (detail === "HTTP 403") {
			return "GitHub refused the merge (HTTP 403). Check that the gh token can write repository contents and that branch protection lets you merge.";
		}
		if (detail === "HTTP 405") {
			return "GitHub refused the merge (HTTP 405). Check conflicts, required checks, reviews and merge queue rules.";
		}
		if (detail === "HTTP 409") {
			return "The branch changed since this pull request was loaded (HTTP 409). Review the new commits and try again.";
		}
		// Any other 4xx is a rejection too: nothing was merged.
		if (detail.startsWith("HTTP 4")) {
			return `GitHub refused the merge (${detail}). Nothing was merged.`;
		}
		return detail
			? `Could not merge the pull request: ${detail}\n\n${MERGE_MAYBE_APPLIED}`
			: `Could not merge the pull request. ${MERGE_MAYBE_APPLIED}`;
	},
};

const HTTP_STATUS_PATTERN = /\bHTTP\s+(?<status>[1-5]\d{2})\b/iu;
const POSITIVE_INTEGER_PATTERN = /^[1-9]\d*$/u;

/** Only safe, non-payload diagnostic data from stderr may reach the user. */
function safeWriteDetail(stderr: string): string {
	const status = stderr.match(HTTP_STATUS_PATTERN)?.groups?.status;
	return status ? `HTTP ${status}` : "";
}

/**
 * Feeds request data through stdin; comment bodies can exceed the OS command-line
 * limit and must never leak through an error message.
 */
function ghWrite(
	cwd: string,
	args: string[],
	input: string,
	messages: GhWriteMessages
): Promise<string> {
	return new Promise((resolve, reject) => {
		let stdout = "";
		let stderr = "";
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const child = spawnProcess("gh", args, {
			cwd,
			env: ghEnv(),
			stdio: "pipe",
		});
		const finish = (error?: Error) => {
			if (settled) {
				return;
			}
			settled = true;
			if (timer) {
				clearTimeout(timer);
			}
			if (error) {
				reject(error);
			} else {
				resolve(stdout.trim());
			}
		};
		timer = setTimeout(() => {
			void Promise.resolve(terminateProcess(child)).catch(() => undefined);
			finish(new Error(messages.timeout));
		}, EXEC_TIMEOUT_MS);
		child.stdout?.on("data", (chunk: Buffer | string) => {
			stdout += String(chunk);
		});
		child.stderr?.on("data", (chunk: Buffer | string) => {
			stderr += String(chunk);
		});
		child.once("error", (error) => {
			finish(new Error(messages.spawn, { cause: error }));
		});
		child.once("close", (code) => {
			if (code === 0) {
				finish();
				return;
			}
			finish(new Error(messages.failure(safeWriteDetail(stderr))));
		});
		// The child can close before reading stdin, which makes end() emit EPIPE.
		child.stdin?.on("error", () => {
			// Ignore it; the close handler reports the failure.
		});
		child.stdin?.end(input, "utf8");
	});
}

function classify(status: unknown, conclusion: unknown): CiState {
	const st = String(status ?? "").toLowerCase();
	const conc = String(conclusion ?? "").toLowerCase();
	if (st && st !== "completed") {
		return "running";
	}
	if (
		["failure", "timed_out", "action_required", "startup_failure"].includes(
			conc
		)
	) {
		return "failed";
	}
	if (conc === "success") {
		return "passed";
	}
	if (["skipped", "neutral", "cancelled", "stale"].includes(conc)) {
		return "skipped";
	}
	return "none";
}

function aggregate(states: CiState[]): CiState {
	if (states.includes("failed")) {
		return "failed";
	}
	if (states.includes("running")) {
		return "running";
	}
	if (states.includes("passed")) {
		return "passed";
	}
	return "none";
}

/** Newest run per workflow, preferring any run that was not skipped. */
function latestByWorkflow(runs: Raw[]): Raw[] {
	const skipped = (r: Raw) => classify(r.status, r.conclusion) === "skipped";
	const byWorkflow = new Map<string, Raw>();
	for (const run of runs) {
		// A workflow triggered by both push and pull_request has one result per event.
		// Two workflow files can share a display name, so the workflow id comes first.
		const workflow =
			run.workflowDatabaseId || run.workflowName || run.name || run.databaseId;
		const key = `${workflow}:${run.event}`;
		const best = byWorkflow.get(key);
		const newer =
			best &&
			(Date.parse(run.createdAt) || 0) > (Date.parse(best.createdAt) || 0);
		if (
			!best ||
			(skipped(best) && !skipped(run)) ||
			(skipped(best) === skipped(run) && newer)
		) {
			byWorkflow.set(key, run);
		}
	}
	return [...byWorkflow.values()];
}

function labels(raw: unknown): Label[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	return raw.map((l: Raw) => ({
		name: String(l.name ?? ""),
		color: HEX_COLOR.test(l.color) ? l.color : "",
	}));
}

function truncateBody(text: string, label: string): string {
	return text.length > MAX_BODY_CHARS
		? `${text.slice(0, MAX_BODY_CHARS)}\n\n... (${label} truncated)`
		: text;
}

function parseCommentId(value: unknown): number | null {
	if (typeof value === "number") {
		return Number.isSafeInteger(value) && value > 0 ? value : null;
	}
	if (typeof value === "string" && POSITIVE_INTEGER_PATTERN.test(value)) {
		const id = Number(value);
		return Number.isSafeInteger(id) && id > 0 ? id : null;
	}
	return null;
}

function commentDatabaseId(raw: Raw): number | null {
	for (const value of [raw.fullDatabaseId, raw.databaseId, raw.id]) {
		const id = parseCommentId(value);
		if (id !== null) {
			return id;
		}
	}
	return null;
}

function toComment(raw: Raw): Comment | null {
	const databaseId = commentDatabaseId(raw);
	if (databaseId === null) {
		return null;
	}
	const body = String(raw.body ?? "");
	const canEdit = Boolean(raw.viewerCanUpdate);
	return {
		id: String(raw.id ?? ""),
		databaseId,
		author: String(raw.author?.login ?? ""),
		body: truncateBody(body, "comment"),
		// Editing a truncated display body would overwrite the rest of the comment.
		editBody: canEdit && body.length > MAX_BODY_CHARS ? body : null,
		createdAt: String(raw.createdAt ?? ""),
		url: String(raw.url ?? ""),
		isMinimized: Boolean(raw.isMinimized),
		minimizedReason: raw.minimizedReason ? String(raw.minimizedReason) : null,
		canEdit,
		canDelete: Boolean(raw.viewerCanDelete),
	};
}

function itemState(value: unknown): ItemState {
	const state = String(value ?? "").toLowerCase();
	return state === "closed" || state === "merged" ? state : "open";
}

function summary(item: Raw) {
	return {
		number: Number(item.number),
		state: itemState(item.state),
		title: String(item.title ?? ""),
		url: String(item.url ?? ""),
		author: String(item.author?.login ?? ""),
		updatedAt: String(item.updatedAt ?? ""),
	};
}

function toPr(raw: Raw, runs: Raw[]) {
	const headSha = String(raw.headRefOid ?? "");
	const branch = String(raw.headRefName ?? "");
	const matched = runs.filter((r) => r.headSha === headSha);
	const latest = latestByWorkflow(matched);
	return {
		...summary(raw),
		branch,
		headSha,
		isDraft: Boolean(raw.isDraft),
		ciState: aggregate(latest.map((r) => classify(r.status, r.conclusion))),
		hasRuns: latest.length > 0,
	};
}

function toIssue(raw: Raw) {
	return { ...summary(raw), labels: labels(raw.labels).slice(0, 6) };
}

function rejection(result: PromiseSettledResult<unknown>): string | null {
	return result.status === "rejected"
		? String(result.reason?.message ?? result.reason)
		: null;
}

async function readRecentRuns(cwd: string, pin: string[] = []) {
	const runs = await gh<Raw[]>(cwd, [
		"run",
		"list",
		...pin,
		"--limit",
		"200",
		"--json",
		RUN_FIELDS,
	]);
	return { runs, readAt: Date.now() };
}

/** A failed run list costs only the CI states. */
function recentRuns(
	result: PromiseSettledResult<Awaited<ReturnType<typeof readRecentRuns>>>
) {
	return {
		runs: result.status === "fulfilled" ? result.value.runs : [],
		// 0 when the run list fails: any CI read is then newer.
		runsReadAt: result.status === "fulfilled" ? result.value.readAt : 0,
		runError: rejection(result),
	};
}

async function fetchList(cwd: string): Promise<ListResult> {
	const [repo, totals, prs, issues, runs] = await Promise.allSettled([
		gh(cwd, ["repo", "view", "--json", "nameWithOwner,url"]),
		// Apart from the call above: a token without access to issues or pull
		// requests must not hide the whole repository.
		gh(cwd, ["repo", "view", "--json", "issues,pullRequests"]),
		gh(cwd, [
			"pr",
			"list",
			"--state",
			"open",
			"--limit",
			String(LIST_LIMIT),
			"--json",
			PR_FIELDS,
		]),
		gh(cwd, [
			"issue",
			"list",
			"--state",
			"open",
			"--limit",
			String(LIST_LIMIT),
			"--json",
			ISSUE_FIELDS,
		]),
		readRecentRuns(cwd),
	]);
	const ci = recentRuns(runs);
	return {
		updatedAt: Date.now(),
		runsReadAt: ci.runsReadAt,
		repo:
			repo.status === "fulfilled"
				? {
						hostname: hostnameOf(repo.value.url),
						nameWithOwner: String(repo.value.nameWithOwner ?? ""),
						url: String(repo.value.url ?? ""),
					}
				: null,
		repoError: rejection(repo),
		prs:
			prs.status === "fulfilled"
				? prs.value.map((p: Raw) => toPr(p, ci.runs))
				: [],
		issues: issues.status === "fulfilled" ? issues.value.map(toIssue) : [],
		prTotal:
			totals.status === "fulfilled"
				? Number(totals.value.pullRequests?.totalCount ?? 0)
				: null,
		issueTotal:
			totals.status === "fulfilled"
				? Number(totals.value.issues?.totalCount ?? 0)
				: null,
		prError: rejection(prs),
		issueError: rejection(issues),
		runError: ci.runError,
	};
}

/** A post may change list order or timestamps, including an in-flight list read. */
function invalidateListCache(cwd: string) {
	cache.delete(cwd);
	inFlight.delete(cwd);
}

/** Drops expired entries, then the oldest ones above the size cap. */
function remember(cwd: string, result: ListResult) {
	cache.delete(cwd);
	for (const [key, entry] of cache) {
		if (Date.now() - entry.updatedAt >= CACHE_TTL_MS) {
			cache.delete(key);
		}
	}
	for (const key of cache.keys()) {
		if (cache.size < MAX_CACHE_ENTRIES) {
			break;
		}
		cache.delete(key);
	}
	cache.set(cwd, result);
}

export async function listGitHub(
	{ workspaceId, force }: RpcInput<typeof listRpc>,
	context: PluginHandlerContext
): Promise<ListResult> {
	const cwd = await directoryOf(context, workspaceId);
	const cached = cache.get(cwd);
	if (!force && cached && Date.now() - cached.updatedAt < CACHE_TTL_MS) {
		return cached;
	}
	let pending = inFlight.get(cwd);
	if (!pending) {
		pending = fetchList(cwd)
			.then((result) => {
				if (inFlight.get(cwd) === pending) {
					remember(cwd, result);
				}
				return result;
			})
			.finally(() => {
				if (inFlight.get(cwd) === pending) {
					inFlight.delete(cwd);
				}
			});
		inFlight.set(cwd, pending);
	}
	return pending;
}

/** Keeps a read on the verified repository, whatever the remote says by then. */
async function pinnedRepo(cwd: string, expected: RepositoryRef) {
	const { hostname, owner, name } = await resolveVerifiedRepo(cwd, expected);
	return ["--repo", `${hostname}/${owner}/${name}`];
}

/** `gh` inspects `--search` for `is:` and `type:`, but `--label` splits on commas. */
const isFlagLabel = (name: string) =>
	name.includes(":") && !CSV_SPECIAL.test(name);

function userQualifier(name: "author" | "assignee", login: string): string {
	if (!USER_PATTERN.test(login)) {
		throw new Error(`Invalid ${name}: use a GitHub username or @me.`);
	}
	return `${name}:${login}`;
}

/**
 * Every word is quoted: a bare `OR` or `repo:` typed by the user would let the
 * search leave the repository of the workspace. Colons go too, because `gh`
 * reads `is:closed` or `type:pr` even inside quotes.
 */
function searchQuery(kind: Kind, filter: ListFilter): string {
	const words = filter.text
		.replace(/["\\:]/gu, " ")
		.split(WHITESPACE)
		.filter(Boolean)
		.map((word) => `"${word}"`);
	const terms = [
		...words,
		...filter.labels
			.filter((name) => !isFlagLabel(name))
			.map((name) => `label:"${name.replace(/["\\]/gu, "\\$&")}"`),
		...(filter.author ? [userQualifier("author", filter.author)] : []),
		...(filter.assignee ? [userQualifier("assignee", filter.assignee)] : []),
		// `gh` and GitHub count a merged pull request as closed.
		...(kind === "pr" && filter.state === "closed" ? ["is:unmerged"] : []),
	];
	// The search API sorts by relevance; the plain list, newest first.
	return terms.length > 0 || filter.labels.length > 0
		? [...terms, "sort:created-desc"].join(" ")
		: "";
}

export async function searchItems(
	{ workspaceId, repository, kind, filter }: RpcInput<typeof searchRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof searchRpc>> {
	const search = searchQuery(kind, filter);
	const cwd = await directoryOf(context, workspaceId);
	const pin = await pinnedRepo(cwd, repository);
	const items = gh<Raw[]>(cwd, [
		kind,
		"list",
		...pin,
		"--state",
		filter.state,
		"--limit",
		String(LIST_LIMIT),
		"--json",
		kind === "pr" ? PR_FIELDS : ISSUE_FIELDS,
		...filter.labels.filter(isFlagLabel).flatMap((name) => ["--label", name]),
		...(search ? ["--search", search] : []),
	]);
	if (kind === "issue") {
		return {
			prs: [],
			issues: (await items).map(toIssue),
			runsReadAt: 0,
			runError: null,
		};
	}
	const [prs, runs] = await Promise.allSettled([
		items,
		readRecentRuns(cwd, pin),
	]);
	if (prs.status === "rejected") {
		throw prs.reason;
	}
	const ci = recentRuns(runs);
	return {
		prs: prs.value.map((raw) => toPr(raw, ci.runs)),
		issues: [],
		runsReadAt: ci.runsReadAt,
		runError: ci.runError,
	};
}

export async function getLabels(
	{ workspaceId, repository }: RpcInput<typeof labelsRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof labelsRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	const pin = await pinnedRepo(cwd, repository);
	const raw = await gh(cwd, [
		"label",
		"list",
		...pin,
		"--sort",
		"name",
		"--limit",
		String(LABEL_LIMIT),
		"--json",
		"name,color",
	]);
	return { labels: labels(raw) };
}

/** Both issues and pull requests use the issues API. Never replace the full set. */
export async function editLabels(
	input: RpcInput<typeof editLabelsRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof editLabelsRpc>> {
	const parsed = editLabelsRpc.input.safeParse(input);
	if (!parsed.success) {
		throw new Error("Invalid label changes.");
	}
	const { workspaceId, repository, number, add, remove } = parsed.data;
	const cwd = await directoryOf(context, workspaceId);
	const { owner, name, hostname } = await resolveVerifiedRepo(cwd, repository);
	const endpoint = `repos/${owner}/${name}/issues/${number}/labels`;
	const api = ["api", "--hostname", hostname, "--method"];
	try {
		if (add.length > 0) {
			await ghWrite(
				cwd,
				[
					...api,
					"POST",
					"--header",
					"Content-Type: application/json",
					endpoint,
					"--input",
					"-",
				],
				JSON.stringify({ labels: add }),
				labelMessages(false)
			);
		}
		for (const [index, label] of remove.entries()) {
			// biome-ignore lint/performance/noAwaitInLoops: Stop at the first failure, without racing other writes.
			await ghWrite(
				cwd,
				[...api, "DELETE", `${endpoint}/${encodeURIComponent(label)}`],
				"",
				labelMessages(add.length > 0 || index > 0)
			);
		}
		return { ok: true };
	} finally {
		invalidateListCache(cwd);
	}
}

const MERGE_PERMISSIONS = new Set(["ADMIN", "MAINTAIN", "WRITE"]);

/** Free private repositories have no rulesets and answer the rules read with this. */
const NO_RULESETS_PATTERN = /Upgrade to GitHub .*\(HTTP 403\)/iu;

async function readBranchRules(
	cwd: string,
	repo: Raw,
	baseRefName: string
): Promise<Raw[]> {
	const { owner, name, hostname } = repoLocation(repo);
	try {
		// Organization and repository rules can exceed one page.
		const pages = await gh<Raw[][]>(cwd, [
			"api",
			"--hostname",
			hostname,
			"--paginate",
			"--slurp",
			`repos/${owner}/${name}/rules/branches/${encodeURIComponent(baseRefName)}`,
		]);
		return pages.flat();
	} catch (error) {
		if (NO_RULESETS_PATTERN.test((error as Error).message)) {
			return [];
		}
		throw error;
	}
}

/** Rulesets of the base branch can narrow the repository settings. */
function applyBranchRules(methods: MergeMethod[], rules: Raw[]): MergeMethod[] {
	return rules.reduce<MergeMethod[]>((left, rule) => {
		if (rule.type === "required_linear_history") {
			return left.filter((method) => method !== "merge");
		}
		const allowed = rule.parameters?.allowed_merge_methods;
		return rule.type === "pull_request" && Array.isArray(allowed)
			? left.filter((method) =>
					allowed.some((value) => String(value).toLowerCase() === method)
				)
			: left;
	}, methods);
}

/** `null` disables merging; the rest of the detail must still load. */
async function readMergeInfo(
	cwd: string,
	pr: Raw,
	settings: Promise<Raw | null>
): Promise<MergeInfo | null> {
	const repo = await settings;
	const state = String(pr.state ?? "");
	const headSha = String(pr.headRefOid ?? "");
	const baseRefName = String(pr.baseRefName ?? "");
	if (
		!(repo && baseRefName && COMMIT_SHA_PATTERN.test(headSha)) ||
		(state !== "OPEN" && state !== "CLOSED" && state !== "MERGED")
	) {
		return null;
	}
	const allowed: [MergeMethod, unknown][] = [
		["merge", repo.mergeCommitAllowed],
		["squash", repo.squashMergeAllowed],
		["rebase", repo.rebaseMergeAllowed],
	];
	const preferred = String(repo.viewerDefaultMergeMethod ?? "").toLowerCase();
	const methods = allowed
		.filter(([, isAllowed]) => isAllowed === true)
		.map(([method]) => method)
		.sort((a, b) => Number(b === preferred) - Number(a === preferred));
	let offered = methods;
	if (state === "OPEN") {
		try {
			offered = applyBranchRules(
				methods,
				await readBranchRules(cwd, repo, baseRefName)
			);
		} catch {
			// Unknown rules: offer nothing rather than a forbidden method.
			return null;
		}
	}
	return {
		state,
		isDraft: Boolean(pr.isDraft),
		hasConflicts: pr.mergeable === "CONFLICTING",
		headSha,
		viewerCanMerge: MERGE_PERMISSIONS.has(String(repo.viewerPermission)),
		methods: offered,
	};
}

export async function getDetail(
	{ workspaceId, kind, number }: RpcInput<typeof detailRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof detailRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	const fields =
		kind === "pr"
			? "title,body,author,labels,headRefName,baseRefName,additions,deletions,changedFiles,state,isDraft,mergeable,headRefOid"
			: "title,body,author,labels";
	const settings =
		kind === "pr"
			? gh(cwd, [
					"repo",
					"view",
					"--json",
					"nameWithOwner,url,viewerPermission,viewerDefaultMergeMethod,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed",
				]).catch(() => null)
			: Promise.resolve(null);
	const data: Raw = await gh(cwd, [
		kind,
		"view",
		String(number),
		"--json",
		fields,
	]);
	const body = String(data.body ?? "");
	return {
		title: String(data.title ?? ""),
		body: truncateBody(body, "description"),
		author: String(data.author?.login ?? ""),
		labels: labels(data.labels),
		pr:
			kind === "pr"
				? {
						headRefName: String(data.headRefName ?? ""),
						baseRefName: String(data.baseRefName ?? ""),
						additions: Number(data.additions ?? 0),
						deletions: Number(data.deletions ?? 0),
						changedFiles: Number(data.changedFiles ?? 0),
						merge: await readMergeInfo(cwd, data, settings),
					}
				: null,
	};
}

async function resolveRepo(cwd: string) {
	const data: Raw = await gh(cwd, [
		"repo",
		"view",
		"--json",
		"nameWithOwner,url",
	]);
	return repoLocation(data);
}

function hostnameOf(url: unknown): string {
	try {
		return new URL(String(url ?? "")).hostname;
	} catch {
		return "";
	}
}

function repoLocation(data: Raw) {
	const nameWithOwner = String(data.nameWithOwner ?? "");
	const slash = nameWithOwner.indexOf("/");
	if (slash <= 0 || slash === nameWithOwner.length - 1) {
		throw new Error("Could not read the repository.");
	}
	const hostname = hostnameOf(data.url);
	if (!hostname) {
		throw new Error("Could not read the repository host.");
	}
	return {
		owner: nameWithOwner.slice(0, slash),
		name: nameWithOwner.slice(slash + 1),
		hostname,
	};
}

async function resolveVerifiedRepo(cwd: string, expected: RepositoryRef) {
	const resolved = await resolveRepo(cwd);
	const actual = repositoryKey({
		hostname: resolved.hostname,
		nameWithOwner: `${resolved.owner}/${resolved.name}`,
	});
	if (actual !== repositoryKey(expected)) {
		throw new Error(REPOSITORY_CHANGED);
	}
	return resolved;
}

function commentsQuery(kind: Kind): string {
	const field = kind === "pr" ? "pullRequest" : "issue";
	return `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){${field}(number:$number){comments(last:${COMMENT_LIMIT}){nodes{id fullDatabaseId databaseId author{login} body createdAt url isMinimized minimizedReason viewerCanUpdate viewerCanDelete}}}}}`;
}

export async function getComments(
	{ workspaceId, kind, number }: RpcInput<typeof commentsRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof commentsRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	// `repo view` resolves the repository and host from the workspace directory;
	// `api` then uses that host explicitly. `comments(last:)` reads only the tail.
	const { owner, name, hostname } = await resolveRepo(cwd);
	const data: Raw = await gh(
		cwd,
		[
			"api",
			"graphql",
			"--hostname",
			hostname,
			"-f",
			`query=${commentsQuery(kind)}`,
			"-f",
			`owner=${owner}`,
			"-f",
			`name=${name}`,
			"-F",
			`number=${number}`,
		],
		COMMENTS_MAX_BUFFER
	);
	const field = kind === "pr" ? "pullRequest" : "issue";
	const nodes = data.data?.repository?.[field]?.comments?.nodes;
	const list: Raw[] = Array.isArray(nodes) ? nodes : [];
	// GraphQL already requests only the last COMMENT_LIMIT nodes; slice again as
	// a defensive cap in case the response contains more than requested.
	return {
		comments: list.slice(-COMMENT_LIMIT).flatMap((node) => {
			const comment = toComment(node);
			return comment ? [comment] : [];
		}),
	};
}

/**
 * A private repository's attachment only opens with the signed link that GitHub
 * puts in the rendered HTML, and that link expires within minutes.
 */
async function signedAttachment(
	cwd: string,
	{ owner, name, hostname }: ReturnType<typeof repoLocation>,
	number: number,
	id: string
): Promise<string | null> {
	const link = new RegExp(
		`https://private-user-images\\.githubusercontent\\.com/\\d+/\\d+-${id}\\.\\w+\\?jwt=[\\w.-]+`,
		"u"
	);
	const read = (endpoint: string, ...flags: string[]) =>
		gh(
			cwd,
			[
				"api",
				"--hostname",
				hostname,
				"-H",
				"Accept: application/vnd.github.full+json",
				...flags,
				`repos/${owner}/${name}/issues/${number}${endpoint}`,
			],
			COMMENTS_MAX_BUFFER
		);
	const find = (items: Raw[]) =>
		items
			.map((item) => link.exec(String(item.body_html ?? ""))?.[0])
			.find(Boolean) ?? null;
	return (
		find([await read("")]) ??
		find(
			(
				(await read("/comments?per_page=100", "--paginate", "--slurp")) as Raw[]
			).flat()
		)
	);
}

async function downloadImage(url: string): Promise<string | null> {
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), EXEC_TIMEOUT_MS);
	const response = await fetch(url, { signal: abort.signal }).finally(() =>
		clearTimeout(timer)
	);
	const type = response.headers.get("content-type") ?? "";
	const size = Number(response.headers.get("content-length"));
	if (!(response.ok && SHOWN_IMAGE_TYPE.test(type)) || size > MAX_IMAGE_BYTES) {
		return null;
	}
	const bytes = Buffer.from(await response.arrayBuffer());
	return bytes.length > MAX_IMAGE_BYTES
		? null
		: `data:${type};base64,${bytes.toString("base64")}`;
}

export async function getImage(
	{ workspaceId, repository, number, url }: RpcInput<typeof imageRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof imageRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	const location = await resolveVerifiedRepo(cwd, repository);
	const { owner, name, hostname } = location;
	const attachment = parseAttachment(url);
	if (attachment) {
		const signed = await signedAttachment(cwd, location, number, attachment);
		return { dataUri: signed ? await downloadImage(signed) : null };
	}
	const image = parseRepositoryImage(url, repository);
	if (!image) {
		throw new Error("Not an image of this repository.");
	}
	const api = (endpoint: string): Promise<Raw> =>
		gh(cwd, [
			"api",
			"--hostname",
			hostname,
			`repos/${owner}/${name}/${endpoint}`,
		]);
	const path = image.path.split("/").map(encodeURIComponent).join("/");
	const file = await api(
		`contents/${path}?ref=${encodeURIComponent(image.ref)}`
	);
	if (!(Number(file.size) <= MAX_IMAGE_BYTES)) {
		return { dataUri: null };
	}
	// The contents API leaves out files over 1 MB; the blobs API has them.
	const content = String(
		file.content || (await api(`git/blobs/${String(file.sha)}`)).content || ""
	).replace(/\s/gu, "");
	const type =
		image.extension === "jpg" ? "jpeg" : image.extension.toLowerCase();
	return {
		dataUri: content ? `data:image/${type};base64,${content}` : null,
	};
}

function validateCommentBody(body: string) {
	if (!body.trim()) {
		throw new Error("Comment cannot be empty.");
	}
	if (body.length > MAX_COMMENT_CHARS) {
		throw new Error(`Comment is longer than ${MAX_COMMENT_CHARS} characters.`);
	}
}

function validateCommentId(commentId: number) {
	if (!Number.isSafeInteger(commentId) || commentId <= 0) {
		throw new Error("Invalid comment id.");
	}
}

export async function addComment(
	{
		workspaceId,
		kind,
		number,
		repository,
		body,
	}: RpcInput<typeof addCommentRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof addCommentRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	validateCommentBody(body);
	try {
		await resolveVerifiedRepo(cwd, repository);
		// Keep Markdown whitespace (for example, indented code blocks) intact.
		const url = await ghWrite(
			cwd,
			[kind, "comment", String(number), "--body-file", "-"],
			body,
			POST_MESSAGES
		);
		return { url };
	} finally {
		// Even a timeout may have posted the comment; never keep the old list.
		invalidateListCache(cwd);
	}
}

export async function editComment(
	{ workspaceId, repository, commentId, body }: RpcInput<typeof editCommentRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof editCommentRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	validateCommentBody(body);
	validateCommentId(commentId);
	try {
		const { owner, name, hostname } = await resolveVerifiedRepo(
			cwd,
			repository
		);
		const response = await ghWrite(
			cwd,
			[
				"api",
				"--hostname",
				hostname,
				"--method",
				"PATCH",
				"--header",
				"Content-Type: application/json",
				`repos/${owner}/${name}/issues/comments/${commentId}`,
				"--input",
				"-",
			],
			JSON.stringify({ body }),
			EDIT_MESSAGES
		);
		let url = "";
		try {
			const data: Raw = response ? JSON.parse(response) : {};
			url = String(data.html_url ?? "");
		} catch {
			url = "";
		}
		return { url };
	} finally {
		// An edit can change how the item looks; never serve a stale list.
		invalidateListCache(cwd);
	}
}

export async function deleteComment(
	{ workspaceId, repository, commentId }: RpcInput<typeof deleteCommentRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof deleteCommentRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	validateCommentId(commentId);
	try {
		const { owner, name, hostname } = await resolveVerifiedRepo(
			cwd,
			repository
		);
		await ghWrite(
			cwd,
			[
				"api",
				"--hostname",
				hostname,
				"--method",
				"DELETE",
				`repos/${owner}/${name}/issues/comments/${commentId}`,
			],
			"",
			DELETE_MESSAGES
		);
		return {};
	} finally {
		// A delete changes the thread; never serve a stale list.
		invalidateListCache(cwd);
	}
}

export async function mergePullRequest(
	{
		workspaceId,
		repository,
		number,
		headSha,
		baseRefName,
		method,
	}: RpcInput<typeof mergeRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof mergeRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	if (!(Number.isSafeInteger(number) && number > 0)) {
		throw new Error("Invalid pull request number.");
	}
	if (!COMMIT_SHA_PATTERN.test(headSha)) {
		throw new Error("Invalid head commit.");
	}
	try {
		const { owner, name, hostname } = await resolveVerifiedRepo(
			cwd,
			repository
		);
		// The merge API pins the head commit only, so the base is checked here.
		const current: Raw = await gh(cwd, [
			"pr",
			"view",
			String(number),
			"--json",
			"baseRefName",
		]);
		if (current.baseRefName !== baseRefName) {
			throw new Error(
				"The base branch changed since this pull request was loaded. Nothing was merged; review it and try again."
			);
		}
		// The REST call, unlike `gh pr merge`, never touches the local checkout.
		await ghWrite(
			cwd,
			[
				"api",
				"--hostname",
				hostname,
				"--method",
				"PUT",
				"--header",
				"Content-Type: application/json",
				`repos/${owner}/${name}/pulls/${number}/merge`,
				"--input",
				"-",
			],
			JSON.stringify({ sha: headSha, merge_method: method }),
			MERGE_MESSAGES
		);
		return {};
	} finally {
		// Even a timeout may have merged it; never keep the old list.
		invalidateListCache(cwd);
	}
}

function seconds(startedAt: string, completedAt: string): number | null {
	const start = Date.parse(startedAt);
	// gh reports an unfinished job with a year-1 completedAt.
	const end =
		Date.parse(completedAt) > 0 ? Date.parse(completedAt) : Date.now();
	return start > 0 ? Math.max(0, Math.round((end - start) / 1000)) : null;
}

export async function getCi(
	{ workspaceId, headSha }: RpcInput<typeof ciRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof ciRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	const list = await gh<Raw[]>(cwd, [
		"run",
		"list",
		`--commit=${headSha}`,
		"--limit",
		"100",
		"--json",
		RUN_FIELDS,
	]);
	// Before the job lookups, which can be slow.
	const runsReadAt = Date.now();
	const rank: Record<CiState, number> = {
		running: 0,
		failed: 1,
		passed: 2,
		skipped: 3,
		none: 4,
	};
	const stateOf = (r: Raw) => classify(r.status, r.conclusion);
	const all = latestByWorkflow(list).sort(
		(a, b) => rank[stateOf(a)] - rank[stateOf(b)]
	);
	// Aggregate every workflow; only the list shown is truncated.
	const ciState = aggregate(all.map(stateOf));
	const latest = all.slice(0, MAX_SHOWN_WORKFLOWS);

	const runs = await Promise.all(
		latest.map(async (run) => {
			const state = classify(run.status, run.conclusion);
			const base = {
				id: Number(run.databaseId),
				workflowName: String(run.workflowName || run.name || "Workflow"),
				status: String(run.status ?? ""),
				conclusion: String(run.conclusion ?? ""),
				state,
				url: String(run.url ?? ""),
			};
			if (state === "skipped") {
				return { ...base, jobs: [], jobsError: null };
			}
			let view: Raw;
			try {
				view = await gh(cwd, [
					"run",
					"view",
					String(base.id),
					"--json",
					"jobs",
				]);
			} catch (error) {
				return { ...base, jobs: [], jobsError: (error as Error).message };
			}
			const jobs = ((view.jobs ?? []) as Raw[]).slice(0, 25).map((j) => ({
				name: String(j.name ?? "Job"),
				status: String(j.status ?? ""),
				conclusion: String(j.conclusion ?? ""),
				state: classify(j.status, j.conclusion),
				url: String(j.url || base.url),
				durationSec: seconds(j.startedAt, j.completedAt),
				currentStep: String(
					((j.steps ?? []) as Raw[]).find((s) => s.status === "in_progress")
						?.name ?? ""
				),
			}));
			return { ...base, jobs, jobsError: null };
		})
	);

	return { updatedAt: Date.now(), runsReadAt, ciState, runs };
}

const DIFF_FILE_STATUSES = new Set<DiffFileStatus>([
	"added",
	"removed",
	"modified",
	"renamed",
	"copied",
	"changed",
	"unchanged",
]);

function normalizeDiffStatus(value: unknown): DiffFileStatus {
	const status = String(value ?? "");
	return DIFF_FILE_STATUSES.has(status as DiffFileStatus)
		? (status as DiffFileStatus)
		: "modified";
}

function truncatePatch(rawPatch: unknown): {
	patch: string | null;
	patchCut: boolean;
} {
	if (typeof rawPatch !== "string" || rawPatch.length === 0) {
		return { patch: null, patchCut: false };
	}
	const normalized = rawPatch.endsWith("\n") ? rawPatch.slice(0, -1) : rawPatch;
	const lines = normalized.split("\n");
	if (lines.length <= MAX_DIFF_LINES) {
		return { patch: normalized, patchCut: false };
	}
	return {
		patch: lines.slice(0, MAX_DIFF_LINES).join("\n"),
		patchCut: true,
	};
}

function assertPrRevisionMatches(actual: unknown, expected: unknown) {
	if (
		String(actual ?? "").toLowerCase() !== String(expected ?? "").toLowerCase()
	) {
		throw new Error(PR_REVISION_CHANGED);
	}
}

function toCommit(raw: Raw): PullRequestCommit {
	const message = String(raw.commit?.message ?? "").replaceAll("\r\n", "\n");
	return {
		sha: String(raw.sha ?? ""),
		title: message.split("\n", 1)[0] ?? "",
		author:
			String(raw.author?.login ?? "") ||
			String(raw.commit?.author?.name ?? "") ||
			String(raw.commit?.committer?.name ?? ""),
		date: String(raw.commit?.author?.date ?? raw.commit?.committer?.date ?? ""),
		url: String(raw.html_url ?? ""),
	};
}

export async function getCommits(
	{ workspaceId, repository, number, headSha }: RpcInput<typeof commitsRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof commitsRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	if (!(Number.isSafeInteger(number) && number > 0)) {
		throw new Error("Invalid pull request number.");
	}
	if (!COMMIT_SHA_PATTERN.test(headSha)) {
		throw new Error("Invalid head commit.");
	}
	const { owner, name, hostname } = await resolveVerifiedRepo(cwd, repository);
	const repoSlug = `${hostname}/${owner}/${name}`;
	const pr = await gh<Raw>(cwd, [
		"pr",
		"view",
		String(number),
		"--repo",
		repoSlug,
		"--json",
		"baseRefOid,headRefOid,url",
	]);
	assertPrRevisionMatches(pr.headRefOid, headSha);
	const pages = await gh<Raw[][]>(
		cwd,
		[
			"api",
			"--hostname",
			hostname,
			"--paginate",
			"--slurp",
			`repos/${owner}/${name}/pulls/${number}/commits?per_page=${COMMIT_PAGE_SIZE}`,
		],
		GH_MAX_BUFFER * 2
	);
	const latest = await gh<Raw>(cwd, [
		"pr",
		"view",
		String(number),
		"--repo",
		repoSlug,
		"--json",
		"baseRefOid,headRefOid",
	]);
	assertPrRevisionMatches(latest.headRefOid, headSha);
	// Retargeting keeps the head commit but changes the commits and base.
	assertPrRevisionMatches(latest.baseRefOid, pr.baseRefOid);
	const allCommits = pages.flat();
	const url =
		typeof pr.url === "string" && pr.url
			? pr.url
			: `https://${hostname}/${owner}/${name}/pull/${number}`;
	return {
		commits: allCommits.slice(0, MAX_PR_COMMITS).map(toCommit),
		commitsCut: allCommits.length > MAX_PR_COMMITS,
		url,
	};
}

export async function getDiff(
	{ workspaceId, repository, number, headSha }: RpcInput<typeof diffRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof diffRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	if (!(Number.isSafeInteger(number) && number > 0)) {
		throw new Error("Invalid pull request number.");
	}
	if (!COMMIT_SHA_PATTERN.test(headSha)) {
		throw new Error("Invalid head commit.");
	}
	const { owner, name, hostname } = await resolveVerifiedRepo(cwd, repository);
	const repoSlug = `${hostname}/${owner}/${name}`;
	const pr = await gh<Raw>(cwd, [
		"pr",
		"view",
		String(number),
		"--repo",
		repoSlug,
		"--json",
		"additions,deletions,changedFiles,url,baseRefOid,headRefOid",
	]);
	assertPrRevisionMatches(pr.headRefOid, headSha);
	const rawFiles = await gh<Raw[]>(
		cwd,
		[
			"api",
			"--hostname",
			hostname,
			`repos/${owner}/${name}/pulls/${number}/files?per_page=${MAX_DIFF_FILES}`,
		],
		GH_MAX_BUFFER * 2
	);
	const latest = await gh<Raw>(cwd, [
		"pr",
		"view",
		String(number),
		"--repo",
		repoSlug,
		"--json",
		"baseRefOid,headRefOid",
	]);
	assertPrRevisionMatches(latest.headRefOid, headSha);
	// Retargeting keeps the head commit but changes the files and totals.
	assertPrRevisionMatches(latest.baseRefOid, pr.baseRefOid);
	const allFiles = Array.isArray(rawFiles) ? rawFiles : [];
	const totalFiles =
		typeof pr.changedFiles === "number"
			? Math.max(pr.changedFiles, allFiles.length)
			: allFiles.length;
	const additions =
		typeof pr.additions === "number"
			? pr.additions
			: allFiles.reduce((sum, file) => sum + Number(file.additions ?? 0), 0);
	const deletions =
		typeof pr.deletions === "number"
			? pr.deletions
			: allFiles.reduce((sum, file) => sum + Number(file.deletions ?? 0), 0);
	const url =
		typeof pr.url === "string" && pr.url
			? pr.url
			: `https://${hostname}/${owner}/${name}/pull/${number}`;
	const files: DiffFile[] = allFiles.slice(0, MAX_DIFF_FILES).map((file) => {
		const { patch, patchCut } = truncatePatch(file.patch);
		return {
			filename: String(file.filename ?? ""),
			previousFilename: file.previous_filename
				? String(file.previous_filename)
				: null,
			status: normalizeDiffStatus(file.status),
			additions: Number(file.additions ?? 0),
			deletions: Number(file.deletions ?? 0),
			patch,
			patchCut,
			url: String(file.blob_url ?? ""),
		};
	});
	return {
		files,
		totalFiles,
		additions,
		deletions,
		filesCut: totalFiles > MAX_DIFF_FILES || allFiles.length > MAX_DIFF_FILES,
		url,
	};
}
