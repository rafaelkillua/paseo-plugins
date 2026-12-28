import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { execCommand } from "@getpaseo/plugin/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCi, getDetail, listGitHub } from "./github";

vi.mock("@getpaseo/plugin/server", () => ({ execCommand: vi.fn() }));

type Responses = Record<string, unknown>;

/** Answers each `gh` call by its "<command> <subcommand>" prefix. An Error value makes the call fail. */
function fakeGh(responses: Responses) {
	vi.mocked(execCommand).mockImplementation((_file, args = []) => {
		const key = `${args[0]} ${args[1]}`;
		const value = responses[key];
		if (value instanceof Error) {
			return Promise.reject(value);
		}
		return Promise.resolve({
			stdout: value === undefined ? "" : JSON.stringify(value),
			stderr: "",
		} as never);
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
const sentArgs = () =>
	vi.mocked(execCommand).mock.calls.map(([, args]) => args.join(" "));

beforeEach(() => {
	vi.mocked(execCommand).mockReset();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

describe("gh calls", () => {
	it("sends the list commands from the workspace directory without GH_REPO", async () => {
		vi.stubEnv("GH_REPO", "someone/else");
		fakeGh({});
		const workspaceId = nextWorkspace();
		await list(workspaceId);
		expect(sentArgs()).toEqual([
			"repo view --json nameWithOwner,url",
			"repo view --json issues,pullRequests",
			"pr list --state open --limit 200 --json number,title,url,author,headRefName,headRefOid,updatedAt,isDraft",
			"issue list --state open --limit 200 --json number,title,url,author,labels,updatedAt",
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
			"pr view 7 --json title,body,author,labels,headRefName,baseRefName,additions,deletions,changedFiles",
			`run list --commit=abc --limit 100 --json ${RUN_FIELDS}`,
			"run view 1 --json jobs",
		]);
	});

	it("rejects an unknown workspace before it runs gh", async () => {
		fakeGh({});
		const workspaceId = "/etc";
		const error = "Unknown workspace: /etc";
		await expect(list(workspaceId)).rejects.toThrow(error);
		await expect(
			getDetail({ workspaceId, kind: "issue", number: 1 }, context)
		).rejects.toThrow(error);
		await expect(
			getCi({ workspaceId, headSha: "abc" }, context)
		).rejects.toThrow(error);
		expect(execCommand).not.toHaveBeenCalled();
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
			"repo view": { nameWithOwner: "o/r", url: "u" },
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
				? JSON.stringify({ nameWithOwner: "o/r", url: "u" })
				: "[]";
			return Promise.resolve({ stdout, stderr: "" } as never);
		});
		const result = await list();
		expect(result.repo).toEqual({ nameWithOwner: "o/r", url: "u" });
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
		fakeGh({});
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
		fakeGh({});
		const id = nextWorkspace();
		await list(id);
		await list(id, true);
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("shares one read between concurrent requests", async () => {
		fakeGh({});
		const id = nextWorkspace();
		const [a, b] = await Promise.all([list(id), list(id, true)]);
		expect(a).toBe(b);
		expect(calls()).toBe(CALLS_PER_LIST);
	});

	it("caches each directory separately", async () => {
		fakeGh({});
		await list();
		await list();
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("evicts the oldest directory above 50 entries", async () => {
		vi.useFakeTimers({ now: 0 });
		fakeGh({});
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
