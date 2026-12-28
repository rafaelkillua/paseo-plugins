import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { execCommand } from "@getpaseo/plugin/server";
import type {
	CiState,
	ciRpc,
	detailRpc,
	Label,
	listRpc,
} from "../shared/github";
import { LIST_LIMIT } from "../shared/github";

const EXEC_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 50;
const MAX_SHOWN_WORKFLOWS = 8;
const MAX_BODY_CHARS = 40_000;
const HEX_COLOR = /^[0-9a-f]{6}$/iu;
const RUN_FIELDS =
	"databaseId,workflowDatabaseId,workflowName,name,status,conclusion,url,headBranch,headSha,createdAt,event";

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

// biome-ignore lint/suspicious/noExplicitAny: the shape depends on the `gh` command.
async function gh(cwd: string, args: string[]): Promise<any> {
	try {
		const { stdout } = await execCommand("gh", args, {
			cwd,
			env: ghEnv(),
			timeout: EXEC_TIMEOUT_MS,
			maxBuffer: 10 * 1024 * 1024,
		});
		const text = String(stdout).trim();
		return text ? JSON.parse(text) : [];
	} catch (error) {
		const stderr = String((error as Raw).stderr ?? "").trim();
		throw new Error(stderr || (error as Error).message, { cause: error });
	}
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
	return raw.slice(0, 6).map((l: Raw) => ({
		name: String(l.name ?? ""),
		color: HEX_COLOR.test(l.color) ? l.color : "",
	}));
}

function summary(item: Raw) {
	return {
		number: Number(item.number),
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

async function fetchList(cwd: string): Promise<ListResult> {
	// Stays 0 when the run list fails: any CI read is then newer.
	let runsReadAt = 0;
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
			"number,title,url,author,headRefName,headRefOid,updatedAt,isDraft",
		]),
		gh(cwd, [
			"issue",
			"list",
			"--state",
			"open",
			"--limit",
			String(LIST_LIMIT),
			"--json",
			"number,title,url,author,labels,updatedAt",
		]),
		gh(cwd, ["run", "list", "--limit", "200", "--json", RUN_FIELDS]).then(
			(value) => {
				runsReadAt = Date.now();
				return value;
			}
		),
	]);
	const message = (r: PromiseSettledResult<unknown>) =>
		r.status === "rejected" ? String(r.reason?.message ?? r.reason) : null;
	const allRuns: Raw[] = runs.status === "fulfilled" ? runs.value : [];
	return {
		updatedAt: Date.now(),
		runsReadAt,
		repo:
			repo.status === "fulfilled"
				? {
						nameWithOwner: String(repo.value.nameWithOwner ?? ""),
						url: String(repo.value.url ?? ""),
					}
				: null,
		repoError: message(repo),
		prs:
			prs.status === "fulfilled"
				? prs.value.map((p: Raw) => toPr(p, allRuns))
				: [],
		issues:
			issues.status === "fulfilled"
				? issues.value.map((i: Raw) => ({
						...summary(i),
						labels: labels(i.labels),
					}))
				: [],
		prTotal:
			totals.status === "fulfilled"
				? Number(totals.value.pullRequests?.totalCount ?? 0)
				: null,
		issueTotal:
			totals.status === "fulfilled"
				? Number(totals.value.issues?.totalCount ?? 0)
				: null,
		prError: message(prs),
		issueError: message(issues),
		runError: message(runs),
	};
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
				remember(cwd, result);
				return result;
			})
			.finally(() => inFlight.delete(cwd));
		inFlight.set(cwd, pending);
	}
	return pending;
}

export async function getDetail(
	{ workspaceId, kind, number }: RpcInput<typeof detailRpc>,
	context: PluginHandlerContext
): Promise<RpcOutput<typeof detailRpc>> {
	const cwd = await directoryOf(context, workspaceId);
	const fields =
		kind === "pr"
			? "title,body,author,labels,headRefName,baseRefName,additions,deletions,changedFiles"
			: "title,body,author,labels";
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
		body:
			body.length > MAX_BODY_CHARS
				? `${body.slice(0, MAX_BODY_CHARS)}\n\n... (description truncated)`
				: body,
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
					}
				: null,
	};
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
	const list: Raw[] = await gh(cwd, [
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
