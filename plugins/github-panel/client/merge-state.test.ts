import { describe, expect, it } from "vitest";
import type { MergeInfo } from "../shared/github";
import { snapshotOutdated, unavailableReason } from "./merge-state";

const merge: MergeInfo = {
	state: "OPEN",
	isDraft: false,
	hasConflicts: false,
	headSha: "a",
	viewerCanMerge: true,
	methods: ["squash", "merge"],
};
const snapshot = {
	baseRefName: "main",
	headRefName: "topic",
	headSha: "a",
	methods: merge.methods,
};

describe("unavailableReason", () => {
	it("allows an open, clean pull request", () => {
		expect(unavailableReason(merge)).toBeNull();
	});

	it.each<[Partial<MergeInfo>, string]>([
		[{ state: "MERGED" }, "was merged"],
		[{ state: "CLOSED" }, "is closed"],
		[{ isDraft: true }, "Draft"],
		[{ hasConflicts: true }, "conflicts"],
		[{ viewerCanMerge: false }, "permission"],
		[{ methods: [] }, "no merge method"],
	])("blocks %o", (change, message) => {
		expect(unavailableReason({ ...merge, ...change })).toContain(message);
	});
});

describe("snapshotOutdated", () => {
	it("keeps a matching read", () => {
		expect(snapshotOutdated(snapshot, { baseRefName: "main", merge })).toBe(
			false
		);
	});

	it.each([
		["a retargeted base", { baseRefName: "release", merge }],
		[
			"a new commit",
			{ baseRefName: "main", merge: { ...merge, headSha: "b" } },
		],
		[
			"a removed method",
			{
				baseRefName: "main",
				merge: { ...merge, methods: ["merge" as const] },
			},
		],
		["unreadable settings", { baseRefName: "main", merge: null }],
		["no detail", null],
	])("rejects %s", (_name, current) => {
		expect(snapshotOutdated(snapshot, current)).toBe(true);
	});
});
