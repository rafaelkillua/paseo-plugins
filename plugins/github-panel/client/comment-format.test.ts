import { describe, expect, it } from "vitest";
import { formatMinimizedReason } from "./comment-format";

describe("formatMinimizedReason", () => {
	it("returns an empty string for missing or blank reasons", () => {
		expect(formatMinimizedReason(null)).toBe("");
		expect(formatMinimizedReason("")).toBe("");
		expect(formatMinimizedReason("   ")).toBe("");
	});

	it("capitalizes a single-word reason", () => {
		expect(formatMinimizedReason("outdated")).toBe("Outdated");
	});

	it("turns underscores into a readable phrase", () => {
		expect(formatMinimizedReason("OFF_TOPIC")).toBe("Off topic");
		expect(formatMinimizedReason("DUPLICATE_COMMENT")).toBe(
			"Duplicate comment"
		);
	});
});
