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

/** The list cache lives in the module, so each test uses its own directory. */
let counter = 0;
const nextCwd = () => {
	counter += 1;
	return `/repo-${counter}`;
};

beforeEach(() => {
	vi.mocked(execCommand).mockReset();
});

afterEach(() => {
	vi.useRealTimers();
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
			const { prs } = await listGitHub({ cwd: nextCwd(), force: false });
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
		const { prs } = await listGitHub({ cwd: nextCwd(), force: false });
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
		const { prs } = await listGitHub({ cwd: nextCwd(), force: false });
		expect(prs[0]?.ciState).toBe("passed");
	});
});

describe("list mapping", () => {
	it("maps pull requests, issues and labels", async () => {
		fakeGh({
			"repo view": { nameWithOwner: "o/r", url: "https://example.com/o/r" },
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
		const result = await listGitHub({ cwd: nextCwd(), force: false });
		expect(result.repo).toEqual({
			nameWithOwner: "o/r",
			url: "https://example.com/o/r",
		});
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

	it("matches runs by branch when no run has the head commit", async () => {
		fakeGh({ "pr list": [rawPr], "run list": [run({ headSha: "old" })] });
		const { prs } = await listGitHub({ cwd: nextCwd(), force: false });
		expect(prs[0]).toMatchObject({ hasRuns: true, ciState: "passed" });
	});

	it("keeps each failure in its own section, with the gh stderr", async () => {
		fakeGh({
			"repo view": { nameWithOwner: "o/r", url: "u" },
			"issue list": Object.assign(new Error("Command failed"), {
				stderr: "issues are disabled\n",
			}),
		});
		const result = await listGitHub({ cwd: nextCwd(), force: false });
		expect(result.issueError).toBe("issues are disabled");
		expect(result.prError).toBeNull();
		expect(result.repoError).toBeNull();
		expect(result.issues).toEqual([]);
	});

	it("truncates a long description", async () => {
		fakeGh({ "issue view": { body: "a".repeat(40_001) } });
		const detail = await getDetail({
			cwd: nextCwd(),
			kind: "issue",
			number: 1,
		});
		expect(detail.body).toBe(
			`${"a".repeat(40_000)}\n\n... (description truncated)`
		);
		expect(detail.pr).toBeNull();
	});
});

describe("caching", () => {
	const calls = () => vi.mocked(execCommand).mock.calls.length;
	const CALLS_PER_LIST = 4;

	it("reuses a result for 30 seconds, then reads again", async () => {
		vi.useFakeTimers({ now: 0 });
		fakeGh({});
		const cwd = nextCwd();
		const first = await listGitHub({ cwd, force: false });
		vi.setSystemTime(29_999);
		expect(await listGitHub({ cwd, force: false })).toBe(first);
		expect(calls()).toBe(CALLS_PER_LIST);
		vi.setSystemTime(30_000);
		await listGitHub({ cwd, force: false });
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("skips the cache when forced", async () => {
		fakeGh({});
		const cwd = nextCwd();
		await listGitHub({ cwd, force: false });
		await listGitHub({ cwd, force: true });
		expect(calls()).toBe(CALLS_PER_LIST * 2);
	});

	it("shares one read between concurrent requests", async () => {
		fakeGh({});
		const cwd = nextCwd();
		const [a, b] = await Promise.all([
			listGitHub({ cwd, force: false }),
			listGitHub({ cwd, force: true }),
		]);
		expect(a).toBe(b);
		expect(calls()).toBe(CALLS_PER_LIST);
	});

	it("caches each directory separately", async () => {
		fakeGh({});
		await listGitHub({ cwd: nextCwd(), force: false });
		await listGitHub({ cwd: nextCwd(), force: false });
		expect(calls()).toBe(CALLS_PER_LIST * 2);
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
		const ci = await getCi({
			cwd: nextCwd(),
			branch: "feature",
			headSha: "abc",
		});
		expect(ci.ciState).toBe("running");
		expect(ci.runs.map((r) => r.workflowName)).toEqual(["Busy", "Done"]);
		expect(ci.runs[0]?.jobs[0]).toMatchObject({
			durationSec: 120,
			currentStep: "Compile",
			url: "https://example.com/run/1",
		});
	});

	it("does not read the jobs of a skipped run, and survives a failed jobs read", async () => {
		fakeGh({
			"run list": [run({ conclusion: "skipped" })],
		});
		const skipped = await getCi({ cwd: nextCwd(), branch: "", headSha: "abc" });
		expect(skipped.runs[0]?.jobs).toEqual([]);
		expect(execCommand).toHaveBeenCalledTimes(1);

		fakeGh({ "run list": [run()], "run view": new Error("boom") });
		const failed = await getCi({ cwd: nextCwd(), branch: "", headSha: "abc" });
		expect(failed.runs[0]?.jobs).toEqual([]);
	});
});
