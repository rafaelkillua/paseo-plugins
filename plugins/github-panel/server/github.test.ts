import { EventEmitter } from "node:events";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
	execCommand,
	spawnProcess,
	terminateProcess,
} from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListFilter } from "../shared/github";
import {
	COMMENT_LIMIT,
	LABEL_LIMIT,
	MAX_COMMENT_CHARS,
	MAX_DIFF_FILES,
	MAX_DIFF_LINES,
	MAX_PR_COMMITS,
} from "../shared/github";
import {
	addComment,
	deleteComment,
	editComment,
	editLabels,
	getCi,
	getComments,
	getCommits,
	getDetail,
	getDiff,
	getImage,
	getLabels,
	listGitHub,
	mergePullRequest,
	searchItems,
} from "./github";

vi.mock("@getpaseo/plugin/server", () => ({
	execCommand: vi.fn(),
	spawnProcess: vi.fn(),
	terminateProcess: vi.fn(),
}));

type Responses = Record<string, unknown>;

function replyFor<T>(
	replies: Record<string, T>,
	args: string[]
): T | undefined {
	const call = `${args[0]} ${args[1]}`;
	const key = Object.keys(replies).find(
		(candidate) => call === candidate || call.startsWith(`${candidate} `)
	);
	return key === undefined ? undefined : replies[key];
}

/** Answers each `gh` call by its "<command> <subcommand>" prefix. An Error value makes the call fail. */
function fakeGh(responses: Responses) {
	vi.mocked(execCommand).mockImplementation((_file, args = []) => {
		const value = replyFor(responses, args);
		if (value instanceof Error) {
			return Promise.reject(value);
		}
		const stdout = value === undefined ? "" : JSON.stringify(value);
		return Promise.resolve({
			stdout,
			stderr: "",
		} as never);
	});
}

type WriteReply =
	| string
	| {
			stdout?: string;
			stderr?: string;
			code?: number | null;
			error?: Error;
			stdinError?: Error;
			hold?: boolean;
	  };

const writeCalls: { args: string[]; input: string }[] = [];

/** Fakes a `gh` write child process that receives its body on stdin. */
function fakeGhWrites(replies: Record<string, WriteReply> | WriteReply[]) {
	vi.mocked(spawnProcess).mockImplementation((_file, args = []) => {
		const reply =
			(Array.isArray(replies)
				? replies[writeCalls.length]
				: replyFor(replies, args)) ?? {};
		const child = new EventEmitter() as EventEmitter & {
			stdin: EventEmitter & {
				end: (input?: string | Buffer, encoding?: BufferEncoding) => void;
			};
			stdout: EventEmitter;
			stderr: EventEmitter;
			kill: ReturnType<typeof vi.fn>;
		};
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.kill = vi.fn();
		child.stdin = Object.assign(new EventEmitter(), {
			end: (input?: string | Buffer) => {
				writeCalls.push({ args, input: String(input ?? "") });
				if (typeof reply === "object" && reply.hold) {
					return;
				}
				process.nextTick(() => {
					if (typeof reply === "object" && reply.stdinError) {
						child.stdin.emit("error", reply.stdinError);
					}
					if (typeof reply === "object" && reply.error) {
						child.emit("error", reply.error);
						return;
					}
					const stdout =
						typeof reply === "string" ? reply : (reply.stdout ?? "");
					const stderr = typeof reply === "string" ? "" : (reply.stderr ?? "");
					if (stdout) {
						child.stdout.emit("data", stdout);
					}
					if (stderr) {
						child.stderr.emit("data", stderr);
					}
					child.emit(
						"close",
						typeof reply === "string" ? 0 : (reply.code ?? 0)
					);
				});
			},
		});
		return child as never;
	});
}

/** A daemon that knows each workspace id `w<n>` as the directory `/repo/w<n>`. */
const context = {
	paseo: {
		workspaces: {
			ref: (id: string) => ({
				refresh: () =>
					Promise.resolve(
						id.startsWith("w") ? { workspaceDirectory: `/repo/${id}` } : null
					),
			}),
		},
	},
} as unknown as PluginHandlerContext;

/** The list cache lives in the module, so each test uses its own workspace. */
let counter = 0;
const nextWorkspace = () => {
	counter += 1;
	return `w${counter}`;
};

const list = (workspaceId = nextWorkspace(), force = false) =>
	listGitHub({ workspaceId, force }, context);
const ci = () =>
	getCi({ workspaceId: nextWorkspace(), headSha: "abc" }, context);

function run(overrides: Record<string, unknown> = {}) {
	return {
		databaseId: 1,
		workflowName: "CI",
		status: "completed",
		conclusion: "success",
		url: "https://example.com/run/1",
		headBranch: "feature",
		headSha: "abc",
		createdAt: "2026-01-01T00:00:00Z",
		...overrides,
	};
}

const rawPr = {
	number: 7,
	title: "Add thing",
	url: "https://example.com/pr/7",
	author: { login: "octocat" },
	headRefName: "feature",
	headRefOid: "abc",
	updatedAt: "2026-01-02T00:00:00Z",
	isDraft: true,
};

const RUN_FIELDS =
	"databaseId,workflowDatabaseId,workflowName,name,status,conclusion,url,headBranch,headSha,createdAt,event";
const repo = { nameWithOwner: "o/r", url: "https://ghe.example.com/o/r" };
const repository = { hostname: "ghe.example.com", nameWithOwner: "o/r" };

function commentsResponse(kind: "pr" | "issue", nodes: unknown[]) {
	const field = kind === "pr" ? "pullRequest" : "issue";
	return { data: { repository: { [field]: { comments: { nodes } } } } };
}
const sentArgs = () =>
	vi.mocked(execCommand).mock.calls.map(([, args]) => args.join(" "));
const sentWriteArgs = () => writeCalls.map((call) => call.args.join(" "));
const writtenBodies = () => writeCalls.map((call) => call.input);

async function rejection(promise: Promise<unknown>): Promise<Error> {
	try {
		await promise;
	} catch (error) {
		return error instanceof Error ? error : new Error(String(error));
	}
	throw new Error("expected promise to reject");
}

async function timeoutRejection(promise: Promise<unknown>): Promise<Error> {
	const settled = rejection(promise);
	await vi.advanceTimersByTimeAsync(15_000);
	return settled;
}

beforeEach(() => {
	vi.mocked(execCommand).mockReset();
	vi.mocked(spawnProcess).mockReset();
	vi.mocked(terminateProcess).mockReset();
	writeCalls.length = 0;
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

describe("gh calls", () => {
	it("sends the list commands from the workspace directory without GH_REPO", async () => {
		vi.stubEnv("GH_REPO", "someone/else");
		fakeGh({ "repo view": repo });
		const workspaceId = nextWorkspace();
		await list(workspaceId);
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url",
			"repo view --json issues,pullRequests",
			"pr list --state open --limit 200 --json number,state,title,url,author,headRefName,headRefOid,updatedAt,isDraft",
			"issue list --state open --limit 200 --json number,state,title,url,author,labels,updatedAt",
			`run list --limit 200 --json ${RUN_FIELDS}`,
		]);
		for (const [file, , options] of vi.mocked(execCommand).mock.calls) {
			expect(file).toBe("gh");
			expect(options?.cwd).toBe(`/repo/${workspaceId}`);
			expect(options?.env).toBeDefined();
			expect(options?.env).not.toHaveProperty("GH_REPO");
		}
	});

	it("sends the detail and CI commands", async () => {
		fakeGh({ "run list": [run()] });
		const workspaceId = nextWorkspace();
		await getDetail({ workspaceId, kind: "pr", number: 7 }, context);
		await getCi({ workspaceId, headSha: "abc" }, context);
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url,viewerPermission,viewerDefaultMergeMethod,mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed",
			"pr view 7 --json title,body,author,labels,headRefName,baseRefName,additions,deletions,changedFiles,state,isDraft,mergeable,headRefOid",
			`run list --commit=abc --limit 100 --json ${RUN_FIELDS}`,
			"run view 1 --json jobs",
		]);
	});

	it("rejects an unknown workspace before it runs gh", async () => {
		fakeGh({ "repo view": repo });
		const workspaceId = "/etc";
		const error = "Unknown workspace: /etc";
		await expect(list(workspaceId)).rejects.toThrow(error);
		await expect(
			getDetail({ workspaceId, kind: "issue", number: 1 }, context)
		).rejects.toThrow(error);
		await expect(
			getCi({ workspaceId, headSha: "abc" }, context)
		).rejects.toThrow(error);
		await expect(
			getComments({ workspaceId, kind: "pr", number: 1 }, context)
		).rejects.toThrow(error);
		await expect(
			addComment(
				{ repository, workspaceId, kind: "pr", number: 1, body: "hello" },
				context
			)
		).rejects.toThrow(error);
		await expect(
			deleteComment({ repository, workspaceId, commentId: 42 }, context)
		).rejects.toThrow(error);
		expect(execCommand).not.toHaveBeenCalled();
		expect(spawnProcess).not.toHaveBeenCalled();
	});
});

