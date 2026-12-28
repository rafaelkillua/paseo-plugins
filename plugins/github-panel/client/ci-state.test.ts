import { describe, expect, it } from "vitest";
import type { PullRequest } from "../shared/github";
import { addCiReport, applyCiReports } from "./ci-state";

const pr = {
	number: 7,
	headSha: "new",
	ciState: "none",
	hasRuns: false,
} as PullRequest;

const list = { prs: [pr], runsReadAt: 100 };

const apply = (headSha: string, runsReadAt: number) =>
	applyCiReports(
		list,
		addCiReport(
			{},
			{ number: 7, headSha, runsReadAt, ciState: "passed", hasRuns: true }
		)
	).prs[0];

describe("applyCiReports", () => {
	it("updates the pull request with the same number and commit", () => {
		expect(apply("new", 101)).toMatchObject({
			ciState: "passed",
			hasRuns: true,
		});
	});

	it("ignores a report about an older commit", () => {
		expect(apply("old", 101)).toBe(pr);
	});

	it("ignores a cached report older than the list", () => {
		expect(apply("new", 99)).toBe(pr);
	});
});
