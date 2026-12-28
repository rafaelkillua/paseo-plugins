import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("check-links.mjs", import.meta.url));

/** Writes the files of a fixture repository. Keys are paths relative to the root. */
function writeRepository(root, files) {
	for (const [path, text] of Object.entries(files)) {
		const file = join(root, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, text);
	}
}

function checkLinks(root) {
	const result = spawnSync(process.execPath, [script, "--root", root], {
		encoding: "utf8",
	});
	return { output: `${result.stdout}${result.stderr}`, status: result.status };
}

describe("check-links", () => {
	let root;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "check-links-"));
	});
	afterEach(() => {
		rmSync(root, { force: true, recursive: true });
	});

	it("passes when each relative link points to an existing file or folder", () => {
		writeRepository(root, {
			"GLOSSARY.md": "See [the spec](docs/specs/a.md#top).\n",
			"docs/README.md":
				"[A](specs/a.md), [glossary](../GLOSSARY.md), [folder](specs/), [ref][r]\n\n[r]: specs/a.md\n",
			"docs/specs/a.md": "# A\n\n[back](../README.md#intro)\n",
		});
		const { output, status } = checkLinks(root);
		assert.equal(status, 0, output);
		assert.match(output, /0 broken/u);
	});

	it("fails and names a broken link in docs/", () => {
		writeRepository(root, {
			"docs/README.md": "[A](specs/missing.md)\n",
		});
		const { output, status } = checkLinks(root);
		assert.equal(status, 1);
		assert.match(
			output,
			/docs[\\/]README\.md: broken link to specs\/missing\.md/u
		);
	});

	it("fails and names a broken link in GLOSSARY.md", () => {
		writeRepository(root, {
			"GLOSSARY.md": "[A](docs/missing.md#top)\n",
			"docs/README.md": "# Docs\n",
		});
		const { output, status } = checkLinks(root);
		assert.equal(status, 1);
		assert.match(output, /GLOSSARY\.md: broken link to docs\/missing\.md#top/u);
	});

	it("fails for a broken reference-style definition", () => {
		writeRepository(root, {
			"docs/README.md": "[A][a]\n\n[a]: missing.md\n",
		});
		const { output, status } = checkLinks(root);
		assert.equal(status, 1);
		assert.match(output, /broken link to missing\.md/u);
	});

	it("ignores external links, anchors, code blocks and inline code", () => {
		writeRepository(root, {
			"docs/README.md": [
				"[web](https://example.com/x), [mail](mailto:a@b.c), [here](#intro)",
				"`[code](nowhere.md)`",
				"```md",
				"[fenced](nowhere.md)",
				"```",
				"",
			].join("\n"),
		});
		const { output, status } = checkLinks(root);
		assert.equal(status, 0, output);
		assert.match(output, /0 relative links/u);
	});
});
