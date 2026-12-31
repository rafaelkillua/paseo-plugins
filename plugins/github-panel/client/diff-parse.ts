import type { DiffFileStatus } from "../shared/github";

export type DiffLineKind = "hunk" | "add" | "del" | "context" | "meta";

export interface DiffLine {
	kind: DiffLineKind;
	newLine: number | null;
	oldLine: number | null;
	text: string;
}

const HUNK_HEADER = /^@@ -(?<old>\d+)(?:,\d+)? \+(?<next>\d+)(?:,\d+)? @@/u;
const HEX_6 = /^#(?<r>[0-9a-f]{2})(?<g>[0-9a-f]{2})(?<b>[0-9a-f]{2})$/iu;
const HEX_3 = /^#(?<r>[0-9a-f])(?<g>[0-9a-f])(?<b>[0-9a-f])$/iu;
const RGB_COLOR =
	/^rgba?\(\s*(?<r>\d{1,3})\s*,\s*(?<g>\d{1,3})\s*,\s*(?<b>\d{1,3})/iu;
const TRAILING_SLASHES = /\/+$/u;
const TAGGED_STATUSES = new Set<DiffFileStatus>([
	"added",
	"removed",
	"renamed",
]);

export function parsePatch(patch: string): DiffLine[] {
	if (!patch) {
		return [];
	}
	const normalized = patch.endsWith("\n") ? patch.slice(0, -1) : patch;
	let oldLine = 0;
	let newLine = 0;
	return normalized.split("\n").map((text) => {
		const match = HUNK_HEADER.exec(text);
		if (match?.groups) {
			oldLine = Number(match.groups.old);
			newLine = Number(match.groups.next);
			return { kind: "hunk", oldLine: null, newLine: null, text };
		}
		if (text.startsWith("+")) {
			const line = { kind: "add" as const, oldLine: null, newLine, text };
			newLine += 1;
			return line;
		}
		if (text.startsWith("-")) {
			const line = { kind: "del" as const, oldLine, newLine: null, text };
			oldLine += 1;
			return line;
		}
		if (text.startsWith("\\")) {
			return { kind: "meta", oldLine: null, newLine: null, text };
		}
		const line = { kind: "context" as const, oldLine, newLine, text };
		oldLine += 1;
		newLine += 1;
		return line;
	});
}

export function diffStatusLabel(status: DiffFileStatus): string | null {
	return TAGGED_STATUSES.has(status) ? status : null;
}

export function prFilesUrl(prUrl: string): string {
	return prUrl ? `${prUrl.replace(TRAILING_SLASHES, "")}/files` : "";
}

export function tintColor(color: string, alpha: number): string | undefined {
	const hex6 = HEX_6.exec(color)?.groups;
	if (hex6) {
		return `rgba(${Number.parseInt(hex6.r, 16)}, ${Number.parseInt(hex6.g, 16)}, ${Number.parseInt(hex6.b, 16)}, ${alpha})`;
	}
	const hex3 = HEX_3.exec(color)?.groups;
	if (hex3) {
		return `rgba(${Number.parseInt(hex3.r + hex3.r, 16)}, ${Number.parseInt(hex3.g + hex3.g, 16)}, ${Number.parseInt(hex3.b + hex3.b, 16)}, ${alpha})`;
	}
	const rgb = RGB_COLOR.exec(color)?.groups;
	if (rgb) {
		return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
	}
	return undefined;
}
