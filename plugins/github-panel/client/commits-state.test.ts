import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { PullRequest, RepositoryRef } from "../shared/github";
import { commitsQueryOptions, isCommitsView } from "./commits-state";
import type { PrSelection, Selection } from "./diff-state";
import { showView } from "./diff-state";
import { githubCommitsKey } from "./query-keys";

const scope = { hostId: "host", workspaceId: "w1", directory: "/repo" };
const repository: RepositoryRef = {
	hostname: "ghe.example.com",
	nameWithOwner: "o/r",
};
const pr: PullRequest = {
	number: 7,
	title: "Add commits view",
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

describe("commits view state", () => {
	it("shows the commits dialog only after View commits", () => {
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

		expect(isCommitsView(issue)).toBe(false);
		expect(isCommitsView(detail)).toBe(false);
		expect(isCommitsView(showView(detail, "ci"))).toBe(false);
		expect(isCommitsView(showView(detail, "diff"))).toBe(false);
		expect(isCommitsView(showView(detail, "commits"))).toBe(true);
		expect(isCommitsView(showView(showView(detail, "commits"), "detail"))).toBe(
			false
		);
	});

	it("fetches commits only once View commits is selected", () => {
		const fetchCommits = vi.fn().mockResolvedValue({});
		const optionsOf = (selection: PrSelection) =>
			commitsQueryOptions({ scope, repository, selection, fetchCommits });
		const client = new QueryClient();
		const observer = new QueryObserver(client, optionsOf(detail));
		const unsubscribe = observer.subscribe(() => undefined);

		observer.setOptions(optionsOf(showView(detail, "diff")));
		expect(fetchCommits).not.toHaveBeenCalled();

		observer.setOptions(optionsOf(showView(detail, "commits")));
		expect(fetchCommits).toHaveBeenCalledTimes(1);

		unsubscribe();
		client.clear();
	});

	it("requests the repository and head commit of its cache key", async () => {
		const fetchCommits = vi.fn().mockResolvedValue({});

		const options = commitsQueryOptions({
			scope,
			repository,
			selection: showView(detail, "commits"),
			fetchCommits,
		});
		await options.queryFn();

		expect(options.queryKey).toEqual(
			githubCommitsKey({
				scope,
				repository,
				number: pr.number,
				headSha: pr.headSha,
			})
		);
		expect(fetchCommits).toHaveBeenCalledWith({
			workspaceId: scope.workspaceId,
			repository,
			number: pr.number,
			headSha: pr.headSha,
		});
	});
});
