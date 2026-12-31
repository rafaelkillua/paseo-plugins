import type { Kind, ListFilter, RepositoryRef } from "../shared/github";
import { repositoryKey } from "../shared/github";
import type { Scope } from "./ui";

/** What the panel shows before any filter is chosen. */
export const DEFAULT_FILTER: ListFilter = {
	state: "open",
	text: "",
	labels: [],
	author: "",
	assignee: "",
};

const LEADING_AT = /^@/u;

/** Filters behind the "Filters" button. */
export const countHiddenFilters = ({ labels, author, assignee }: ListFilter) =>
	labels.length + (author ? 1 : 0) + (assignee ? 1 : 0);

export const isDefaultFilter = (filter: ListFilter) =>
	filter.state === DEFAULT_FILTER.state &&
	!filter.text &&
	countHiddenFilters(filter) === 0;

/** The list shows logins as `@name`, while GitHub wants `name`, except in `@me`. */
function normalizeLogin(value: string): string {
	const login = value.trim();
	return login.toLowerCase() === "@me" ? "@me" : login.replace(LEADING_AT, "");
}

/** Drops differences that do not change the result, such as a trailing space. */
export function normalizeFilter(filter: ListFilter): ListFilter {
	return {
		state: filter.state,
		text: filter.text.trim().replace(/\s+/gu, " "),
		labels: [...filter.labels].sort(),
		author: normalizeLogin(filter.author),
		assignee: normalizeLogin(filter.assignee),
	};
}

export function toggleLabel(filter: ListFilter, name: string): ListFilter {
	return {
		...filter,
		labels: filter.labels.includes(name)
			? filter.labels.filter((label) => label !== name)
			: [...filter.labels, name],
	};
}

export const MAX_REMEMBERED_FILTERS = 50;

/** Lives as long as the app: a closed panel reopens with its filters, a reload clears them. */
const remembered = new Map<string, ListFilter>();

interface FilterOwner {
	kind: Kind;
	repository: RepositoryRef;
	scope: Scope;
}

const ownerKey = ({ kind, repository, scope }: FilterOwner) =>
	JSON.stringify([
		scope.hostId,
		scope.workspaceId,
		scope.directory,
		repositoryKey(repository),
		kind,
	]);

export const recallFilter = (owner: FilterOwner): ListFilter =>
	remembered.get(ownerKey(owner)) ?? DEFAULT_FILTER;

export function rememberFilter(owner: FilterOwner, filter: ListFilter) {
	const key = ownerKey(owner);
	remembered.delete(key);
	if (isDefaultFilter(filter)) {
		return;
	}
	remembered.set(key, filter);
	for (const oldest of remembered.keys()) {
		if (remembered.size <= MAX_REMEMBERED_FILTERS) {
			break;
		}
		remembered.delete(oldest);
	}
}
