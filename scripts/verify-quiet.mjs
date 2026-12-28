#!/usr/bin/env node
// Runs the same checks as `npm run verify`, but prints output only for failing steps.
// The steps are the `&&` parts of the "verify" script in package.json.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { scripts } = JSON.parse(
	readFileSync(new URL("../package.json", import.meta.url), "utf8")
);
const steps = scripts.verify.split(" && ");

let failed = 0;
for (const command of steps) {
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
	console.log(`FAIL ${command} (exit ${result.status})`);
	console.log(output.slice(-60).join("\n"));
}
console.log(
	failed === 0 ? "verify:quiet OK" : `verify:quiet: ${failed} step(s) failed`
);
process.exit(failed === 0 ? 0 : 1);
