#!/usr/bin/env node
// Runs the same checks as `npm run verify`, but prints output only for failing steps.
// Keep the step list in sync with the "verify" script in package.json.
import { spawnSync } from "node:child_process";

const steps = [
	["biome", "npm run check"],
	["typecheck", "npm run typecheck"],
	["test", "npm test"],
	["check-links", "npm run check-links"],
];

let failed = 0;
for (const [name, command] of steps) {
	const result = spawnSync(command, {
		shell: true,
		encoding: "utf8",
		maxBuffer: 268_435_456,
	});
	if (result.status === 0) {
		continue;
	}
	failed += 1;
	const output = `${result.stdout}${result.stderr}`.trimEnd().split("\n");
	console.log(`FAIL ${name} (exit ${result.status})`);
	console.log(output.slice(-60).join("\n"));
}
console.log(
	failed === 0 ? "verify:quiet OK" : `verify:quiet: ${failed} step(s) failed`
);
process.exit(failed === 0 ? 0 : 1);