describe("CI state derivation", () => {
	it.each([
		["completed", "success", "passed"],
		["completed", "failure", "failed"],
		["completed", "timed_out", "failed"],
		["completed", "action_required", "failed"],
		["completed", "startup_failure", "failed"],
		["in_progress", "", "running"],
		["queued", "", "running"],
		["completed", "skipped", "none"],
		["completed", "cancelled", "none"],
		["completed", "", "none"],
	])(
		"status %s with conclusion %s gives a pull request state of %s",
		async (status, conclusion, expected) => {
			fakeGh({
				"pr list": [rawPr],
				"run list": [run({ status, conclusion })],
			});
			const { prs } = await list();
			expect(prs[0]?.ciState).toBe(expected);
		}
	);

	it("reports the worst state across workflows", async () => {
		fakeGh({
			"pr list": [rawPr],
			"run list": [
				run({ workflowName: "Lint" }),
				run({ workflowName: "Build", status: "in_progress", conclusion: "" }),
				run({ workflowName: "Test", conclusion: "failure" }),
			],
		});
		const { prs } = await list();
		expect(prs[0]?.ciState).toBe("failed");
	});

	it("uses the newest run of a workflow and ignores a newer skipped one", async () => {
		fakeGh({
			"pr list": [rawPr],
			"run list": [
				run({ conclusion: "failure", createdAt: "2026-01-01T00:00:00Z" }),
				run({ conclusion: "success", createdAt: "2026-01-02T00:00:00Z" }),
				run({ conclusion: "skipped", createdAt: "2026-01-03T00:00:00Z" }),
			],
		});
		const { prs } = await list();
		expect(prs[0]?.ciState).toBe("passed");
	});

	it("keeps two workflows with the same name and event apart", async () => {
		const runs = [
			run({
				databaseId: 1,
				workflowDatabaseId: 10,
				event: "push",
				conclusion: "failure",
				createdAt: "2026-01-01T00:00:00Z",
			}),
			run({
				databaseId: 2,
				workflowDatabaseId: 20,
				event: "push",
				createdAt: "2026-01-02T00:00:00Z",
			}),
		];
		fakeGh({ "pr list": [rawPr], "run list": runs });
		expect((await list()).prs[0]?.ciState).toBe("failed");
		expect((await ci()).runs).toHaveLength(2);
	});

	it("ignores a success of an older commit on the same branch", async () => {
		fakeGh({ "pr list": [rawPr], "run list": [run({ headSha: "old" })] });
		const { prs } = await list();
		expect(prs[0]).toMatchObject({ hasRuns: false, ciState: "none" });
	});

	it("counts workflows that the dialog does not show", async () => {
		const running = Array.from({ length: 8 }, (_, i) =>
			run({ workflowName: `R${i}`, status: "in_progress", conclusion: "" })
		);
		fakeGh({
			"run list": [
				...running,
				run({ workflowName: "Broken", conclusion: "failure" }),
			],
		});
		const result = await ci();
		expect(result.runs).toHaveLength(8);
		expect(result.ciState).toBe("failed");
	});
});

describe("list mapping", () => {
	it("maps pull requests, issues and labels", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/r",
				url: "https://example.com/o/r",
				issues: { totalCount: 941 },
				pullRequests: { totalCount: 1192 },
			},
			"pr list": [rawPr],
			"issue list": [
				{
					number: 3,
					title: "Bug",
					url: "https://example.com/issues/3",
					author: null,
					updatedAt: "2026-01-02T00:00:00Z",
					labels: [
						{ name: "bug", color: "ff0000" },
						{ name: "odd", color: "red" },
						...Array.from({ length: 6 }, (_, i) => ({ name: `l${i}` })),
					],
				},
			],
		});
		const result = await list();
		expect(result.repo).toEqual({
			hostname: "example.com",
			nameWithOwner: "o/r",
			url: "https://example.com/o/r",
		});
		expect(result).toMatchObject({ prTotal: 1192, issueTotal: 941 });
		expect(result.prs[0]).toMatchObject({
			number: 7,
			author: "octocat",
			branch: "feature",
			headSha: "abc",
			isDraft: true,
			hasRuns: false,
			ciState: "none",
		});
		expect(result.issues[0]?.author).toBe("");
		expect(result.issues[0]?.labels).toHaveLength(6);
		expect(result.issues[0]?.labels.slice(0, 2)).toEqual([
			{ name: "bug", color: "ff0000" },
			{ name: "odd", color: "" },
		]);
	});

	it("keeps each failure in its own section, with the gh stderr", async () => {
		fakeGh({
			"repo view": { nameWithOwner: "o/r", url: "https://ghe.example.com/o/r" },
			"issue list": Object.assign(new Error("Command failed"), {
				stderr: "issues are disabled\n",
			}),
		});
		const result = await list();
		expect(result.issueError).toBe("issues are disabled");
		expect(result.prError).toBeNull();
		expect(result.repoError).toBeNull();
		expect(result.issues).toEqual([]);
	});

	it("keeps the repository when the totals cannot be read", async () => {
		vi.mocked(execCommand).mockImplementation((_file, args = []) => {
			const command = args.join(" ");
			if (command === "repo view --json issues,pullRequests") {
				return Promise.reject(new Error("Resource not accessible"));
			}
			const stdout = command.startsWith("repo view")
				? JSON.stringify({
						nameWithOwner: "o/r",
						url: "https://ghe.example.com/o/r",
					})
				: "[]";
			return Promise.resolve({ stdout, stderr: "" } as never);
		});
		const result = await list();
		expect(result.repo).toEqual({
			hostname: "ghe.example.com",
			nameWithOwner: "o/r",
			url: "https://ghe.example.com/o/r",
		});
		expect(result.repoError).toBeNull();
		expect(result).toMatchObject({ prTotal: null, issueTotal: null });
	});

	it("reports a failed run list and keeps the pull requests", async () => {
		fakeGh({
			"pr list": [rawPr],
			"run list": Object.assign(new Error("Command failed"), {
				stderr: "HTTP 403\n",
			}),
		});
		const result = await list();
		expect(result.runError).toBe("HTTP 403");
		expect(result.prError).toBeNull();
		expect(result.prs).toHaveLength(1);
	});

	it("rejects the CI request when the run list fails", async () => {
		fakeGh({ "run list": new Error("boom") });
		await expect(ci()).rejects.toThrow("boom");
	});

	it("truncates a long description", async () => {
		fakeGh({ "issue view": { body: "a".repeat(40_001) } });
		const detail = await getDetail(
			{ workspaceId: nextWorkspace(), kind: "issue", number: 1 },
			context
		);
		expect(detail.body).toBe(
			`${"a".repeat(40_000)}\n\n... (description truncated)`
		);
		expect(detail.pr).toBeNull();
	});
});

describe("filters", () => {
	const search = (
		kind: "pr" | "issue",
		filter: Partial<ListFilter>,
		workspaceId = nextWorkspace()
	) =>
		searchItems(
			{
				workspaceId,
				repository,
				kind,
				filter: {
					state: "open",
					text: "",
					labels: [],
					author: "",
					assignee: "",
					...filter,
				},
			},
			context
		);
	const sentSearch = () => {
		const args =
			vi
				.mocked(execCommand)
				.mock.calls.find(([, sent]) => sent?.includes("--search"))?.[1] ?? [];
		const flag = args.indexOf("--search");
		return flag === -1 ? null : args[flag + 1];
	};

	it("filters pull requests by state and keeps their CI state", async () => {
		fakeGh({
			"repo view": repo,
			"pr list": [{ ...rawPr, state: "MERGED" }],
			"run list": [run()],
		});
		const result = await search("pr", { state: "merged" });
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url",
			"pr list --repo ghe.example.com/o/r --state merged --limit 200 --json number,state,title,url,author,headRefName,headRefOid,updatedAt,isDraft",
			`run list --repo ghe.example.com/o/r --limit 200 --json ${RUN_FIELDS}`,
		]);
		expect(result.prs).toMatchObject([
			{ number: 7, state: "merged", ciState: "passed", hasRuns: true },
		]);
		expect(result.runsReadAt).toBeGreaterThan(0);
	});

	it("filters issues without reading workflow runs", async () => {
		fakeGh({
			"repo view": repo,
			"issue list": [{ number: 3, title: "Bug", state: "CLOSED" }],
		});
		const result = await search("issue", { state: "closed" });
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url",
			"issue list --repo ghe.example.com/o/r --state closed --limit 200 --json number,state,title,url,author,labels,updatedAt",
		]);
		expect(result.issues).toMatchObject([{ number: 3, state: "closed" }]);
	});

	it("combines every filter in one search, newest first", async () => {
		fakeGh({ "repo view": repo });
		await search("issue", {
			text: "login  crash",
			labels: ["bug", 'needs "info"'],
			author: "app/dependabot",
			assignee: "@me",
		});
		expect(sentSearch()).toBe(
			'"login" "crash" label:"bug" label:"needs \\"info\\"" author:app/dependabot assignee:@me sort:created-desc'
		);
	});

	// `gh` refuses a search that holds `is:pr` or `type:pr`, even as a label name.
	it("passes labels with a colon as flags, which gh does not inspect", async () => {
		fakeGh({ "repo view": repo });
		await search("issue", { labels: ["type:pr-review", "area: a,b"] });
		expect(sentArgs()[1]).toContain("--label type:pr-review --search");
		expect(sentSearch()).toBe('label:"area: a,b" sort:created-desc');
		vi.mocked(execCommand).mockClear();
		await search("issue", { labels: ["is:pr"] });
		expect(sentSearch()).toBe("sort:created-desc");
	});

	it("leaves merged pull requests out of the closed ones", async () => {
		fakeGh({ "repo view": repo });
		await search("pr", { state: "closed" });
		expect(sentSearch()).toBe("is:unmerged sort:created-desc");
	});

	it("never lets the text leave the workspace repository", async () => {
		fakeGh({ "repo view": repo });
		await search("issue", { text: 'x" OR repo:other/secret \\ -y' });
		expect(sentSearch()).toBe(
			'"x" "OR" "repo" "other/secret" "-y" sort:created-desc'
		);
	});

	// `gh` reads these even inside quotes: it drops `--state` or refuses to run.
	it("breaks up words that gh would take for a state or type", async () => {
		fakeGh({ "repo view": repo });
		await search("issue", { text: "is:closed type:pr" });
		expect(sentSearch()).toBe('"is" "closed" "type" "pr" sort:created-desc');
	});

	it("refuses to read after the workspace repository changes", async () => {
		fakeGh({ "repo view": { ...repo, nameWithOwner: "o/other" } });
		await expect(search("issue", { text: "x" })).rejects.toThrow(
			"The repository changed"
		);
		await expect(
			getLabels({ workspaceId: nextWorkspace(), repository }, context)
		).rejects.toThrow("The repository changed");
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url",
			"repo view --json nameWithOwner,url",
		]);
	});

	it("rejects a username that is not one, before it runs gh", async () => {
		await expect(
			search("pr", { author: "x repo:other/secret" })
		).rejects.toThrow("Invalid author: use a GitHub username or @me.");
		await expect(search("pr", { assignee: "a b" })).rejects.toThrow(
			"Invalid assignee"
		);
		expect(execCommand).not.toHaveBeenCalled();
	});

	it("reports a failed search, but only warns about failed runs", async () => {
		fakeGh({
			"repo view": repo,
			"pr list": new Error("rate limited"),
			"run list": [],
		});
		await expect(search("pr", { text: "x" })).rejects.toThrow("rate limited");
		fakeGh({
			"repo view": repo,
			"pr list": [rawPr],
			"run list": new Error("no actions"),
		});
		expect(await search("pr", { text: "x" })).toMatchObject({
			prs: [{ number: 7, hasRuns: false }],
			runError: "no actions",
			runsReadAt: 0,
		});
	});

	it("reads all the repository labels", async () => {
		fakeGh({
			"repo view": repo,
			"label list": Array.from({ length: 8 }, (_, i) => ({
				name: `l${i}`,
				color: "ff0000",
			})),
		});
		const result = await getLabels(
			{ workspaceId: nextWorkspace(), repository },
			context
		);
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url",
			"label list --repo ghe.example.com/o/r --sort name --limit 200 --json name,color",
		]);
		expect(result.labels).toHaveLength(8);
	});
});

