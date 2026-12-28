// Points Git at the versioned hooks in .githooks. npm runs this file as the `prepare` script.
// Without a Git work tree (for example a downloaded archive) the script skips.
import { spawnSync } from "node:child_process";

const workTree = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
	encoding: "utf8",
});
if (workTree.status !== 0 || workTree.stdout.trim() !== "true") {
	console.log("Git hooks: not in a Git work tree, skipped.");
	process.exit(0);
}

const config = spawnSync("git", ["config", "core.hooksPath", ".githooks"], {
	stdio: "inherit",
});
if (config.status !== 0) {
	process.exit(config.status ?? 1);
}
console.log("Git hooks: core.hooksPath is .githooks.");
