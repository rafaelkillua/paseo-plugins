import type { QueryClient } from "@tanstack/react-query";
import type { Kind, ListFilter, RepositoryRef } from "../shared/github";
import { repositoryKey } from "../shared/github";
import type { CommentTargetIdentity } from "./comment-state";
import type { Scope } from "./ui";

export interface CommentTarget extends CommentTargetIdentity {
	scope: Scope;
}

export const githubListKey = (scope: Scope) => ["github-list", scope] as const;

/** Extends the list key, so whatever refreshes the list refreshes the searches. */
export const githubSearchKey = ({
	scope,
	repository,
	kind,
	filter,
}: {
	scope: Scope;
	repository: RepositoryRef;
	kind: Kind;
	filter: ListFilter;
}) =>
	[...githubListKey(scope), repositoryKey(repository), kind, filter] as const;

export const githubLabelsKey = (scope: Scope, repository: RepositoryRef) =>
	[...githubListKey(scope), "labels", repositoryKey(repository)] as const;

/**
 * Refetches the list, its searches and labels. Cancels first: a first read
 * still in flight would otherwise be reused and keep the old response.
 */
export async function invalidateListQueries(
	queryClient: QueryClient,
	scope: Scope
) {
	const queryKey = githubListKey(scope);
	await queryClient.cancelQueries({ queryKey });
	await queryClient.invalidateQueries({ queryKey });
}

export const githubCommentsKey = ({
	scope,
	repository,
	kind,
	number,
}: CommentTarget) =>
	["github-comments", scope, repositoryKey(repository), kind, number] as const;

export const githubDetailKey = ({
	scope,
	repository,
	kind,
	number,
}: CommentTarget) =>
	["github-detail", scope, repositoryKey(repository), kind, number] as const;

export const githubImageKey = (
	scope: Scope,
	repository: RepositoryRef,
	url: string
) => ["github-image", scope, repositoryKey(repository), url] as const;

export const githubCiKey = ({
	scope,
	repository,
	number,
	headSha,
}: Omit<CommentTarget, "kind"> & { headSha: string }) =>
	["github-ci", scope, repositoryKey(repository), number, headSha] as const;

export const githubDiffKey = ({
	scope,
	repository,
	number,
	headSha,
}: Omit<CommentTarget, "kind"> & { headSha: string }) =>
	["github-diff", scope, repositoryKey(repository), number, headSha] as const;

export const githubCommitsKey = ({
	scope,
	repository,
	number,
	headSha,
}: Omit<CommentTarget, "kind"> & { headSha: string }) =>
	[
		"github-commits",
		scope,
		repositoryKey(repository),
		number,
		headSha,
	] as const;

/** Refreshes both the thread and the list after a comment write. */
export async function invalidateCommentQueries(
	queryClient: QueryClient,
	target: CommentTarget
) {
	const commentsKey = githubCommentsKey(target);
	// A first read already in flight would otherwise be reused by
	// invalidateQueries and keep the pre-write response.
	await queryClient.cancelQueries({ queryKey: commentsKey });
	return Promise.all([
		queryClient.invalidateQueries({ queryKey: commentsKey }),
		invalidateListQueries(queryClient, target.scope),
	]);
}
