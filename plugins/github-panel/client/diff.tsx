import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { DiffFile, PullRequest, RepositoryRef } from "../shared/github";
import { diffRpc, MAX_DIFF_LINES } from "../shared/github";
import type { DiffLine } from "./diff-parse";
import {
	diffStatusLabel,
	parsePatch,
	prFilesUrl,
	tintColor,
} from "./diff-parse";
import { githubDiffKey } from "./query-keys";
import type { PluginTheme, Scope } from "./ui";
import { Button, fontSize, hoverStyle, Note } from "./ui";

const MONO_FONT = Platform.select({
	ios: "Menlo",
	android: "monospace",
	default: "monospace",
});

function ExternalLink({
	theme,
	label,
	url,
}: {
	theme: PluginTheme;
	label: string;
	url: string;
}) {
	const size = fontSize(theme).sm;
	return (
		<Pressable
			accessibilityRole="link"
			onPress={() => void openExternalUrl(url)}
			style={hoverStyle(theme, {
				flexDirection: "row",
				alignItems: "center",
				gap: 4,
				paddingHorizontal: 6,
				paddingVertical: 2,
				borderRadius: 6,
			})}
		>
			<Text style={{ color: theme.colors.accent, fontSize: size }}>
				{label}
			</Text>
			<Icon color={theme.colors.accent} name="ExternalLink" size={size} />
		</Pressable>
	);
}

function lineBackground(
	kind: DiffLine["kind"],
	addBg: string | undefined,
	delBg: string | undefined
): string | undefined {
	if (kind === "add") {
		return addBg;
	}
	if (kind === "del") {
		return delBg;
	}
	return undefined;
}

function keyDiffLines(lines: DiffLine[]) {
	let hunk = 0;
	let meta = 0;
	return lines.map((line) => {
		if (line.kind === "hunk") {
			hunk += 1;
		} else if (line.kind === "meta") {
			meta += 1;
		}
		return {
			line,
			key: `${hunk}:${meta}:${line.kind}:${line.oldLine ?? ""}:${line.newLine ?? ""}`,
		};
	});
}

function DiffLineRow({
	theme,
	line,
	addBg,
	delBg,
}: {
	theme: PluginTheme;
	line: DiffLine;
	addBg: string | undefined;
	delBg: string | undefined;
}) {
	const size = fontSize(theme);
	if (line.kind === "hunk") {
		return (
			<View
				style={{
					backgroundColor: theme.colors.surface1,
					paddingHorizontal: 8,
					paddingVertical: 2,
				}}
			>
				<Text
					style={{
						color: theme.colors.accent,
						fontFamily: MONO_FONT,
						fontSize: size.code,
						flexShrink: 0,
					}}
				>
					{line.text}
				</Text>
			</View>
		);
	}
	const backgroundColor = lineBackground(line.kind, addBg, delBg);
	const lineNumberStyle = {
		width: 40,
		flexShrink: 0,
		textAlign: "right" as const,
		paddingRight: 8,
		color: theme.colors.foregroundMuted,
		fontFamily: MONO_FONT,
		fontSize: size.code,
	};
	return (
		<View
			style={{
				flexDirection: "row",
				alignItems: "flex-start",
				backgroundColor,
				paddingVertical: 1,
			}}
		>
			<Text selectable={false} style={lineNumberStyle}>
				{line.oldLine ?? ""}
			</Text>
			<Text selectable={false} style={lineNumberStyle}>
				{line.newLine ?? ""}
			</Text>
			<Text
				style={{
					color:
						line.kind === "meta"
							? theme.colors.foregroundMuted
							: theme.colors.foreground,
					fontFamily: MONO_FONT,
					fontSize: size.code,
					paddingHorizontal: 8,
					flexShrink: 0,
				}}
			>
				{line.text}
			</Text>
		</View>
	);
}