describe("editing labels", () => {
	const item = () => ({ workspaceId: nextWorkspace(), repository, number: 7 });

	it.each(["issue", "pr"] as const)(
		"returns all labels in %s detail",
		async (kind) => {
			const labels = Array.from({ length: 8 }, (_, i) => ({
				name: `l${i}`,
				color: "ff0000",
			}));
			fakeGh({ [`${kind} view`]: { labels } });
			const result = await getDetail(
				{ workspaceId: nextWorkspace(), kind, number: 7 },
				context
			);
			expect(result.labels).toEqual(labels);
		}
	);

	it.each([
		{ add: [], remove: [] },
		{
			add: Array.from({ length: LABEL_LIMIT }, (_, i) => `l${i}`),
			remove: ["extra"],
		},
		{ add: ["bug"], remove: ["BUG"] },
		{ add: [], remove: ["bug", "bug"] },
		{ add: [" "], remove: [] },
		{ add: ["a".repeat(51)], remove: [] },
		{ add: ["bug"], remove: [""] },
		{ add: ["bug"], remove: ["\ud800"] },
		{ add: [], remove: [".."] },
		{ add: ["bug"], remove: [], number: 0 },
	])(
		"rejects invalid or conflicting changes before running gh (case %#)",
		async (changes) => {
			await expect(
				editLabels({ ...item(), ...changes }, context)
			).rejects.toThrow("Invalid label changes");
			expect(execCommand).not.toHaveBeenCalled();
			expect(spawnProcess).not.toHaveBeenCalled();
		}
	);

	it("refuses to write when the workspace repository changes", async () => {
		fakeGh({ "repo view": { ...repo, nameWithOwner: "o/other" } });
		await expect(
			editLabels({ ...item(), add: ["new"], remove: [] }, context)
		).rejects.toThrow("The repository changed");
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("never posts an empty array when only removing labels", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites(["[]"]);
		await editLabels({ ...item(), add: [], remove: ["old"] }, context);
		expect(sentWriteArgs()).toEqual([
			"api --hostname ghe.example.com --method DELETE repos/o/r/issues/7/labels/old",
		]);
	});

	it("adds labels together and removes only the requested names on the verified issues endpoint", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "api --hostname": "[]" });
		const add = ["--help", "@file", 'needs, "review"', "{owner}"];
		const remove = ["a/b ?#%é", "--input"];
		await expect(
			editLabels({ ...item(), add, remove }, context)
		).resolves.toEqual({ ok: true });
		expect(sentArgs()).toEqual(["repo view --json nameWithOwner,url"]);
		expect(sentWriteArgs()).toEqual([
			"api --hostname ghe.example.com --method POST --header Content-Type: application/json repos/o/r/issues/7/labels --input -",
			"api --hostname ghe.example.com --method DELETE repos/o/r/issues/7/labels/a%2Fb%20%3F%23%25%C3%A9",
			"api --hostname ghe.example.com --method DELETE repos/o/r/issues/7/labels/--input",
		]);
		expect(writtenBodies()).toEqual([JSON.stringify({ labels: add }), "", ""]);
	});

	it("does not attempt removals if the initial write cannot start", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites([{ error: new Error("spawn ENOENT") }]);
		const error = await rejection(
			editLabels({ ...item(), add: ["new"], remove: ["old"] }, context)
		);
		expect(writeCalls).toHaveLength(1);
		expect(error.message).toBe("Could not start gh to edit labels.");
	});

	it("stops at a failed removal, reports a partial edit and clears the list cache", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites(["[]", { code: 1, stderr: "private label (HTTP 403)" }]);
		const target = item();
		const cached = await list(target.workspaceId);
		const error = await rejection(
			editLabels(
				{ ...target, add: ["new"], remove: ["private label", "later"] },
				context
			)
		);
		expect(writeCalls).toHaveLength(2);
		expect(error.message).toContain("HTTP 403");
		expect(error.message).toContain("Some label changes");
		expect(error.message).not.toContain("private label");
		expect(await list(target.workspaceId)).not.toBe(cached);
	});
});

