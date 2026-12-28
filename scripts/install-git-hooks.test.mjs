import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("install-git-hooks.mjs", import.meta.url));
// Keeps the user and system Git configuration out of the fixtures.
const env = {
	...process.env,
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_NOSYSTEM: "1",
};

describe("install-git-hooks", () => {
	let work;
	beforeEach(() => {
		work = mkdtempSync(join(tmpdir(), "hooks-"));
		execFileSync("git", ["init", "-q"], { cwd: work, env });
	});
	afterEach(() => {
		rmSync(work, { force: true, recursive: true });
	});

	/** Installs from a copy of the script in `<folder>/scripts` and returns the resulting hooksPath. */
	function install(folder) {
		mkdirSync(join(folder, "scripts"), { recursive: true });
		copyFileSync(script, join(folder, "scripts", "install.mjs"));
		execFileSync(process.execPath, [join(folder, "scripts", "install.mjs")], {
			env,
		});
		return execFileSync(
			"git",
			["config", "--default", "", "--get", "core.hooksPath"],
			{ cwd: work, encoding: "utf8", env }
		).trim();
	}

	it("sets the hooks path at the root of the work tree", () => {
		assert.equal(install(work), ".githooks");
	});

	it("keeps an existing hooks path", () => {
		execFileSync("git", ["config", "core.hooksPath", "mine"], {
			cwd: work,
			env,
		});
		assert.equal(install(work), "mine");
	});

	it("does nothing inside another repository", () => {
		assert.equal(install(join(work, "nested")), "");
	});
});
