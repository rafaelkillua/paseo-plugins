import { describe, expect, it } from "vitest";
import {
	diffStatusLabel,
	parsePatch,
	prFilesUrl,
	tintColor,
} from "./diff-parse";

describe("parsePatch", () => {
	it("parses hunk headers, context, additions, deletions and no-newline markers", () => {
		const patch = [
			"@@ -41,4 +41,5 @@ function List({ items }) {",
			" \tconst size = fontSize(theme);",
			"-\treturn items.map(render);",
			"+\tconst [filter, setFilter] = useState('');",
			"+\treturn visible.map(render);",
			" }",
			"\\ No newline at end of file",
		].join("\n");

		expect(parsePatch(patch)).toEqual([
			{
				kind: "hunk",
				oldLine: null,
				newLine: null,
				text: "@@ -41,4 +41,5 @@ function List({ items }) {",
			},
			{
				kind: "context",
				oldLine: 41,
				newLine: 41,
				text: " \tconst size = fontSize(theme);",
			},
			{
				kind: "del",
				oldLine: 42,
				newLine: null,
				text: "-\treturn items.map(render);",
			},
			{
				kind: "add",
				oldLine: null,
				newLine: 42,
				text: "+\tconst [filter, setFilter] = useState('');",
			},
			{
				kind: "add",
				oldLine: null,
				newLine: 43,
				text: "+\treturn visible.map(render);",
			},
			{
				kind: "context",
				oldLine: 43,
				newLine: 44,
				text: " }",
			},
			{
				kind: "meta",
				oldLine: null,
				newLine: null,
				text: "\\ No newline at end of file",
			},
		]);
	});

	it("returns an empty array for an empty patch", () => {
		expect(parsePatch("")).toEqual([]);
	});
});

describe("diffStatusLabel", () => {
	it("labels added, removed and renamed files and omits modified", () => {
		expect(diffStatusLabel("added")).toBe("added");
		expect(diffStatusLabel("removed")).toBe("removed");
		expect(diffStatusLabel("renamed")).toBe("renamed");
		expect(diffStatusLabel("modified")).toBeNull();
	});
});

describe("prFilesUrl", () => {
	it("builds the pull request files URL", () => {
		expect(prFilesUrl("https://github.com/o/r/pull/12")).toBe(
			"https://github.com/o/r/pull/12/files"
		);
		expect(prFilesUrl("https://github.com/o/r/pull/12/")).toBe(
			"https://github.com/o/r/pull/12/files"
		);
		expect(prFilesUrl("")).toBe("");
	});
});

describe("tintColor", () => {
	it("applies alpha to hex and rgb colors", () => {
		expect(tintColor("#4cc38a", 0.14)).toBe("rgba(76, 195, 138, 0.14)");
		expect(tintColor("#0f0", 0.2)).toBe("rgba(0, 255, 0, 0.2)");
		expect(tintColor("rgb(255, 107, 107)", 0.15)).toBe(
			"rgba(255, 107, 107, 0.15)"
		);
		expect(tintColor("oklch(0.7 0.1 150)", 0.15)).toBeUndefined();
	});
});
