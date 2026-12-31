import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
	githubCiKey,
	githubCommentsKey,
	githubDetailKey,
	githubDiffKey,
	githubListKey,
	githubSearchKey,
	invalidateCommentQueries,
} from "./query-keys";

const scope = {
	hostId: "host",
	workspaceId: "w1",
	directory: "/repo",
};
const repository = { hostname: "ghe.example.com", nameWithOwner: "o/r" };
const target = { scope, repository, kind: "pr" as const, number: 7 };

describe("query keys", () => {
	it("refreshes filtered lists together with the list", () => {
		const listKey = githubListKey(scope);
		const searchKey = githubSearchKey({
			scope,
			repository,
			kind: "pr",
			filter: { state: "all", text: "", labels: [], author: "", assignee: "" },
		});
		expect(searchKey.slice(0, listKey.length)).toEqual(listKey);
	});

	it("keeps the same item on different repositories in separate caches", () => {
		const sameNameOnGitHub = {
			...target,
			repository: { hostname: "github.com", nameWithOwner: "o/r" },
		};
		const sameItemOtherOwner = {
			...target,
			repository: { hostname: "ghe.example.com", nameWithOwner: "o/other" },
		};

		expect(githubCommentsKey(target)).not.toEqual(
			githubCommentsKey(sameNameOnGitHub)
		);
		expect(githubCommentsKey(target)).not.toEqual(
			githubCommentsKey(sameItemOtherOwner)
		);
		expect(githubDetailKey(target)).not.toEqual(
			githubDetailKey(sameNameOnGitHub)
		);
		expect(
			githubCiKey({
				scope,
				repository,
				number: 7,
				headSha: "abc",
			})
		).not.toEqual(
			githubCiKey({
				scope,
				repository: sameNameOnGitHub.repository,
				number: 7,
				headSha: "abc",
			})
		);
		expect(
			githubDiffKey({
				scope,
				repository,
				number: 7,
				headSha: "abc",
			})
		).not.toEqual(
			githubDiffKey({
				scope,
				repository: sameNameOnGitHub.repository,
				number: 7,
				headSha: "abc",
			})
		);
		expect(
			githubDiffKey({
				scope,
				repository,
				number: 7,
				headSha: "abc",
			})
		).not.toEqual(
			githubDiffKey({
				scope,
				repository,
				number: 7,
				headSha: "def",
			})
		);
	});

	it("cancels an in-flight comments read before invalidating it", async () => {
		let releaseCancel: () => void = () => undefined;
		const cancelQueries = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					releaseCancel = resolve;
				})
		);
		const invalidateQueries = vi.fn(() => Promise.resolve());
		const queryClient = {
			cancelQueries,
			invalidateQueries,
		} as unknown as QueryClient;

		const pending = invalidateCommentQueries(queryClient, target);

		expect(cancelQueries).toHaveBeenCalledWith({
			queryKey: githubCommentsKey(target),
		});
		expect(invalidateQueries).not.toHaveBeenCalled();

		releaseCancel();
		await pending;

		expect(invalidateQueries).toHaveBeenCalledWith({
			queryKey: githubCommentsKey(target),
		});
		expect(invalidateQueries).toHaveBeenCalledWith({
			queryKey: githubListKey(scope),
		});
	});
});
