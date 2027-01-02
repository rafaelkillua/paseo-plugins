import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Kind, ListFilter, RepositoryRef } from "../shared/github";
import { labelsRpc, searchRpc } from "../shared/github";
import {
	isDefaultFilter,
	normalizeFilter,
	recallFilter,
	rememberFilter,
} from "./filter-state";
import { githubLabelsKey, githubSearchKey } from "./query-keys";
import type { Scope } from "./ui";

/** GitHub limits searches per minute, so wait for a pause in typing. */
const FILTER_DELAY_MS = 400;

function useDebounced<T>(value: T, delayMs: number): T {
	const [settled, setSettled] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setSettled(value), delayMs);
		return () => clearTimeout(timer);
	}, [value, delayMs]);
	return settled;
}

/** The filter of one list, and its results once it differs from the default. */
export function useListFilter(
	kind: Kind,
	repository: RepositoryRef,
	scope: Scope
) {
	const search = useRpc(searchRpc);
	const owner = { kind, repository, scope };
	const [filter, setFilter] = useState(() => recallFilter(owner));
	// Going back to the default settles at once, so that typing again right after
	// does not bring back the search that was just cleared.
	const cleared = isDefaultFilter(normalizeFilter(filter));
	const applied = normalizeFilter(
		useDebounced(filter, cleared ? 0 : FILTER_DELAY_MS)
	);
	const active = !(cleared || isDefaultFilter(applied));
	const query = useQuery({
		queryKey: githubSearchKey({ scope, repository, kind, filter: applied }),
		queryFn: () =>
			search({
				workspaceId: scope.workspaceId,
				repository,
				kind,
				filter: applied,
			}),
		enabled: active,
		staleTime: 30_000,
		// A retry would spend the search rate limit and delay the message.
		retry: false,
	});
	return {
		active,
		/** Changes with the results, so that paging restarts. */
		resultKey: active ? JSON.stringify(applied) : "default",
		data: query.data,
		error: query.error?.message ?? null,
		applied,
		filter,
		setFilter: (next: ListFilter) => {
			setFilter(next);
			rememberFilter(owner, next);
		},
	};
}

export type ListFilterState = ReturnType<typeof useListFilter>;

export function useLabelsQuery(repository: RepositoryRef, scope: Scope) {
	const readLabels = useRpc(labelsRpc);
	return useQuery({
		queryKey: githubLabelsKey(scope, repository),
		queryFn: () => readLabels({ workspaceId: scope.workspaceId, repository }),
		staleTime: 300_000,
	});
}
