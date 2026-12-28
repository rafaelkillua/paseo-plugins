import { readdirSync } from "node:fs";
import { join } from "node:path";

const SKIPPED_DIRECTORIES = new Set([
	".git",
	"build",
	"coverage",
	"dist",
	"node_modules",
]);

/** Returns every file under the directory whose path matches the predicate. Skips build output and dependencies. */
export function listFiles(directory, predicate) {
	const found = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRECTORIES.has(entry.name)) {
				found.push(...listFiles(path, predicate));
			}
		} else if (predicate(path)) {
			found.push(path);
		}
	}
	return found.sort();
}
