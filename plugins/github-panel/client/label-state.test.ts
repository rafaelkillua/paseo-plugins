import { expect, it as test } from "vitest";
import { labelChanges, toggleName } from "./label-state";

test("sends only names changed since editing began", () => {
	const original = ["keep", "remove"];
	const selected = toggleName(toggleName(original, "remove"), "triage, now");
	expect(labelChanges(original, selected)).toEqual({
		add: ["triage, now"],
		remove: ["remove"],
	});
});

test("can clear all labels and undo changes in any order", () => {
	const original = ["a", "b"];
	expect(labelChanges(original, [])).toEqual({ add: [], remove: original });
	expect(
		labelChanges(original, toggleName(toggleName(original, "a"), "a"))
	).toEqual({ add: [], remove: [] });
});
