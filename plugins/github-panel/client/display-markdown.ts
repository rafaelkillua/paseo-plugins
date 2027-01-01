/**
 * Paseo's Markdown does not parse HTML and prints the tags as text. GitHub
 * bodies use a small set of them, rewritten here for display only.
 */

const CODE =
	/^[ \t]*(?<fence>`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\k<fence>[`~]*[ \t]*$|(?![\s\S]))|(?<tick>`+)(?:[^`\n]|(?!\k<tick>)`)+\k<tick>/gmu;
/** Private use characters, which no body is expected to hold. */
const MASK = /\uE000(?<index>\d+)\uE001/gu;
const HTML_COMMENT = /<!--[\s\S]*?-->/gu;
const IMG = /<img\b(?<attributes>[^>]*)>/giu;
const ANCHOR = /<a\b(?<attributes>[^>]*)>(?<text>[\s\S]*?)<\/a>/giu;
const SUMMARY = /<summary\b[^>]*>(?<text>[\s\S]*?)<\/summary>/giu;
const TABLE = /<table\b[^>]*>(?<inner>[\s\S]*?)<\/table>/giu;
const ROW = /<tr\b[^>]*>(?<inner>[\s\S]*?)<\/tr>/giu;
const CELL = /<t[hd]\b[^>]*>(?<inner>[\s\S]*?)<\/t[hd]>/giu;
const BOLD = /<\/?(?:b|strong)>/giu;
const ITALIC = /<\/?(?:i|em)>/giu;
const CODE_TAG = /<\/?code>/giu;
const BREAK = /<br\s*\/?>/giu;
const WRAPPER =
	/(?:^[ \t]+)?<\/?(?:details|div|p|span|sub|sup|relative-time|picture|source)\b[^>]*>/gimu;
const MARKDOWN_IMAGE = /(?<prefix>!\[[^\]]*\]\(\s*)(?<url>[^)\s]+)/gu;
/** An `img` at most this tall or wide with no `alt` is a decoration. */
const ICON_SIZE = 32;

function attribute(attributes: string, name: string): string {
	const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "iu").exec(
		attributes
	);
	return match?.[1] ?? "";
}

function image(_: string, attributes: string): string {
	const alt = attribute(attributes, "alt");
	const size = Number(
		attribute(attributes, "height") || attribute(attributes, "width")
	);
	const src = attribute(attributes, "src");
	return !src || (!alt && size > 0 && size <= ICON_SIZE)
		? ""
		: `![${alt}](${src})`;
}

function link(_: string, attributes: string, text: string): string {
	const href = attribute(attributes, "href");
	return href ? `[${text.trim()}](${href})` : text;
}

function cell(html: string): string {
	return html
		.replace(WRAPPER, "")
		.trim()
		.replace(BREAK, "<br>")
		.replaceAll("\n", " ")
		.replaceAll("|", "\\|");
}

function table(_: string, inner: string): string {
	const rows = [...inner.matchAll(ROW)].map((row) =>
		[...(row[1] ?? "").matchAll(CELL)].map((match) => cell(match[1] ?? ""))
	);
	const width = Math.max(0, ...rows.map((row) => row.length));
	if (width === 0) {
		return "";
	}
	const line = (row: string[]) =>
		`| ${Array.from({ length: width }, (__, index) => row[index] ?? "").join(" | ")} |`;
	const [head = [], ...body] = rows;
	const divider = line(Array.from({ length: width }, () => "---"));
	return `\n${[line(head), divider, ...body.map(line)].join("\n")}\n`;
}

export function toDisplayMarkdown(body: string): string {
	const code: string[] = [];
	return (
		body
			.replace(CODE, (match) => `\uE000${code.push(match) - 1}\uE001`)
			.replace(HTML_COMMENT, "")
			.replace(IMG, image)
			.replace(ANCHOR, link)
			.replace(BOLD, "**")
			.replace(ITALIC, "*")
			.replace(CODE_TAG, "`")
			.replace(SUMMARY, (_, text: string) => `**${text.trim()}**`)
			.replace(TABLE, table)
			// `<br>` inside a table row is the one tag Paseo understands.
			.replace(/^(?!\|).*$/gmu, (text) => text.replace(BREAK, "\n"))
			.replace(WRAPPER, "")
			.replace(/\n{3,}/gu, "\n\n")
			.replace(MASK, (_, index: string) => code[Number(index)] ?? "")
	);
}

export function imageUrls(markdown: string): string[] {
	return [
		...new Set(
			[...markdown.matchAll(MARKDOWN_IMAGE)].map((match) => match[2] ?? "")
		),
	];
}

export function replaceImageUrls(
	markdown: string,
	replacements: Map<string, string>
): string {
	return markdown.replace(
		MARKDOWN_IMAGE,
		(match, prefix: string, url: string) => {
			const replacement = replacements.get(url);
			return replacement ? `${prefix}${replacement}` : match;
		}
	);
}
