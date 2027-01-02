import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Platform, Pressable, Text, View } from "react-native";
import type { PullRequestCommit, RepositoryRef } from "../shared/github";
import { commitsRpc, MAX_PR_COMMITS } from "../shared/github";
import { commitsQueryOptions } from "./commits-state";
import type { CommitsSelection } from "./diff-state";
import type { PluginTheme, Scope } from "./ui";
import { Button, fontSize, formatRelative, hoverStyle, Note } from "./ui";

const MONO_FONT = Platform.select({
	ios: "Menlo",
	android: "monospace",
	default: "monospace",
});

function CommitRow({
	commit,
	prUrl,
	theme,
}: {
	commit: PullRequestCommit;
	prUrl: string;
	theme: PluginTheme;
}) {
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const relative = formatRelative(commit.date);
	return (
		<Pressable
			accessibilityRole="link"
			onPress={() => void openExternalUrl(commit.url || prUrl)}
			style={hoverStyle(theme, {
				borderWidth: 1,
				borderColor: theme.colors.surface2,
				borderRadius: 8,
				paddingHorizontal: 12,
				paddingVertical: 8,
				gap: 4,
			})}
		>
			<View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
				<Text
					style={{
						flex: 1,
						minWidth: 0,
						color: theme.colors.foreground,
						fontSize: size.base,
						fontWeight: "600",
					}}
				>
					{commit.title || "(no message)"}
				</Text>
				<Icon
					color={theme.colors.foregroundMuted}
					name="ExternalLink"
					size={size.sm}
				/>
			</View>
			<View
				style={{
					flexDirection: "row",
					flexWrap: "wrap",
					alignItems: "center",
					gap: 8,
				}}
			>
				<Text
					style={{
						color: theme.colors.accent,
						fontFamily: MONO_FONT,
						fontSize: size.sm,
					}}
				>
					{commit.sha.slice(0, 7)}
				</Text>
				{commit.author ? <Text style={muted}>{commit.author}</Text> : null}
				{relative ? <Text style={muted}>{relative}</Text> : null}
			</View>
		</Pressable>
	);
}

export function CommitsDialog({
	theme,
	scope,
	selection,
	repository,
}: {
	theme: PluginTheme;
	scope: Scope;
	selection: CommitsSelection;
	repository: RepositoryRef;
}) {
	const fetchCommits = useRpc(commitsRpc);
	const query = useQuery(
		commitsQueryOptions({ scope, repository, selection, fetchCommits })
	);
	const { item: pr } = selection;

	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const { data } = query;
	const baseUrl = data?.url || pr.url;
	const commitsUrl = baseUrl ? `${baseUrl}/commits` : "";

	return (
		<>
			<Text
				style={{
					color: theme.colors.foreground,
					fontSize: size.lg,
					fontWeight: "600",
					flexShrink: 1,
				}}
			>
				{pr.title}
			</Text>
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
						{data.commits.length}{" "}
						{data.commits.length === 1 ? "commit" : "commits"}
					</Text>
					{commitsUrl ? (
						<View style={{ marginLeft: "auto" }}>
							<Button
								icon="ExternalLink"
								label="Open on GitHub"
								onPress={() => void openExternalUrl(commitsUrl)}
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
			{data || query.error ? null : (
				<Note theme={theme}>Loading commits...</Note>
			)}
			{data?.commits.length === 0 ? (
				<Note theme={theme}>No commits.</Note>
			) : null}
			{data?.commits.map((commit) => (
				<CommitRow
					commit={commit}
					key={commit.sha}
					prUrl={commitsUrl}
					theme={theme}
				/>
			))}
			{data?.commitsCut ? (
				<View
					style={{
						paddingHorizontal: 12,
						paddingVertical: 10,
						borderWidth: 1,
						borderColor: theme.colors.surface2,
						borderRadius: 8,
						backgroundColor: theme.colors.surface1,
					}}
				>
					<Text style={muted}>Showing the first {MAX_PR_COMMITS} commits.</Text>
				</View>
			) : null}
		</>
	);
}
