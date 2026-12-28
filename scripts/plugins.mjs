#!/usr/bin/env node
// Runs one npm command in every plugin folder. Each plugin owns its package.json and lockfile.
//   node scripts/plugins.mjs ci             -> npm ci
//   node scripts/plugins.mjs run typecheck  -> npm run typecheck
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../plugins", import.meta.url));
const args = process.argv.slice(2);

const plugins = readdirSync(root, { withFileTypes: true })
	.filter((entry) => entry.isDirectory())
	.map((entry) => join(root, entry.name))
	.filter((path) => existsSync(join(path, "package.json")));

for (const cwd of plugins) {
	const result = spawnSync("npm", args, {
		cwd,
		stdio: "inherit",
		shell: process.platform === "win32",
	});
	if (result.status !== 0) {
		process.exit(result.status ?? 1);
	}
}
