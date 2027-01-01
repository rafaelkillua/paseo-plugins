import { describe, expect, it } from "vitest";
import {
	imageUrls,
	replaceImageUrls,
	toDisplayMarkdown,
} from "./display-markdown";

const DEPLOY_COMMENT = `[bot-data]: #eyJ9

<table>
  <thead>
    <tr>
      <th align="left">Worker</th>
      <th align="left">Status</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><a href="https://example.com/w">site</a></td>
      <td align="center"><img src="https://example.com/ok.png" height="16" width="16" alt=""> <a href="https://example.com/d">Deployed</a></td>
    </tr>
  </tbody>
</table>

<sub>Updated: <relative-time datetime="2027-01-01T00:00:00Z">Jan 1</relative-time> | <a href="https://example.com/dash">Dashboard</a></sub>
`;

describe("toDisplayMarkdown", () => {
	it("turns an HTML table comment into Markdown", () => {
		expect(toDisplayMarkdown(DEPLOY_COMMENT).trim()).toBe(
			[
				"[bot-data]: #eyJ9",
				"",
				"| Worker | Status |",
				"| --- | --- |",
				"| [site](https://example.com/w) | [Deployed](https://example.com/d) |",
				"",
				"Updated: Jan 1 | [Dashboard](https://example.com/dash)",
			].join("\n")
		);
	});

	it("shows the content of details under its summary", () => {
		expect(
			toDisplayMarkdown(
				"<details><summary>Full page</summary>\n\n![a](x.png)\n</details>"
			).trim()
		).toBe("**Full page**\n\n![a](x.png)");
	});

	it("turns a sized-less img into a Markdown image", () => {
		expect(toDisplayMarkdown('<img width="600" alt="Hero" src="h.png">')).toBe(
			"![Hero](h.png)"
		);
	});

	it("leaves code and unknown tags alone", () => {
		const body = "`<br>` and Array<string>\n\n```html\n<table></table>\n```\n";
		expect(toDisplayMarkdown(body)).toBe(body);
	});
});

describe("image URLs", () => {
	const body = "![a](https://example.com/a.png) ![b](b.png)";

	it("lists and replaces them", () => {
		expect(imageUrls(body)).toEqual(["https://example.com/a.png", "b.png"]);
		expect(replaceImageUrls(body, new Map([["b.png", "data:x"]]))).toBe(
			"![a](https://example.com/a.png) ![b](data:x)"
		);
	});
});