describe("comments", () => {
	it("reads the latest comments from the workspace, oldest first", async () => {
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("pr", [
				{
					id: 1,
					author: null,
					body: "first",
					createdAt: "2026-01-01T00:00:00Z",
					url: "https://example.com/c/1",
				},
				{
					id: 2,
					author: { login: "b" },
					body: "second",
					createdAt: "2026-01-02T00:00:00Z",
					url: "https://example.com/c/2",
				},
			]),
		});
		const workspaceId = nextWorkspace();
		const result = await getComments(
			{ workspaceId, kind: "pr", number: 7 },
			context
		);
		const [repoCall, graphCall] = sentArgs();
		expect(repoCall).toBe("repo view --json nameWithOwner,url");
		expect(graphCall).toContain("api graphql --hostname ghe.example.com");
		expect(graphCall).toContain("comments(last:100)");
		expect(graphCall).toContain("fullDatabaseId");
		expect(graphCall).toContain("databaseId");
		expect(graphCall).toContain("createdAt");
		expect(graphCall).toContain("viewerCanUpdate");
		expect(graphCall).toContain("viewerCanDelete");
		expect(graphCall).toContain("pullRequest(number:$number)");
		expect(graphCall).toContain("owner=o");
		expect(graphCall).toContain("name=r");
		expect(graphCall).toContain("number=7");
		expect(result.comments).toEqual([
			{
				id: "1",
				databaseId: 1,
				author: "",
				body: "first",
				editBody: null,
				createdAt: "2026-01-01T00:00:00Z",
				url: "https://example.com/c/1",
				isMinimized: false,
				minimizedReason: null,
				canEdit: false,
				canDelete: false,
			},
			{
				id: "2",
				databaseId: 2,
				author: "b",
				body: "second",
				editBody: null,
				createdAt: "2026-01-02T00:00:00Z",
				url: "https://example.com/c/2",
				isMinimized: false,
				minimizedReason: null,
				canEdit: false,
				canDelete: false,
			},
		]);
	});

	it("gives the comments read enough buffer for the full last-100 response", async () => {
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("pr", []),
		});
		await getComments(
			{ workspaceId: nextWorkspace(), kind: "pr", number: 7 },
			context
		);
		const call = vi
			.mocked(execCommand)
			.mock.calls.find(
				([, args]) => args[0] === "api" && args[1] === "graphql"
			);
		expect(call?.[2]?.maxBuffer).toBeGreaterThanOrEqual(
			COMMENT_LIMIT * MAX_COMMENT_CHARS * 6
		);
	});

	it("uses fullDatabaseId above 32 bits and skips comments without an id", async () => {
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("issue", [
				{
					id: "node-big",
					fullDatabaseId: "2500000000",
					databaseId: null,
					body: "big id",
				},
				{ id: "node-missing", body: "no id" },
				{
					id: "node-small",
					databaseId: 12,
					body: "small id",
				},
			]),
		});
		const { comments } = await getComments(
			{ workspaceId: nextWorkspace(), kind: "issue", number: 3 },
			context
		);
		expect(comments.map((item) => item.databaseId)).toEqual([
			2_500_000_000, 12,
		]);
		expect(comments[0]?.body).toBe("big id");
	});

	it("keeps only the latest 100 comments in oldest-first order", async () => {
		const all = Array.from({ length: 101 }, (_, index) => ({
			id: index + 1,
			author: { login: "u" },
			body: `c${index + 1}`,
			createdAt: "2026-01-01T00:00:00Z",
			url: `https://example.com/c/${index + 1}`,
		}));
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("issue", all),
		});
		const { comments } = await getComments(
			{ workspaceId: nextWorkspace(), kind: "issue", number: 3 },
			context
		);
		expect(sentArgs()[1]).toContain("issue(number:$number)");
		expect(sentArgs()[1]).toContain("number=3");
		expect(comments).toHaveLength(100);
		expect(comments[0]?.id).toBe("2");
		expect(comments.at(-1)?.id).toBe("101");
	});

	it("truncates a long comment body", async () => {
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("issue", [
				{ id: 1, body: "a".repeat(40_001) },
			]),
		});
		const { comments } = await getComments(
			{ workspaceId: nextWorkspace(), kind: "issue", number: 3 },
			context
		);
		expect(comments[0]?.body).toBe(
			`${"a".repeat(40_000)}\n\n... (comment truncated)`
		);
		expect(comments[0]?.editBody).toBeNull();
	});

	it("marks editable comments and keeps the full body when display is truncated", async () => {
		const body = "a".repeat(40_001);
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("issue", [
				{
					id: "node-1",
					databaseId: 11,
					author: { login: "me" },
					body,
					viewerCanUpdate: true,
					viewerCanDelete: true,
				},
				{
					id: "node-2",
					databaseId: 12,
					body,
					viewerCanUpdate: false,
					viewerCanDelete: false,
				},
			]),
		});
		const { comments } = await getComments(
			{ workspaceId: nextWorkspace(), kind: "issue", number: 3 },
			context
		);
		expect(comments[0]).toMatchObject({
			id: "node-1",
			databaseId: 11,
			canEdit: true,
			canDelete: true,
			editBody: body,
		});
		expect(comments[1]).toMatchObject({
			id: "node-2",
			databaseId: 12,
			canEdit: false,
			canDelete: false,
			editBody: null,
		});
	});

	it("marks minimized comments and keeps their reason", async () => {
		fakeGh({
			"repo view": repo,
			"api graphql": commentsResponse("issue", [
				{
					id: 1,
					body: "hidden",
					isMinimized: true,
					minimizedReason: "outdated",
				},
			]),
		});
		const { comments } = await getComments(
			{ workspaceId: nextWorkspace(), kind: "issue", number: 3 },
			context
		);
		expect(comments[0]).toMatchObject({
			isMinimized: true,
			minimizedReason: "outdated",
		});
	});

	it("posts comments on pull requests and issues, then clears the list cache", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"pr comment": "https://example.com/c/1",
			"issue comment": "https://example.com/c/2",
		});
		const workspaceId = nextWorkspace();
		const cached = await list(workspaceId);
		expect(await list(workspaceId)).toBe(cached);
		await expect(
			addComment(
				{
					repository,
					workspaceId,
					kind: "pr",
					number: 7,
					body: "  looks good  ",
				},
				context
			)
		).resolves.toEqual({ url: "https://example.com/c/1" });
		await expect(
			addComment(
				{ repository, workspaceId, kind: "issue", number: 3, body: "thanks" },
				context
			)
		).resolves.toEqual({ url: "https://example.com/c/2" });
		expect(sentWriteArgs()).toEqual([
			"pr comment 7 --body-file -",
			"issue comment 3 --body-file -",
		]);
		expect(writtenBodies()).toEqual(["  looks good  ", "thanks"]);
		expect(await list(workspaceId)).not.toBe(cached);
	});

	it("preserves markdown whitespace in posted comments", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "issue comment": "https://example.com/c/3" });
		const body = "    const x = 1;\n\n\ttabbed";
		await addComment(
			{
				repository,
				workspaceId: nextWorkspace(),
				kind: "issue",
				number: 3,
				body,
			},
			context
		);
		expect(writtenBodies()).toEqual([body]);
	});

	it("rejects an empty comment and reports safe gh failure", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({});
		await expect(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body: "  ",
				},
				context
			)
		).rejects.toThrow("Comment cannot be empty.");
		expect(execCommand).not.toHaveBeenCalled();
		expect(spawnProcess).not.toHaveBeenCalled();

		fakeGhWrites({
			"issue comment": { stderr: "HTTP 403\n", code: 1 },
		});
		await expect(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body: "hi",
				},
				context
			)
		).rejects.toThrow("Could not post the comment: HTTP 403");
		expect(sentWriteArgs()).toEqual(["issue comment 1 --body-file -"]);
	});

	it("never includes the comment body from gh stderr", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"issue comment": {
				stderr: 'HTTP 422: Validation Failed\n{"body":"super-secret-body"}\n',
				code: 1,
			},
		});
		const body = "super-secret-body";
		const error = await rejection(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body,
				},
				context
			)
		);
		expect(error.message).toContain("Could not post the comment: HTTP 422");
		expect(error.message).toContain("may have been posted");
		expect(error.message).not.toContain(body);
	});

	it("rejects a comment above GitHub's length limit", async () => {
		fakeGhWrites({});
		await expect(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body: "a".repeat(65_537),
				},
				context
			)
		).rejects.toThrow("Comment is longer than 65536 characters.");
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("invalidates the list cache when posting fails", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"issue comment": { stderr: "HTTP 500\n", code: 1 },
		});
		const workspaceId = nextWorkspace();
		const cached = await list(workspaceId);
		expect(await list(workspaceId)).toBe(cached);
		await expect(
			addComment(
				{ repository, workspaceId, kind: "issue", number: 1, body: "hi" },
				context
			)
		).rejects.toThrow("Could not post the comment: HTTP 500");
		expect(await list(workspaceId)).not.toBe(cached);
	});

	it("does not leak the body on timeout and says it may have been posted", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "issue comment": { hold: true } });
		vi.useFakeTimers();
		const body = "super-secret-body";
		const error = await timeoutRejection(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body,
				},
				context
			)
		);
		expect(error.message).toContain("may have been posted");
		expect(error.message).not.toContain(body);
		expect(sentWriteArgs()).toEqual(["issue comment 1 --body-file -"]);
		expect(writtenBodies()).toEqual([body]);
		const child = vi.mocked(spawnProcess).mock.results[0]?.value;
		expect(terminateProcess).toHaveBeenCalledWith(child);
	});

	it("ignores stdin errors and reports the close failure", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"issue comment": {
				stdinError: new Error("EPIPE"),
				stderr: "write failed\n",
				code: 1,
			},
		});
		const body = "secret-body";
		const error = await rejection(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body,
				},
				context
			)
		);
		expect(error.message).toContain("may have been posted");
		expect(error.message).not.toContain("write failed");
		expect(error.message).not.toContain(body);
	});

	it("reports a spawn error without leaking the body", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"issue comment": { error: new Error("spawn ENOENT") },
		});
		const body = "secret-body";
		const error = await rejection(
			addComment(
				{
					repository,
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					body,
				},
				context
			)
		);
		expect(error.message).toBe(
			"Could not start gh; the comment was not posted."
		);
		expect(error.message).not.toContain(body);
	});
});

describe("repository verification", () => {
	it("refuses to post after the workspace repository changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/other",
				url: "https://ghe.example.com/o/other",
			},
		});
		fakeGhWrites({ "issue comment": "https://example.com/c/1" });
		await expect(
			addComment(
				{
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					repository,
					body: "hi",
				},
				context
			)
		).rejects.toThrow("The repository changed since this item was loaded.");
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("refuses to post when only the repository host changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/r",
				url: "https://github.com/o/r",
			},
		});
		fakeGhWrites({ "issue comment": "https://example.com/c/1" });
		await expect(
			addComment(
				{
					workspaceId: nextWorkspace(),
					kind: "issue",
					number: 1,
					repository,
					body: "hi",
				},
				context
			)
		).rejects.toThrow("The repository changed since this item was loaded.");
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("refuses to edit a comment after the repository changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/other",
				url: "https://ghe.example.com/o/other",
			},
		});
		fakeGhWrites({ "api --hostname": "" });
		await expect(
			editComment(
				{
					workspaceId: nextWorkspace(),
					repository,
					commentId: 42,
					body: "edited",
				},
				context
			)
		).rejects.toThrow("The repository changed since this item was loaded.");
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("refuses to delete a comment after the repository changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/other",
				url: "https://ghe.example.com/o/other",
			},
		});
		fakeGhWrites({ "api --hostname": "" });
		await expect(
			deleteComment(
				{
					workspaceId: nextWorkspace(),
					repository,
					commentId: 42,
				},
				context
			)
		).rejects.toThrow("The repository changed since this item was loaded.");
		expect(spawnProcess).not.toHaveBeenCalled();
	});
});

