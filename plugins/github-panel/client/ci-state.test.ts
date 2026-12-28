import { describe, expect, it } from "vitest";
import type { PullRequest } from "../shared/github";
import { applyCiReport } from "./ci-state";

const pr = {
	number: 7,
	headSha: "new",
	ciState: "none",
	hasRuns: false,
} as PullRequest;

const report = { number: 7, ciState: "passed", hasRuns: true } as const;

describe("applyCiReport", () => {
	it("updates the pull request with the same number and commit", () => {
		const list = applyCiReport({ prs: [pr] }, { ...report, headSha: "new" });
		expect(list.prs[0]).toMatchObject({ ciState: "passed", hasRuns: true });
	});

	it("ignores a report about an older commit", () => {
		const list = applyCiReport({ prs: [pr] }, { ...report, headSha: "old" });
		expect(list.prs[0]).toBe(pr);
	});
});
