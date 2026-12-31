import { describe, expect, it } from "vitest";
import {
	countHiddenFilters,
	DEFAULT_FILTER,
	isDefaultFilter,
	MAX_REMEMBERED_FILTERS,
	normalizeFilter,
	recallFilter,
	rememberFilter,
	toggleLabel,
} from "./filter-state";

const owner = (workspaceId: string, kind: "pr" | "issue" = "pr") => ({
	kind,
	repository: { hostname: "github.com", nameWithOwner: "o/r" },
	scope: { hostId: "host", workspaceId, directory: "/repo" },
});

describe("list filters", () => {
	it("treats blank input as no filter", () => {
		const blank = normalizeFilter({
			...DEFAULT_FILTER,
			text: "  ",
			author: " @ ",
		});
		expect(isDefaultFilter(blank)).toBe(true);
		expect(isDefaultFilter({ ...DEFAULT_FILTER, state: "all" })).toBe(false);
	});

	it("accepts logins as the list shows them and keeps @me", () => {
		expect(
			normalizeFilter({
				...DEFAULT_FILTER,
				author: "@octocat ",
				assignee: "@Me",
			})
		).toMatchObject({ author: "octocat", assignee: "@me" });
	});

	it("toggles labels and ignores the order they were chosen in", () => {
		const both = toggleLabel(toggleLabel(DEFAULT_FILTER, "b"), "a");
		expect(normalizeFilter(both).labels).toEqual(["a", "b"]);
		expect(toggleLabel(both, "b").labels).toEqual(["a"]);
		expect(countHiddenFilters({ ...both, author: "x" })).toBe(3);
	});

	it("remembers each list of each workspace apart", () => {
		const merged = { ...DEFAULT_FILTER, state: "merged" as const };
		rememberFilter(owner("a"), merged);
		expect(recallFilter(owner("a"))).toEqual(merged);
		expect(recallFilter(owner("a", "issue"))).toEqual(DEFAULT_FILTER);
		expect(recallFilter(owner("b"))).toEqual(DEFAULT_FILTER);
		rememberFilter(owner("a"), DEFAULT_FILTER);
		expect(recallFilter(owner("a"))).toEqual(DEFAULT_FILTER);
	});

	it("drops the oldest filters above the cap", () => {
		const filter = { ...DEFAULT_FILTER, text: "x" };
		for (let i = 0; i <= MAX_REMEMBERED_FILTERS; i += 1) {
			rememberFilter(owner(`cap${i}`), filter);
		}
		expect(recallFilter(owner("cap0"))).toEqual(DEFAULT_FILTER);
		expect(recallFilter(owner("cap1"))).toEqual(filter);
	});
});
