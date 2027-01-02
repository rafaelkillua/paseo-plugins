import type { RpcInput } from "@getpaseo/plugin";
import type {
	diffRpc,
	Issue,
	PullRequest,
	RepositoryRef,
} from "../shared/github";
import { githubDiffKey } from "./query-keys";
import type { Scope } from "./ui";

/** The expanded files live in the diff view, so leaving it discards them. */
export type PrSelection = { kind: "pr"; item: PullRequest } & (
	| { view: "detail" | "ci" | "commits" }
	| { view: "diff"; expandedFiles: ReadonlySet<string> }
);

export type DiffSelection = Extract<PrSelection, { view: "diff" }>;

export interface CommitsSelection {
	item: PullRequest;
	kind: "pr";
	view: "commits";
}

export type Selection = PrSelection | { kind: "issue"; item: Issue };

export function showView(
	{ item }: PrSelection,
	view: PrSelection["view"]
): PrSelection {
	return view === "diff"
		? { kind: "pr", item, view, expandedFiles: new Set() }
		: { kind: "pr", item, view };
}

/** The diff is shown, and fetched, only in this view. */
export function isDiffView(selection: Selection): selection is DiffSelection {
	return selection.kind === "pr" && selection.view === "diff";
}

export function toggleFile(
	selection: DiffSelection,
	filename: string
): DiffSelection {
	const expandedFiles = new Set(selection.expandedFiles);
	if (!expandedFiles.delete(filename)) {
		expandedFiles.add(filename);
	}
	return { ...selection, expandedFiles };
}

export function diffQueryOptions<T>({
	scope,
	repository,
	selection,
	fetchDiff,
}: {
	scope: Scope;
	repository: RepositoryRef;
	selection: PrSelection;
	fetchDiff: (input: RpcInput<typeof diffRpc>) => Promise<T>;
}) {
	const { number, headSha } = selection.item;
	return {
		queryKey: githubDiffKey({ scope, repository, number, headSha }),
		queryFn: () =>
			fetchDiff({
				workspaceId: scope.workspaceId,
				repository,
				number,
				headSha,
			}),
		enabled: isDiffView(selection),
		staleTime: 0,
	};
}
