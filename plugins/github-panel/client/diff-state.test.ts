import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { PullRequest, RepositoryRef } from "../shared/github";
import type { PrSelection, Selection } from "./diff-state";
import {
	diffQueryOptions,
	isDiffView,
	showView,
	toggleFile,
} from "./diff-state";
import { githubDiffKey } from "./query-keys";

const scope = { hostId: "host", workspaceId: "w1", directory: "/repo" };
const repository: RepositoryRef = {
	hostname: "ghe.example.com",
	nameWithOwner: "o/r",
};
const pr: PullRequest = {
	number: 7,
	title: "Add diff view",
	url: "https://ghe.example.com/o/r/pull/7",
	author: "octocat",
	branch: "feature",
	headSha: "a".repeat(40),
	isDraft: false,
	state: "open",
	updatedAt: "2026-01-02T00:00:00Z",
	ciState: "passed",
	hasRuns: true,
};
const detail: PrSelection = { kind: "pr", item: pr, view: "detail" };

const openDiff = (selection: PrSelection) => {
	const next = showView(selection, "diff");
	if (!isDiffView(next)) {
		throw new Error("Expected the diff view.");
	}
	return next;
};

describe("diff view state", () => {
	it("shows the diff dialog only after View diff", () => {
		const issue: Selection = {
			kind: "issue",
			item: {
				number: 3,
				title: "Bug",
				url: "https://ghe.example.com/o/r/issues/3",
				author: "octocat",
				labels: [],
				state: "open",
				updatedAt: "2026-01-02T00:00:00Z",
			},
		};

		expect(isDiffView(issue)).toBe(false);
		expect(isDiffView(detail)).toBe(false);
		expect(isDiffView(showView(detail, "ci"))).toBe(false);
		expect(isDiffView(showView(detail, "commits"))).toBe(false);
		expect(isDiffView(showView(detail, "diff"))).toBe(true);
		expect(isDiffView(showView(openDiff(detail), "detail"))).toBe(false);
	});

	it("starts with every file closed and toggles each one on its own", () => {
		const opened = openDiff(detail);
		expect([...opened.expandedFiles]).toEqual([]);

		const both = toggleFile(toggleFile(opened, "src/a.ts"), "src/b.ts");
		expect([...both.expandedFiles]).toEqual(["src/a.ts", "src/b.ts"]);
		expect([...toggleFile(both, "src/a.ts").expandedFiles]).toEqual([
			"src/b.ts",
		]);
		expect([...opened.expandedFiles]).toEqual([]);
	});

	it("closes every file again after Back and View diff", () => {
		const expanded = toggleFile(openDiff(detail), "src/a.ts");

		const reopened = openDiff(showView(expanded, "detail"));

		expect([...reopened.expandedFiles]).toEqual([]);
	});

	it("fetches the diff only once View diff is selected", () => {
		const fetchDiff = vi.fn().mockResolvedValue({});
		const optionsOf = (selection: PrSelection) =>
			diffQueryOptions({ scope, repository, selection, fetchDiff });
		const client = new QueryClient();
		const observer = new QueryObserver(client, optionsOf(detail));
		const unsubscribe = observer.subscribe(() => undefined);

		observer.setOptions(optionsOf(showView(detail, "ci")));
		expect(fetchDiff).not.toHaveBeenCalled();

		observer.setOptions(optionsOf(showView(detail, "diff")));
		expect(fetchDiff).toHaveBeenCalledTimes(1);

		unsubscribe();
		client.clear();
	});

	it("requests the repository and head commit of its cache key", async () => {
		const fetchDiff = vi.fn().mockResolvedValue({});

		const options = diffQueryOptions({
			scope,
			repository,
			selection: openDiff(detail),
			fetchDiff,
		});
		await options.queryFn();

		expect(options.queryKey).toEqual(
			githubDiffKey({
				scope,
				repository,
				number: pr.number,
				headSha: pr.headSha,
			})
		);
		expect(fetchDiff).toHaveBeenCalledWith({
			workspaceId: scope.workspaceId,
			repository,
			number: pr.number,
			headSha: pr.headSha,
		});
	});
});
