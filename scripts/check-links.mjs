#!/usr/bin/env node
// Docs link check: every relative link in the Markdown of docs/, the root and the plugin
// folders must point to a file or folder that exists. Offline: external links (http, https, mailto) and "#anchor" links are not checked.
// Fenced code blocks and inline code hold examples, not links, so they are skipped.
// Options:
//   --root <dir>   Check the repository at <dir> instead of this one. For tests.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { listFiles } from "./lib/files.mjs";

const FENCED_BLOCK = /^(?<fence>```|~~~)[\s\S]*?^\k<fence>/gmu;
const INLINE_CODE = /`[^`\n]*`/gu;
// [text](target "title"), [text](<target with spaces>) and the definition [label]: target.
const INLINE_LINK =
	/!?\[[^\]\n]*\]\(\s*(?:<(?<angle>[^>\n]*)>|(?<plain>[^\s)]*))[^)\n]*\)/gu;
const DEFINITION =
	/^ {0,3}\[[^\]\n]+\]:\s*(?:<(?<angle>[^>\n]*)>|(?<plain>\S+))/gmu;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu;
const SUFFIX = /[?#].*$/u;

const args = process.argv.slice(2);
const root = args.includes("--root")
	? `${resolve(args[args.indexOf("--root") + 1])}${sep}`
	: fileURLToPath(new URL("..", import.meta.url));

/** The target without its query or anchor, or undefined when the link is not a relative file link. */
function relativeTarget(target) {
	if (target === undefined || target === "" || target.startsWith("#")) {
		return;
	}
	if (EXTERNAL.test(target)) {
		return;
	}
	const path = target.replace(SUFFIX, "");
	if (path === "") {
		return;
	}
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
}

/** Where a link target points: "/x" is relative to the repository root, others to the folder of the file. */
function resolveTarget(file, target) {
	return target.startsWith("/")
		? join(root, target)
		: resolve(dirname(file), target);
}

const isMarkdown = (path) => path.endsWith(".md");
const rootFiles = readdirSync(root)
	.map((name) => join(root, name))
	.filter((path) => isMarkdown(path) && !lstatSync(path).isSymbolicLink());
const files = [
	...["docs", "plugins"]
		.map((folder) => join(root, folder))
		.filter((folder) => existsSync(folder))
		.flatMap((folder) => listFiles(folder, isMarkdown)),
	...rootFiles,
];

const errors = [];
let checked = 0;
for (const file of files) {
	const text = readFileSync(file, "utf8")
		.replace(FENCED_BLOCK, "")
		.replace(INLINE_CODE, "");
	const targets = [...text.matchAll(INLINE_LINK), ...text.matchAll(DEFINITION)]
		.map((match) => match.groups.angle ?? match.groups.plain)
		.map((target) => [target, relativeTarget(target)])
		.filter(([, path]) => path !== undefined);
	for (const [target, path] of targets) {
		checked += 1;
		if (!existsSync(resolveTarget(file, path))) {
			errors.push(`${relative(root, file)}: broken link to ${target}`);
		}
	}
}

console.log(
	`Docs links: ${checked} relative links in ${files.length} files, ${errors.length} broken.`
);
if (errors.length > 0) {
	for (const error of errors) {
		console.error(`  ${error}`);
	}
	process.exit(1);
}
