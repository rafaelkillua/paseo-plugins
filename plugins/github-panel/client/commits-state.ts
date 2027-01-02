import type { RpcInput } from "@getpaseo/plugin";
import type { commitsRpc, RepositoryRef } from "../shared/github";
import type { CommitsSelection, PrSelection, Selection } from "./diff-state";
import { githubCommitsKey } from "./query-keys";
import type { Scope } from "./ui";

/** The commit list is shown, and fetched, only in this view. */
export function isCommitsView(
	selection: Selection
): selection is CommitsSelection {
	return selection.kind === "pr" && selection.view === "commits";
}

export function commitsQueryOptions<T>({
	scope,
	repository,
	selection,
	fetchCommits,
}: {
	scope: Scope;
	repository: RepositoryRef;
	selection: PrSelection;
	fetchCommits: (input: RpcInput<typeof commitsRpc>) => Promise<T>;
}) {
	const { number, headSha } = selection.item;
	return {
		queryKey: githubCommitsKey({ scope, repository, number, headSha }),
		queryFn: () =>
			fetchCommits({
				workspaceId: scope.workspaceId,
				repository,
				number,
				headSha,
			}),
		enabled: isCommitsView(selection),
		staleTime: 0,
	};
}