function DiffNotice({
	theme,
	message,
	linkLabel,
	url,
}: {
	theme: PluginTheme;
	message: string;
	linkLabel: string;
	url: string;
}) {
	const size = fontSize(theme);
	return (
		<View
			style={{
				flexDirection: "row",
				flexWrap: "wrap",
				alignItems: "center",
				gap: 8,
				paddingHorizontal: 12,
				paddingVertical: 10,
				borderTopWidth: 1,
				borderTopColor: theme.colors.surface2,
			}}
		>
			<Text style={{ color: theme.colors.foregroundMuted, fontSize: size.sm }}>
				{message}
			</Text>
			{url ? <ExternalLink label={linkLabel} theme={theme} url={url} /> : null}
		</View>
	);
}

function DiffFileBody({
	theme,
	file,
	filesUrl,
}: {
	theme: PluginTheme;
	file: DiffFile;
	filesUrl: string;
}) {
	const size = fontSize(theme);
	const fileUrl = file.url || filesUrl;
	const addBg = tintColor(theme.colors.statusSuccess, 0.14);
	const delBg = tintColor(theme.colors.statusDanger, 0.14);
	const rows = file.patch ? keyDiffLines(parsePatch(file.patch)) : null;

	return (
		<View>
			{file.status === "renamed" && file.previousFilename ? (
				<Text
					style={{
						color: theme.colors.foregroundMuted,
						fontSize: size.sm,
						paddingHorizontal: 12,
						paddingVertical: 8,
						borderTopWidth: 1,
						borderTopColor: theme.colors.surface2,
					}}
				>
					Renamed from {file.previousFilename}
				</Text>
			) : null}
			{rows ? (
				<ScrollView
					contentContainerStyle={{ minWidth: "100%" }}
					horizontal
					style={{
						borderTopWidth: 1,
						borderTopColor: theme.colors.surface2,
					}}
				>
					<View style={{ minWidth: "100%", paddingVertical: 4 }}>
						{rows.map(({ line, key }) => (
							<DiffLineRow
								addBg={addBg}
								delBg={delBg}
								key={key}
								line={line}
								theme={theme}
							/>
						))}
					</View>
				</ScrollView>
			) : (
				<DiffNotice
					linkLabel="Open on GitHub"
					message="No diff available (binary or too large)."
					theme={theme}
					url={fileUrl}
				/>
			)}
			{file.patchCut ? (
				<DiffNotice
					linkLabel="See the full file on GitHub"
					message={`Showing the first ${MAX_DIFF_LINES} lines.`}
					theme={theme}
					url={fileUrl}
				/>
			) : null}
		</View>
	);
}

function DiffFileCard({
	theme,
	file,
	filesUrl,
	expanded,
	onToggle,
}: {
	theme: PluginTheme;
	file: DiffFile;
	filesUrl: string;
	expanded: boolean;
	onToggle: () => void;
}) {
	const size = fontSize(theme);
	const statusTag = diffStatusLabel(file.status);
	return (
		<View
			style={{
				borderWidth: 1,
				borderColor: theme.colors.surface2,
				borderRadius: 8,
				overflow: "hidden",
			}}
		>
			<Pressable
				accessibilityRole="button"
				accessibilityState={{ expanded }}
				onPress={onToggle}
				style={hoverStyle(
					theme,
					{
						flexDirection: "row",
						alignItems: "center",
						gap: 8,
						paddingHorizontal: 12,
						paddingVertical: 8,
					},
					theme.colors.surface1
				)}
			>
				<Icon
					color={theme.colors.foregroundMuted}
					name={expanded ? "ChevronDown" : "ChevronRight"}
					size={size.sm + 2}
				/>
				<Text
					ellipsizeMode="head"
					numberOfLines={1}
					style={{
						flex: 1,
						minWidth: 0,
						color: theme.colors.foreground,
						fontFamily: MONO_FONT,
						fontSize: size.sm,
					}}
				>
					{file.filename}
				</Text>
				{statusTag ? (
					<Text
						style={{
							color: theme.colors.foregroundMuted,
							fontSize: size.sm - 1,
							paddingHorizontal: 7,
							borderRadius: 999,
							borderWidth: 1,
							borderColor: theme.colors.surface2,
						}}
					>
						{statusTag}
					</Text>
				) : null}
				<Text style={{ color: theme.colors.statusSuccess, fontSize: size.sm }}>
					+{file.additions}
				</Text>
				<Text style={{ color: theme.colors.statusDanger, fontSize: size.sm }}>
					-{file.deletions}
				</Text>
			</Pressable>
			{expanded ? (
				<DiffFileBody file={file} filesUrl={filesUrl} theme={theme} />
			) : null}
		</View>
	);
}