describe("editing comments", () => {
	it("edits a comment on the resolved repository host and sends JSON on stdin", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"api --hostname": JSON.stringify({
				html_url: "https://ghe.example.com/o/r/issues/3#issuecomment-42",
			}),
		});
		const body = "    const x = 1;\n\n\ttabbed";
		await expect(
			editComment(
				{ repository, workspaceId: nextWorkspace(), commentId: 42, body },
				context
			)
		).resolves.toEqual({
			url: "https://ghe.example.com/o/r/issues/3#issuecomment-42",
		});
		expect(sentArgs()).toEqual(["repo view --json nameWithOwner,url"]);
		expect(sentWriteArgs()).toEqual([
			"api --hostname ghe.example.com --method PATCH --header Content-Type: application/json repos/o/r/issues/comments/42 --input -",
		]);
		expect(JSON.parse(writtenBodies()[0] ?? "")).toEqual({ body });
	});

	it("accepts GitHub's maximum comment length and clears the list cache", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"api --hostname": JSON.stringify({
				html_url: "https://ghe.example.com/o/r/issues/3#issuecomment-42",
			}),
		});
		const workspaceId = nextWorkspace();
		const cached = await list(workspaceId);
		expect(await list(workspaceId)).toBe(cached);
		const body = "a".repeat(65_536);
		await editComment(
			{ repository, workspaceId, commentId: 42, body },
			context
		);
		expect(JSON.parse(writtenBodies()[0] ?? "").body).toBe(body);
		expect(await list(workspaceId)).not.toBe(cached);
	});

	it("rejects an empty comment and comments above GitHub's length limit", async () => {
		const workspaceId = nextWorkspace();
		await expect(
			editComment(
				{ repository, workspaceId, commentId: 1, body: "  " },
				context
			)
		).rejects.toThrow("Comment cannot be empty.");
		await expect(
			editComment(
				{ repository, workspaceId, commentId: 1, body: "a".repeat(65_537) },
				context
			)
		).rejects.toThrow("Comment is longer than 65536 characters.");
		expect(execCommand).not.toHaveBeenCalled();
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("reports safe gh failure and clears the list cache when editing fails", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"api --hostname": { stderr: "HTTP 403\n", code: 1 },
		});
		const workspaceId = nextWorkspace();
		const cached = await list(workspaceId);
		expect(await list(workspaceId)).toBe(cached);
		const error = await rejection(
			editComment(
				{ repository, workspaceId, commentId: 42, body: "secret-body" },
				context
			)
		);
		expect(error.message).toContain("Could not edit the comment: HTTP 403");
		expect(await list(workspaceId)).not.toBe(cached);
	});

	it("does not leak the body on timeout and says the edit may have been applied", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "api --hostname": { hold: true } });
		vi.useFakeTimers();
		const body = "super-secret-edit";
		const error = await timeoutRejection(
			editComment(
				{ repository, workspaceId: nextWorkspace(), commentId: 42, body },
				context
			)
		);
		expect(error.message).toContain("may have been applied");
		expect(error.message).not.toContain(body);
		expect(JSON.parse(writtenBodies()[0] ?? "").body).toBe(body);
		const child = vi.mocked(spawnProcess).mock.results[0]?.value;
		expect(terminateProcess).toHaveBeenCalledWith(child);
	});
});

describe("deleting comments", () => {
	it("deletes a comment on the resolved repository host", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "api --hostname": "" });
		await expect(
			deleteComment(
				{ repository, workspaceId: nextWorkspace(), commentId: 42 },
				context
			)
		).resolves.toEqual({});
		expect(sentArgs()).toEqual(["repo view --json nameWithOwner,url"]);
		expect(sentWriteArgs()).toEqual([
			"api --hostname ghe.example.com --method DELETE repos/o/r/issues/comments/42",
		]);
		expect(writtenBodies()).toEqual([""]);
	});

	it("clears the list cache after deleting", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "api --hostname": "" });
		const workspaceId = nextWorkspace();
		const cached = await list(workspaceId);
		expect(await list(workspaceId)).toBe(cached);
		await deleteComment({ repository, workspaceId, commentId: 42 }, context);
		expect(await list(workspaceId)).not.toBe(cached);
	});

	it("rejects an invalid comment id before it runs gh", async () => {
		const workspaceId = nextWorkspace();
		await expect(
			deleteComment({ repository, workspaceId, commentId: 0 }, context)
		).rejects.toThrow("Invalid comment id.");
		await expect(
			deleteComment({ repository, workspaceId, commentId: -1 }, context)
		).rejects.toThrow("Invalid comment id.");
		await expect(
			deleteComment(
				{ repository, workspaceId, commentId: Number.MAX_SAFE_INTEGER + 1 },
				context
			)
		).rejects.toThrow("Invalid comment id.");
		expect(execCommand).not.toHaveBeenCalled();
		expect(spawnProcess).not.toHaveBeenCalled();
	});

	it("reports safe gh failure and clears the list cache when deleting fails", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"api --hostname": { stderr: "HTTP 404\n", code: 1 },
		});
		const workspaceId = nextWorkspace();
		const cached = await list(workspaceId);
		expect(await list(workspaceId)).toBe(cached);
		const error = await rejection(
			deleteComment({ repository, workspaceId, commentId: 42 }, context)
		);
		expect(error.message).toContain("Could not delete the comment: HTTP 404");
		expect(await list(workspaceId)).not.toBe(cached);
	});

	it("says a timeout may have deleted the comment and terminates gh", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({ "api --hostname": { hold: true } });
		vi.useFakeTimers();
		const error = await timeoutRejection(
			deleteComment(
				{ repository, workspaceId: nextWorkspace(), commentId: 42 },
				context
			)
		);
		expect(error.message).toContain("may have been deleted");
		const child = vi.mocked(spawnProcess).mock.results[0]?.value;
		expect(terminateProcess).toHaveBeenCalledWith(child);
	});

	it("does not claim deletion when gh cannot start", async () => {
		fakeGh({ "repo view": repo });
		fakeGhWrites({
			"api --hostname": { error: new Error("spawn ENOENT") },
		});
		await expect(
			deleteComment(
				{ repository, workspaceId: nextWorkspace(), commentId: 42 },
				context
			)
		).rejects.toThrow("Could not start gh; the comment was not deleted.");
	});
});

describe("run read time", () => {
	it("stamps the run list before the slow job lookups", async () => {
		vi.useFakeTimers({ now: 1000 });
		vi.mocked(execCommand).mockImplementation((_file, args = []) => {
			const isView = args[1] === "view";
			if (isView) {
				vi.setSystemTime(9000);
			}
			return Promise.resolve({
				stdout: JSON.stringify(isView ? { jobs: [] } : [run()]),
				stderr: "",
			} as never);
		});
		const result = await ci();
		expect(result).toMatchObject({ runsReadAt: 1000, updatedAt: 9000 });
	});
});

