// Points Git at the versioned hooks in .githooks. npm runs this file as the `prepare` script.
// It skips when this repository is not the root of its Git work tree (a downloaded archive, or a copy
// inside another repository) and when core.hooksPath is already set.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
const git = (...args) =>
	spawnSync("git", args, { cwd: root, encoding: "utf8" });

const topLevel = git("rev-parse", "--show-toplevel");
if (topLevel.status !== 0 || realpathSync(topLevel.stdout.trim()) !== root) {
	console.log("Git hooks: not the root of a Git work tree, skipped.");
	process.exit(0);
}

const current = git("config", "--get", "core.hooksPath").stdout.trim();
if (current !== "") {
	console.log(`Git hooks: core.hooksPath is already ${current}, not changed.`);
	process.exit(0);
}

const config = git("config", "core.hooksPath", ".githooks");
if (config.status !== 0) {
	console.error(config.stderr);
	process.exit(config.status ?? 1);
}
console.log("Git hooks: core.hooksPath is .githooks.");