export function DiffDialog({
	theme,
	scope,
	pr,
	repository,
	onBack,
}: {
	theme: PluginTheme;
	scope: Scope;
	pr: PullRequest;
	repository: RepositoryRef;
	onBack: () => void;
}) {
	const fetchDiff = useRpc(diffRpc);
	const query = useQuery({
		queryKey: githubDiffKey({
			scope,
			repository,
			number: pr.number,
			headSha: pr.headSha,
		}),
		queryFn: () =>
			fetchDiff({ workspaceId: scope.workspaceId, number: pr.number }),
		staleTime: 0,
	});
	const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
	const toggleFile = (filename: string) => {
		setExpanded((current) => {
			const next = new Set(current);
			if (next.has(filename)) {
				next.delete(filename);
			} else {
				next.add(filename);
			}
			return next;
		});
	};

	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const { data } = query;
	const filesUrl = prFilesUrl(data?.url || pr.url);

	return (
		<>
			<View
				style={{
					flexDirection: "row",
					flexWrap: "wrap",
					alignItems: "center",
					gap: 8,
				}}
			>
				<Button label="← Back" onPress={onBack} theme={theme} />
				<Text
					style={{
						color: theme.colors.foreground,
						fontSize: size.lg,
						fontWeight: "600",
						flexShrink: 1,
					}}
				>
					#{pr.number} Changes
				</Text>
			</View>
			{data ? (
				<View
					style={{
						flexDirection: "row",
						flexWrap: "wrap",
						alignItems: "center",
						gap: 8,
					}}
				>
					<Text style={muted}>
						{data.totalFiles} {data.totalFiles === 1 ? "file" : "files"}
					</Text>
					<Text
						style={{ color: theme.colors.statusSuccess, fontSize: size.sm }}
					>
						+{data.additions}
					</Text>
					<Text style={{ color: theme.colors.statusDanger, fontSize: size.sm }}>
						-{data.deletions}
					</Text>
					{filesUrl ? (
						<View style={{ marginLeft: "auto" }}>
							<Button
								icon="ExternalLink"
								label="Open on GitHub"
								onPress={() => void openExternalUrl(filesUrl)}
								theme={theme}
							/>
						</View>
					) : null}
				</View>
			) : null}
			{query.error ? (
				<Note danger theme={theme}>
					{query.error.message}
				</Note>
			) : null}
			{data || query.error ? null : <Note theme={theme}>Loading diff...</Note>}
			{data?.files.length === 0 ? (
				<Note theme={theme}>No changed files.</Note>
			) : null}
			{data?.files.map((file) => (
				<DiffFileCard
					expanded={expanded.has(file.filename)}
					file={file}
					filesUrl={filesUrl}
					key={file.filename}
					onToggle={() => toggleFile(file.filename)}
					theme={theme}
				/>
			))}
			{data?.filesCut ? (
				<View
					style={{
						flexDirection: "row",
						flexWrap: "wrap",
						alignItems: "center",
						gap: 8,
						paddingHorizontal: 12,
						paddingVertical: 10,
						borderWidth: 1,
						borderColor: theme.colors.surface2,
						borderRadius: 8,
						backgroundColor: theme.colors.surface1,
					}}
				>
					<Text style={muted}>
						Showing the first {data.files.length} of {data.totalFiles} files.
					</Text>
					{filesUrl ? (
						<ExternalLink
							label="See all on GitHub"
							theme={theme}
							url={filesUrl}
						/>
					) : null}
				</View>
			) : null}
		</>
	);
}