describe("caching", () => {
	const calls = () => vi.mocked(execCommand).mock.calls.length;
	const CALLS_PER_LIST = 5;

	it("reuses a result for 30 seconds, then reads again", async () => {
		vi.useFakeTimers({ now: 0 });
		fakeGh({ "repo view": repo });
		const id = nextWorkspace();
		const first = await list(id);
		vi.setSystemTime(29_999);
		expect(await list(id)).toBe(first);
		expect(calls()).toBe(CALLS_PER_LIST);
		vi.setSystemTime(30_000);
		await list(id);
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("skips the cache when forced", async () => {
		fakeGh({ "repo view": repo });
		const id = nextWorkspace();
		await list(id);
		await list(id, true);
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("shares one read between concurrent requests", async () => {
		fakeGh({ "repo view": repo });
		const id = nextWorkspace();
		const [a, b] = await Promise.all([list(id), list(id, true)]);
		expect(a).toBe(b);
		expect(calls()).toBe(CALLS_PER_LIST);
	});

	it("does not cache an in-flight list read after a post", async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let started: () => void = () => undefined;
		const startedGate = new Promise<void>((resolve) => {
			started = resolve;
		});
		vi.mocked(execCommand).mockImplementation(async (_file, args = []) => {
			if (args.join(" ") === "repo view --json nameWithOwner,url") {
				return { stdout: JSON.stringify(repo), stderr: "" } as never;
			}
			started();
			await gate;
			return { stdout: "[]", stderr: "" } as never;
		});
		fakeGhWrites({ "issue comment": "https://example.com/c/1" });
		const id = nextWorkspace();
		const pendingList = list(id);
		await startedGate;
		await addComment(
			{ repository, workspaceId: id, kind: "issue", number: 1, body: "hi" },
			context
		);
		release();
		await pendingList;
		expect(calls()).toBe(CALLS_PER_LIST + 1);
		await list(id);
		expect(calls()).toBe(CALLS_PER_LIST * 2 + 1);
	});

	it("caches each directory separately", async () => {
		fakeGh({ "repo view": repo });
		await list();
		await list();
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("evicts the oldest directory above 50 entries", async () => {
		vi.useFakeTimers({ now: 0 });
		fakeGh({ "repo view": repo });
		const oldest = nextWorkspace();
		const first = await list(oldest);
		const second = nextWorkspace();
		const kept = await list(second);
		await Promise.all(Array.from({ length: 48 }, () => list()));
		expect(await list(second)).toBe(kept);
		expect(await list(oldest)).toBe(first);
		await list();
		expect(await list(oldest)).not.toBe(first);
	});
});

describe("workflow runs", () => {
	it("returns jobs with duration and current step, running runs first", async () => {
		vi.useFakeTimers({ now: Date.parse("2026-01-01T00:02:00Z") });
		fakeGh({
			"run list": [
				run({ databaseId: 1, workflowName: "Done" }),
				run({
					databaseId: 2,
					workflowName: "Busy",
					status: "in_progress",
					conclusion: "",
				}),
			],
			"run view": {
				jobs: [
					{
						name: "build",
						status: "in_progress",
						conclusion: "",
						url: "",
						startedAt: "2026-01-01T00:00:00Z",
						completedAt: "0001-01-01T00:00:00Z",
						steps: [{ name: "Compile", status: "in_progress" }],
					},
				],
			},
		});
		const result = await ci();
		expect(result.ciState).toBe("running");
		expect(result.runs.map((r) => r.workflowName)).toEqual(["Busy", "Done"]);
		expect(result.runs[0]?.jobs[0]).toMatchObject({
			durationSec: 120,
			currentStep: "Compile",
			url: "https://example.com/run/1",
		});
	});

	it("does not read the jobs of a skipped run, and survives a failed jobs read", async () => {
		fakeGh({ "run list": [run({ conclusion: "skipped" })] });
		const skipped = await ci();
		expect(skipped.runs[0]?.jobs).toEqual([]);
		expect(execCommand).toHaveBeenCalledTimes(1);

		fakeGh({ "run list": [run()], "run view": new Error("boom") });
		const failed = await ci();
		expect(failed.ciState).toBe("passed");
		expect(failed.runs[0]).toMatchObject({ jobs: [], jobsError: "boom" });
	});
});

describe("merge", () => {
	const sha = "a".repeat(40);
	const settings = {
		...repo,
		viewerPermission: "WRITE",
		viewerDefaultMergeMethod: "SQUASH",
		mergeCommitAllowed: true,
		squashMergeAllowed: true,
		rebaseMergeAllowed: false,
	};
	const pr = {
		state: "OPEN",
		isDraft: false,
		mergeable: "CONFLICTING",
		headRefOid: sha,
		baseRefName: "main",
	};
	const input = (workspaceId: string) => ({
		workspaceId,
		repository,
		number: 7,
		headSha: sha,
		baseRefName: "main",
		method: "squash" as const,
	});

	it("reports the allowed methods, the viewer's default first", async () => {
		fakeGh({ "repo view": settings, "pr view": pr, "api --hostname": [[]] });
		const detail = await getDetail(
			{ workspaceId: nextWorkspace(), kind: "pr", number: 7 },
			context
		);
		expect(detail.pr?.merge).toEqual({
			state: "OPEN",
			isDraft: false,
			hasConflicts: true,
			headSha: sha,
			viewerCanMerge: true,
			methods: ["squash", "merge"],
		});
	});

	it("drops the methods that the base branch rules forbid", async () => {
		fakeGh({
			"repo view": { ...settings, rebaseMergeAllowed: true },
			"pr view": { ...pr, baseRefName: "release/1" },
			"api --hostname": [
				[{ type: "required_linear_history" }],
				[
					{
						type: "pull_request",
						parameters: { allowed_merge_methods: ["merge", "squash"] },
					},
				],
			],
		});
		const detail = await getDetail(
			{ workspaceId: nextWorkspace(), kind: "pr", number: 7 },
			context
		);
		expect(detail.pr?.merge?.methods).toEqual(["squash"]);
		expect(sentArgs().at(-1)).toContain(
			"--paginate --slurp repos/o/r/rules/branches/release%2F1"
		);
	});

	it("keeps the detail when the merge settings cannot be read", async () => {
		fakeGh({ "repo view": new Error("boom"), "pr view": pr });
		const detail = await getDetail(
			{ workspaceId: nextWorkspace(), kind: "pr", number: 7 },
			context
		);
		expect(detail.pr?.merge).toBeNull();
	});

	it("merges only the head commit that was shown", async () => {
		fakeGh({ "repo view": repo, "pr view": pr });
		fakeGhWrites({});
		await mergePullRequest(input(nextWorkspace()), context);
		const call = writeCalls.at(-1);
		expect(call?.args.join(" ")).toContain("--method PUT");
		expect(call?.args).toContain("repos/o/r/pulls/7/merge");
		expect(JSON.parse(call?.input ?? "")).toEqual({
			sha,
			merge_method: "squash",
		});
	});

	it("does not merge in another repository", async () => {
		fakeGh({ "repo view": repo, "pr view": pr });
		fakeGhWrites({});
		const before = writeCalls.length;
		await expect(
			mergePullRequest(
				{
					...input(nextWorkspace()),
					repository: { ...repository, nameWithOwner: "o/other" },
				},
				context
			)
		).rejects.toThrow("The repository changed");
		expect(writeCalls).toHaveLength(before);
	});

	it.each([
		["HTTP 405", "GitHub refused the merge"],
		["HTTP 409", "The branch changed"],
		["HTTP 502", "may have been merged"],
		["HTTP 403", "write repository contents"],
		["HTTP 422", "Nothing was merged"],
	])("explains a %s failure", async (status, message) => {
		fakeGh({ "repo view": repo, "pr view": pr });
		fakeGhWrites({
			"api --hostname": { code: 1, stderr: `gh: nope (${status})` },
		});
		await expect(
			mergePullRequest(input(nextWorkspace()), context)
		).rejects.toThrow(message);
	});

	const detailWith = async (responses: Responses) => {
		fakeGh({
			"repo view": settings,
			"pr view": pr,
			"api --hostname": [[]],
			...responses,
		});
		const detail = await getDetail(
			{ workspaceId: nextWorkspace(), kind: "pr", number: 7 },
			context
		);
		return detail.pr?.merge;
	};

	it("disables merging when the branch rules cannot be read", async () => {
		await expect(
			detailWith({ "api --hostname": new Error("HTTP 502") })
		).resolves.toBeNull();
	});

	it("treats a plan without rulesets as having no rules", async () => {
		const error = new Error(
			"gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)"
		);
		const merge = await detailWith({ "api --hostname": error });
		expect(merge?.methods).toEqual(["squash", "merge"]);
	});

	it("does not offer merging to a reader, or with unknown conflicts as conflicts", async () => {
		const merge = await detailWith({
			"repo view": { ...settings, viewerPermission: "READ" },
			"pr view": { ...pr, mergeable: "UNKNOWN" },
		});
		expect(merge).toMatchObject({
			viewerCanMerge: false,
			hasConflicts: false,
		});
	});

	it("does not read the rules of a closed pull request", async () => {
		vi.mocked(execCommand).mockClear();
		await detailWith({ "pr view": { ...pr, state: "CLOSED" } });
		expect(sentArgs().join()).not.toContain("rules/branches");
	});

	it("does not merge into a retargeted base branch", async () => {
		fakeGh({
			"repo view": repo,
			"pr view": { ...pr, baseRefName: "release" },
		});
		fakeGhWrites({});
		const before = writeCalls.length;
		await expect(
			mergePullRequest(input(nextWorkspace()), context)
		).rejects.toThrow("The base branch changed");
		expect(writeCalls).toHaveLength(before);
	});

	it("rejects a head commit that is not a full object id", async () => {
		await expect(
			mergePullRequest({ ...input(nextWorkspace()), headSha: "abc" }, context)
		).rejects.toThrow("Invalid head commit.");
	});

	it("rejects an unknown workspace", async () => {
		await expect(mergePullRequest(input("/etc"), context)).rejects.toThrow(
			"Unknown workspace: /etc"
		);
	});

	it.each([
		["succeeds", {}],
		["fails", { code: 1, stderr: "gh: no (HTTP 405)" }],
	])("drops the cached list when the merge %s", async (_name, reply) => {
		fakeGh({ "repo view": repo, "pr view": pr });
		fakeGhWrites({ "api --hostname": reply });
		const workspaceId = nextWorkspace();
		await list(workspaceId);
		await mergePullRequest(input(workspaceId), context).catch(() => undefined);
		vi.mocked(execCommand).mockClear();
		await list(workspaceId);
		expect(sentArgs().join()).toContain("pr list");
	});

	it("reports a gh that cannot start", async () => {
		fakeGh({ "repo view": repo, "pr view": pr });
		fakeGhWrites({ "api --hostname": { error: new Error("ENOENT") } });
		await expect(
			mergePullRequest(input(nextWorkspace()), context)
		).rejects.toThrow("the pull request was not merged");
	});

	it("says a timed out merge may have been applied", async () => {
		vi.useFakeTimers();
		try {
			fakeGh({ "repo view": repo, "pr view": pr });
			fakeGhWrites({ "api --hostname": { hold: true } });
			const result = expect(
				mergePullRequest(input(nextWorkspace()), context)
			).rejects.toThrow("may have been merged");
			await vi.advanceTimersByTimeAsync(15_000);
			await result;
			expect(terminateProcess).toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("pull request diff", () => {
	const sha = "a".repeat(40);
	const otherSha = "b".repeat(40);
	const diffInput = (
		workspaceId = nextWorkspace(),
		overrides: Partial<Parameters<typeof getDiff>[0]> = {}
	) => ({
		workspaceId,
		repository,
		number: 7,
		headSha: sha,
		...overrides,
	});

	it("reads pull request files, summary, statuses and missing patches", async () => {
		fakeGh({
			"repo view": repo,
			"pr view": {
				additions: 12,
				deletions: 3,
				changedFiles: 3,
				url: "https://ghe.example.com/o/r/pull/7",
				headRefOid: sha,
			},
			"api --hostname": [
				{
					filename: "src/app.ts",
					status: "modified",
					additions: 10,
					deletions: 3,
					patch: "@@ -1,3 +1,4 @@\n line\n+added",
					blob_url: "https://ghe.example.com/o/r/blob/abc/src/app.ts",
				},
				{
					filename: "src/new.ts",
					previous_filename: "src/old.ts",
					status: "renamed",
					additions: 2,
					deletions: 0,
					patch: "@@ -1 +1,2 @@\n same\n+extra",
					blob_url: "https://ghe.example.com/o/r/blob/abc/src/new.ts",
				},
				{
					filename: "assets/logo.png",
					status: "added",
					additions: 0,
					deletions: 0,
					blob_url: "https://ghe.example.com/o/r/blob/abc/assets/logo.png",
				},
			],
		});

		const result = await getDiff(diffInput(), context);

		expect(result).toEqual({
			totalFiles: 3,
			additions: 12,
			deletions: 3,
			filesCut: false,
			url: "https://ghe.example.com/o/r/pull/7",
			files: [
				{
					filename: "src/app.ts",
					previousFilename: null,
					status: "modified",
					additions: 10,
					deletions: 3,
					patch: "@@ -1,3 +1,4 @@\n line\n+added",
					patchCut: false,
					url: "https://ghe.example.com/o/r/blob/abc/src/app.ts",
				},
				{
					filename: "src/new.ts",
					previousFilename: "src/old.ts",
					status: "renamed",
					additions: 2,
					deletions: 0,
					patch: "@@ -1 +1,2 @@\n same\n+extra",
					patchCut: false,
					url: "https://ghe.example.com/o/r/blob/abc/src/new.ts",
				},
				{
					filename: "assets/logo.png",
					previousFilename: null,
					status: "added",
					additions: 0,
					deletions: 0,
					patch: null,
					patchCut: false,
					url: "https://ghe.example.com/o/r/blob/abc/assets/logo.png",
				},
			],
		});
		expect(sentArgs()).toContain(
			`api --hostname ghe.example.com repos/o/r/pulls/7/files?per_page=${MAX_DIFF_FILES}`
		);
	});

	it("caps the response at 100 files and marks it truncated", async () => {
		const rawFiles = Array.from({ length: MAX_DIFF_FILES }, (_, index) => ({
			filename: `file-${index}.ts`,
			status: "modified",
			additions: 1,
			deletions: 0,
			patch: "@@ -1 +1 @@\n-a\n+b",
			blob_url: `https://ghe.example.com/o/r/blob/abc/file-${index}.ts`,
		}));
		fakeGh({
			"repo view": repo,
			"pr view": {
				additions: 132,
				deletions: 0,
				changedFiles: 132,
				url: "https://ghe.example.com/o/r/pull/7",
				headRefOid: sha,
			},
			"api --hostname": rawFiles,
		});

		const result = await getDiff(diffInput(), context);

		expect(result.files).toHaveLength(MAX_DIFF_FILES);
		expect(result.totalFiles).toBe(132);
		expect(result.filesCut).toBe(true);
	});

	it("caps each file patch at 500 lines and marks it truncated", async () => {
		const exactPatch = Array.from(
			{ length: MAX_DIFF_LINES },
			(_, i) => `+line ${i + 1}`
		).join("\n");
		const longPatch = Array.from(
			{ length: MAX_DIFF_LINES + 10 },
			(_, i) => `+line ${i + 1}`
		).join("\n");
		fakeGh({
			"repo view": repo,
			"pr view": {
				additions: 1010,
				deletions: 0,
				changedFiles: 2,
				url: "https://ghe.example.com/o/r/pull/7",
				headRefOid: sha,
			},
			"api --hostname": [
				{
					filename: "exact.ts",
					status: "added",
					additions: 500,
					deletions: 0,
					patch: exactPatch,
					blob_url: "https://ghe.example.com/o/r/blob/abc/exact.ts",
				},
				{
					filename: "long.ts",
					status: "added",
					additions: 510,
					deletions: 0,
					patch: `${longPatch}\n`,
					blob_url: "https://ghe.example.com/o/r/blob/abc/long.ts",
				},
			],
		});

		const result = await getDiff(diffInput(), context);

		expect(result.files[0]?.patchCut).toBe(false);
		expect(result.files[0]?.patch?.split("\n")).toHaveLength(MAX_DIFF_LINES);
		expect(result.files[1]?.patchCut).toBe(true);
		const truncatedLines = result.files[1]?.patch?.split("\n") ?? [];
		expect(truncatedLines).toHaveLength(MAX_DIFF_LINES);
		expect(truncatedLines.at(-1)).toBe(`+line ${MAX_DIFF_LINES}`);
	});

	it("refuses to fetch the diff after the workspace repository changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/other",
				url: "https://ghe.example.com/o/other",
			},
			"pr view": {
				additions: 1,
				deletions: 0,
				changedFiles: 1,
				url: "https://ghe.example.com/o/other/pull/7",
				headRefOid: sha,
			},
		});
		vi.mocked(execCommand).mockClear();

		await expect(getDiff(diffInput(), context)).rejects.toThrow(
			"The repository changed since this item was loaded."
		);
		expect(sentArgs()).toEqual(["repo view --json nameWithOwner,url"]);
	});

	it("refuses to fetch the diff when only the repository host changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/r",
				url: "https://github.com/o/r",
			},
		});
		vi.mocked(execCommand).mockClear();

		await expect(getDiff(diffInput(), context)).rejects.toThrow(
			"The repository changed since this item was loaded."
		);
		expect(sentArgs()).toEqual(["repo view --json nameWithOwner,url"]);
	});

	it("rejects before reading files when the pull request head already moved", async () => {
		fakeGh({
			"repo view": repo,
			"pr view": {
				additions: 30,
				deletions: 0,
				changedFiles: 2,
				url: "https://ghe.example.com/o/r/pull/7",
				headRefOid: otherSha,
			},
		});
		vi.mocked(execCommand).mockClear();

		await expect(getDiff(diffInput(), context)).rejects.toThrow(
			"The pull request changed since it was loaded."
		);
		expect(sentArgs().filter((args) => args.startsWith("api "))).toEqual([]);
	});

	it("rejects when a push updates the pull request head between reading totals and files", async () => {
		let prViewCalls = 0;
		vi.mocked(execCommand).mockImplementation((_file, args = []) => {
			const call = `${args[0]} ${args[1]}`;
			if (call === "repo view") {
				return Promise.resolve({
					stdout: JSON.stringify(repo),
					stderr: "",
				} as never);
			}
			if (call === "pr view") {
				prViewCalls += 1;
				const payload =
					prViewCalls === 1
						? {
								additions: 10,
								deletions: 0,
								changedFiles: 1,
								url: "https://ghe.example.com/o/r/pull/7",
								headRefOid: sha,
							}
						: { headRefOid: otherSha };
				return Promise.resolve({
					stdout: JSON.stringify(payload),
					stderr: "",
				} as never);
			}
			if (call === "api --hostname") {
				return Promise.resolve({
					stdout: JSON.stringify([
						{
							filename: "src/first.ts",
							status: "modified",
							additions: 15,
							deletions: 0,
							patch: "@@ -1 +1 @@\n+one",
							blob_url: `https://ghe.example.com/o/r/blob/${otherSha}/src/first.ts`,
						},
						{
							filename: "src/second.ts",
							status: "added",
							additions: 15,
							deletions: 0,
							patch: "@@ -0,0 +1 @@\n+two",
							blob_url: `https://ghe.example.com/o/r/blob/${otherSha}/src/second.ts`,
						},
					]),
					stderr: "",
				} as never);
			}
			return Promise.resolve({ stdout: "", stderr: "" } as never);
		});

		await expect(getDiff(diffInput(), context)).rejects.toThrow(
			"The pull request changed since it was loaded."
		);
		expect(prViewCalls).toBe(2);
	});

	it("rejects when the pull request base changes while the head stays the same", async () => {
		let prViewCalls = 0;
		vi.mocked(execCommand).mockImplementation((_file, args = []) => {
			const call = `${args[0]} ${args[1]}`;
			let payload: unknown = [];
			if (call === "repo view") {
				payload = repo;
			} else if (call === "pr view") {
				prViewCalls += 1;
				const fields = args.at(-1)?.split(",") ?? [];
				const comparison: Record<string, string> = {
					baseRefOid: prViewCalls === 1 ? "c".repeat(40) : "d".repeat(40),
					headRefOid: sha,
				};
				payload = Object.fromEntries(
					Object.entries(comparison).filter(([field]) => fields.includes(field))
				);
			}
			return Promise.resolve({
				stdout: JSON.stringify(payload),
				stderr: "",
			} as never);
		});

		await expect(getDiff(diffInput(), context)).rejects.toThrow(
			"The pull request changed since it was loaded."
		);
		expect(prViewCalls).toBe(2);
	});

	it("rejects an unknown workspace, invalid pull request number and invalid head commit", async () => {
		await expect(getDiff(diffInput("/etc"), context)).rejects.toThrow(
			"Unknown workspace: /etc"
		);
		await expect(
			getDiff(diffInput(nextWorkspace(), { number: 0 }), context)
		).rejects.toThrow("Invalid pull request number.");
		await expect(
			getDiff(diffInput(nextWorkspace(), { headSha: "abc" }), context)
		).rejects.toThrow("Invalid head commit.");
	});
});

describe("pull request commits", () => {
	const sha = "a".repeat(40);
	const otherSha = "b".repeat(40);
	const prUrl = "https://ghe.example.com/o/r/pull/7";
	const commitsInput = (
		workspaceId = nextWorkspace(),
		overrides: Partial<Parameters<typeof getCommits>[0]> = {}
	) => ({
		workspaceId,
		repository,
		number: 7,
		headSha: sha,
		...overrides,
	});

	it("reads every page of commits and maps the message, author and date", async () => {
		fakeGh({
			"repo view": repo,
			"pr view": { baseRefOid: otherSha, headRefOid: sha, url: prUrl },
			"api --hostname": [
				[
					{
						sha,
						html_url: `https://ghe.example.com/o/r/commit/${sha}`,
						author: { login: "octocat" },
						commit: {
							message: "feat: add commits\r\n\r\nIgnored body",
							author: { name: "The Octocat", date: "2026-01-02T03:04:05Z" },
						},
					},
				],
				[
					{
						sha: otherSha,
						html_url: `https://ghe.example.com/o/r/commit/${otherSha}`,
						author: null,
						commit: {
							message: "fix: only a headline",
							author: { name: "Mona Lisa" },
							committer: {
								name: "Mona Lisa",
								date: "2026-01-03T00:00:00Z",
							},
						},
					},
				],
			],
		});

		const result = await getCommits(commitsInput(), context);

		expect(result).toEqual({
			commits: [
				{
					sha,
					title: "feat: add commits",
					author: "octocat",
					date: "2026-01-02T03:04:05Z",
					url: `https://ghe.example.com/o/r/commit/${sha}`,
				},
				{
					sha: otherSha,
					title: "fix: only a headline",
					author: "Mona Lisa",
					date: "2026-01-03T00:00:00Z",
					url: `https://ghe.example.com/o/r/commit/${otherSha}`,
				},
			],
			commitsCut: false,
			url: prUrl,
		});
		expect(sentArgs()).toContain(
			"api --hostname ghe.example.com --paginate --slurp repos/o/r/pulls/7/commits?per_page=100"
		);
	});

	it("caps the response at 250 commits and marks it truncated", async () => {
		const toRaw = (index: number) => ({
			sha: index.toString(16).padStart(40, "0"),
			html_url: `https://ghe.example.com/o/r/commit/${index}`,
			author: { login: "octocat" },
			commit: {
				message: `commit ${index}`,
				author: { name: "The Octocat", date: "2026-01-02T03:04:05Z" },
			},
		});
		const pages = [
			Array.from({ length: 100 }, (_, index) => toRaw(index)),
			Array.from({ length: 100 }, (_, index) => toRaw(index + 100)),
			Array.from({ length: 51 }, (_, index) => toRaw(index + 200)),
		];
		fakeGh({
			"repo view": repo,
			"pr view": { baseRefOid: otherSha, headRefOid: sha, url: prUrl },
			"api --hostname": pages,
		});

		const result = await getCommits(commitsInput(), context);

		expect(result.commits).toHaveLength(MAX_PR_COMMITS);
		expect(result.commits.at(-1)?.title).toBe(`commit ${MAX_PR_COMMITS - 1}`);
		expect(result.commitsCut).toBe(true);
	});

	it("refuses to fetch commits after the workspace repository changes", async () => {
		fakeGh({
			"repo view": {
				nameWithOwner: "o/other",
				url: "https://ghe.example.com/o/other",
			},
		});
		vi.mocked(execCommand).mockClear();

		await expect(getCommits(commitsInput(), context)).rejects.toThrow(
			"The repository changed since this item was loaded."
		);
		expect(sentArgs()).toEqual(["repo view --json nameWithOwner,url"]);
	});

	it("rejects before reading commits when the pull request head already moved", async () => {
		fakeGh({
			"repo view": repo,
			"pr view": { baseRefOid: otherSha, headRefOid: otherSha, url: prUrl },
		});
		vi.mocked(execCommand).mockClear();

		await expect(getCommits(commitsInput(), context)).rejects.toThrow(
			"The pull request changed since it was loaded."
		);
		expect(sentArgs().filter((args) => args.startsWith("api "))).toEqual([]);
	});

	it("rejects when a push updates the pull request head while reading commits", async () => {
		let prViewCalls = 0;
		vi.mocked(execCommand).mockImplementation((_file, args = []) => {
			const call = `${args[0]} ${args[1]}`;
			let payload: unknown = [];
			if (call === "repo view") {
				payload = repo;
			} else if (call === "pr view") {
				prViewCalls += 1;
				payload =
					prViewCalls === 1
						? { baseRefOid: otherSha, headRefOid: sha, url: prUrl }
						: { baseRefOid: otherSha, headRefOid: otherSha };
			} else if (call === "api --hostname") {
				payload = [
					[
						{
							sha,
							commit: { message: "first" },
						},
					],
				];
			}
			return Promise.resolve({
				stdout: JSON.stringify(payload),
				stderr: "",
			} as never);
		});

		await expect(getCommits(commitsInput(), context)).rejects.toThrow(
			"The pull request changed since it was loaded."
		);
		expect(prViewCalls).toBe(2);
	});

	it("rejects when the pull request base changes while the head stays the same", async () => {
		let prViewCalls = 0;
		vi.mocked(execCommand).mockImplementation((_file, args = []) => {
			const call = `${args[0]} ${args[1]}`;
			let payload: unknown = [];
			if (call === "repo view") {
				payload = repo;
			} else if (call === "pr view") {
				prViewCalls += 1;
				const fields = args.at(-1)?.split(",") ?? [];
				const comparison: Record<string, string> = {
					baseRefOid: prViewCalls === 1 ? "c".repeat(40) : "d".repeat(40),
					headRefOid: sha,
					url: prUrl,
				};
				payload = Object.fromEntries(
					Object.entries(comparison).filter(([field]) => fields.includes(field))
				);
			} else if (call === "api --hostname") {
				payload = [[{ sha, commit: { message: "first" } }]];
			}
			return Promise.resolve({
				stdout: JSON.stringify(payload),
				stderr: "",
			} as never);
		});

		await expect(getCommits(commitsInput(), context)).rejects.toThrow(
			"The pull request changed since it was loaded."
		);
		expect(prViewCalls).toBe(2);
	});

	it("rejects an unknown workspace, invalid pull request number and invalid head commit", async () => {
		await expect(getCommits(commitsInput("/etc"), context)).rejects.toThrow(
			"Unknown workspace: /etc"
		);
		await expect(
			getCommits(commitsInput(nextWorkspace(), { number: 0 }), context)
		).rejects.toThrow("Invalid pull request number.");
		await expect(
			getCommits(commitsInput(nextWorkspace(), { headSha: "abc" }), context)
		).rejects.toThrow("Invalid head commit.");
	});
});

describe("getImage", () => {
	const imageRepository = { hostname: "github.com", nameWithOwner: "o/r" };
	const view = { nameWithOwner: "o/r", url: "https://github.com/o/r" };
	const url = "https://github.com/o/r/blob/shots/a/b.jpg?raw=true";

	/** Answers `repo view`, then each REST path. */
	function fakeFiles(files: Record<string, unknown>) {
		vi.mocked(execCommand).mockImplementation((_file, args = []) =>
			Promise.resolve({
				stdout: JSON.stringify(
					args[0] === "repo" ? view : files[args.at(-1) ?? ""]
				),
				stderr: "",
			} as never)
		);
	}

	const read = (imageUrl = url) =>
		getImage(
			{
				workspaceId: nextWorkspace(),
				repository: imageRepository,
				number: 4,
				url: imageUrl,
			},
			context
		);

	it("returns a repository image as a data URI", async () => {
		fakeFiles({
			"repos/o/r/contents/a/b.jpg?ref=shots": { size: 3, content: "YWJj\n" },
		});
		await expect(read()).resolves.toEqual({
			dataUri: "data:image/jpeg;base64,YWJj",
		});
	});

	it("reads a file over 1 MB through the blobs API", async () => {
		fakeFiles({
			"repos/o/r/contents/a/b.jpg?ref=shots": {
				size: 2_000_000,
				content: "",
				sha: "f00",
			},
			"repos/o/r/git/blobs/f00": { content: "YWJj" },
		});
		await expect(read()).resolves.toEqual({
			dataUri: "data:image/jpeg;base64,YWJj",
		});
	});

	it("skips a file too large to send", async () => {
		fakeFiles({
			"repos/o/r/contents/a/b.jpg?ref=shots": { size: 6_000_000 },
		});
		await expect(read()).resolves.toEqual({ dataUri: null });
	});

	it.each([
		"https://github.com/other/r/blob/main/a.png",
		"https://example.com/o/r/blob/main/a.png",
		"https://github.com/o/r/blob/main/secrets.txt",
	])("rejects %s", async (imageUrl) => {
		fakeFiles({});
		await expect(read(imageUrl)).rejects.toThrow(
			"Not an image of this repository."
		);
	});

	const id = "3fc26dc2-6770-484b-a1fc-9268f8717fae";
	const attachment = `https://github.com/user-attachments/assets/${id}`;
	const signed = `https://private-user-images.githubusercontent.com/1/2-${id}.jpg?jwt=a.b-c`;

	it("downloads an attachment through the signed link of a comment", async () => {
		fakeFiles({
			"repos/o/r/issues/4": { body_html: "<p>none</p>" },
			"repos/o/r/issues/4/comments?per_page=100": [
				[{ body_html: `<img src="${signed}">` }],
			],
		});
		const fetch = vi
			.fn()
			.mockResolvedValue(
				new Response("abc", { headers: { "content-type": "image/jpeg" } })
			);
		vi.stubGlobal("fetch", fetch);
		await expect(read(attachment)).resolves.toEqual({
			dataUri: "data:image/jpeg;base64,YWJj",
		});
		expect(fetch.mock.calls[0]?.[0]).toBe(signed);
		vi.unstubAllGlobals();
	});

	it("leaves an attachment without a signed link alone", async () => {
		fakeFiles({
			"repos/o/r/issues/4": { body_html: "" },
			"repos/o/r/issues/4/comments?per_page=100": [[]],
		});
		await expect(read(attachment)).resolves.toEqual({ dataUri: null });
	});
});
