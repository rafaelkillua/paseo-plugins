import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { openExternalUrl, useRpc, useWorkspace } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Issue, PullRequest, RepositoryRef } from "../shared/github";
import { LIST_LIMIT, listRpc, repositoryKey } from "../shared/github";
import type { CiReport, CiReports } from "./ci-state";
import { addCiReport, applyCiReports } from "./ci-state";
import { SelectionModal } from "./dialogs";
import type { Selection } from "./diff-state";
import { githubListKey } from "./query-keys";
import type { PluginTheme, Scope } from "./ui";
import {
	Button,
	CI_LABELS,
	ciColor,
	Dot,
	fontSize,
	formatRelative,
	hoverStyle,
	LabelChip,
	Note,
} from "./ui";

/** Below this panel width the two lists stack (Explorer, phones). */
const TWO_COLUMNS_MIN_WIDTH = 640;
const PAGE_SIZE = 10;

function PrRow({
	theme,
	pr,
	onSelect,
}: {
	theme: PluginTheme;
	pr: PullRequest;
	onSelect: (view: "detail" | "ci") => void;
}) {
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	return (
		<View style={{ borderTopWidth: 1, borderTopColor: theme.colors.surface2 }}>
			<Pressable
				accessibilityRole="button"
				onPress={() => onSelect("detail")}
				style={hoverStyle(theme, { padding: 10, gap: 4 })}
			>
				<Text
					style={{
						color: theme.colors.foreground,
						fontSize: size.base,
						paddingRight: pr.hasRuns ? 68 : 0,
					}}
				>
					<Text style={muted}>#{pr.number} </Text>
					{pr.title}
					{pr.isDraft ? <Text style={muted}> Draft</Text> : null}
				</Text>
				<View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
					<Text style={muted}>{pr.branch}</Text>
					{pr.author ? <Text style={muted}>@{pr.author}</Text> : null}
					<Text style={[muted, { marginLeft: "auto" }]}>
						{formatRelative(pr.updatedAt)}
					</Text>
				</View>
			</Pressable>
			{pr.hasRuns ? (
				<Pressable
					accessibilityLabel={`${CI_LABELS[pr.ciState]} on PR ${pr.number}, view details`}
					accessibilityRole="button"
					onPress={() => onSelect("ci")}
					style={hoverStyle(theme, {
						position: "absolute",
						top: 8,
						right: 10,
						flexDirection: "row",
						alignItems: "center",
						gap: 6,
						paddingHorizontal: 8,
						paddingVertical: 2,
						borderRadius: 6,
						borderWidth: 1,
						borderColor: theme.colors.surface2,
					})}
				>
					<Dot color={ciColor(theme, pr.ciState)} />
					<Text style={{ color: theme.colors.foreground, fontSize: size.sm }}>
						CI
					</Text>
				</Pressable>
			) : null}
		</View>
	);
}

function IssueRow({
	theme,
	issue,
	onPress,
}: {
	theme: PluginTheme;
	issue: Issue;
	onPress: () => void;
}) {
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	return (
		<Pressable
			accessibilityRole="button"
			onPress={onPress}
			style={hoverStyle(theme, {
				padding: 10,
				gap: 4,
				borderTopWidth: 1,
				borderTopColor: theme.colors.surface2,
			})}
		>
			<Text style={{ color: theme.colors.foreground, fontSize: size.base }}>
				<Text style={muted}>#{issue.number} </Text>
				{issue.title}
			</Text>
			<View
				style={{
					flexDirection: "row",
					flexWrap: "wrap",
					alignItems: "center",
					gap: 6,
				}}
			>
				{issue.labels.map((label) => (
					<LabelChip key={label.name} label={label} theme={theme} />
				))}
				{issue.author ? <Text style={muted}>@{issue.author}</Text> : null}
				<Text style={[muted, { marginLeft: "auto" }]}>
					{formatRelative(issue.updatedAt)}
				</Text>
			</View>
		</Pressable>
	);
}

function Pages<T>({
	theme,
	items,
	render,
}: {
	theme: PluginTheme;
	items: T[];
	render: (item: T) => ReactNode;
}) {
	const [wanted, setPage] = useState(0);
	const total = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
	// A refresh can shrink the list below the current page.
	const page = Math.min(wanted, total - 1);
	return (
		<>
			{items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(render)}
			{total > 1 ? (
				<View
					style={{
						flexDirection: "row",
						alignItems: "center",
						justifyContent: "space-between",
						padding: 10,
						borderTopWidth: 1,
						borderTopColor: theme.colors.surface2,
					}}
				>
					<Button
						disabled={page === 0}
						label="‹ Previous"
						onPress={() => setPage(page - 1)}
						theme={theme}
					/>
					<Text
						style={{
							color: theme.colors.foregroundMuted,
							fontSize: fontSize(theme).sm,
						}}
					>
						{page + 1} of {total}
					</Text>
					<Button
						disabled={page === total - 1}
						label="Next ›"
						onPress={() => setPage(page + 1)}
						theme={theme}
					/>
				</View>
			) : null}
		</>
	);
}

function SectionBody({
	theme,
	count,
	error,
	emptyText,
	children,
}: {
	theme: PluginTheme;
	count: number;
	error: string | null;
	emptyText: string;
	children: ReactNode;
}) {
	if (error) {
		return (
			<Note danger theme={theme}>
				{error}
			</Note>
		);
	}
	return count === 0 ? <Note theme={theme}>{emptyText}</Note> : children;
}

function Section({
	theme,
	title,
	count,
	total,
	url,
	error,
	warning,
	emptyText,
	children,
}: {
	theme: PluginTheme;
	title: string;
	count: number;
	/** `null` when the totals could not be read. */
	total: number | null;
	url: string;
	error: string | null;
	/** A partial failure, shown above the items. */
	warning?: string | null;
	emptyText: string;
	children: ReactNode;
}) {
	const size = fontSize(theme);
	const capped = count >= LIST_LIMIT ? `${LIST_LIMIT}+` : String(count);
	const loaded =
		total !== null && total > count ? `${total} · latest ${count}` : capped;
	// A failed list has no count to show.
	const countLabel = error ? "" : loaded;
	return (
		<View
			style={{
				borderWidth: 1,
				borderColor: theme.colors.surface2,
				borderRadius: 10,
				overflow: "hidden",
				backgroundColor: theme.colors.surface1,
			}}
		>
			<View
				style={{
					flexDirection: "row",
					alignItems: "center",
					gap: 8,
					padding: 10,
				}}
			>
				<Text
					style={{
						color: theme.colors.foreground,
						fontSize: size.base,
						fontWeight: "600",
					}}
				>
					{title}
				</Text>
				<Text
					style={{
						flex: 1,
						color: theme.colors.foregroundMuted,
						fontSize: size.sm,
					}}
				>
					{countLabel}
				</Text>
				{url ? (
					<Pressable
						accessibilityRole="link"
						onPress={() => void openExternalUrl(url)}
						style={hoverStyle(theme, {
							alignSelf: "flex-start",
							flexDirection: "row",
							alignItems: "center",
							gap: 4,
							paddingHorizontal: 6,
							paddingVertical: 2,
							borderRadius: 6,
						})}
					>
						<Text
							style={{ color: theme.colors.foregroundMuted, fontSize: size.sm }}
						>
							Open on GitHub
						</Text>
						<Icon
							color={theme.colors.foregroundMuted}
							name="ExternalLink"
							size={size.sm}
						/>
					</Pressable>
				) : null}
			</View>
			{warning ? (
				<Note danger theme={theme}>
					{warning}
				</Note>
			) : null}
			<SectionBody
				count={count}
				emptyText={emptyText}
				error={error}
				theme={theme}
			>
				{children}
			</SectionBody>
		</View>
	);
}

function RepoTitle({
	theme,
	repo,
}: {
	theme: PluginTheme;
	repo: { nameWithOwner: string; url: string } | null | undefined;
}) {
	const size = fontSize(theme);
	const text = {
		color: theme.colors.foreground,
		fontSize: size.lg,
		fontWeight: "600",
	} as const;
	if (!repo) {
		return <Text style={text}>GitHub</Text>;
	}
	return (
		<Pressable
			accessibilityRole="link"
			onPress={() => void openExternalUrl(repo.url)}
			style={hoverStyle(theme, {
				marginLeft: -6,
				alignSelf: "flex-start",
				flexDirection: "row",
				alignItems: "center",
				gap: 6,
				paddingHorizontal: 6,
				paddingVertical: 2,
				borderRadius: 6,
			})}
		>
			<Text style={[text, { flexShrink: 1 }]}>{repo.nameWithOwner}</Text>
			<Icon
				color={theme.colors.foreground}
				name="ExternalLink"
				size={size.lg}
			/>
		</Pressable>
	);
}

type ListData = RpcOutput<typeof listRpc>;
type ListedRepository = NonNullable<ListData["repo"]>;

function RepoContent({
	columns,
	data,
	layout,
	repo,
	scope,
	theme,
}: {
	columns: boolean;
	data: ListData;
	layout: PluginWorkspacePanelProps["layout"];
	repo: ListedRepository;
	scope: Scope;
	theme: PluginTheme;
}) {
	const [selection, setSelection] = useState<Selection | null>(null);
	const [reports, setReports] = useState<CiReports>({});
	const repository: RepositoryRef = {
		hostname: repo.hostname,
		nameWithOwner: repo.nameWithOwner,
	};
	const view = applyCiReports(data, reports);
	const reportCi = (report: CiReport) =>
		setReports((old) => addCiReport(old, report));

	return (
		<>
			<View
				style={{
					flexDirection: columns ? "row" : "column",
					alignItems: columns ? "flex-start" : "stretch",
					gap: 12,
				}}
			>
				<View style={columns ? { flex: 1 } : null}>
					<Section
						count={view.prs.length}
						emptyText="No open pull requests."
						error={view.prError}
						theme={theme}
						title="Pull requests"
						total={view.prTotal}
						url={`${repo.url}/pulls`}
						warning={
							view.runError ? `CI status unavailable: ${view.runError}` : null
						}
					>
						<Pages
							items={view.prs}
							render={(pr) => (
								<PrRow
									key={pr.number}
									onSelect={(viewKind) =>
										setSelection({
											kind: "pr",
											item: pr,
											view: viewKind,
										})
									}
									pr={pr}
									theme={theme}
								/>
							)}
							theme={theme}
						/>
					</Section>
				</View>
				<View style={columns ? { flex: 1 } : null}>
					<Section
						count={view.issues.length}
						emptyText="No open issues."
						error={view.issueError}
						theme={theme}
						title="Issues"
						total={view.issueTotal}
						url={`${repo.url}/issues`}
					>
						<Pages
							items={view.issues}
							render={(issue) => (
								<IssueRow
									issue={issue}
									key={issue.number}
									onPress={() => setSelection({ kind: "issue", item: issue })}
									theme={theme}
								/>
							)}
							theme={theme}
						/>
					</Section>
				</View>
			</View>
			<SelectionModal
				compact={layout.compact}
				onChange={setSelection}
				onCiReport={reportCi}
				repository={repository}
				scope={scope}
				selection={selection}
				theme={theme}
			/>
		</>
	);
}

function Lists({
	theme,
	layout,
	scope,
}: {
	theme: PluginTheme;
	layout: PluginWorkspacePanelProps["layout"];
	scope: Scope;
}) {
	const { workspaceId } = scope;
	const list = useRpc(listRpc);
	const force = useRef(false);
	const query = useQuery({
		queryKey: githubListKey(scope),
		queryFn: () => {
			const forced = force.current;
			force.current = false;
			return list({ workspaceId, force: forced });
		},
		staleTime: 30_000,
	});
	const [width, setWidth] = useState(0);
	const columns = width >= TWO_COLUMNS_MIN_WIDTH;
	const size = fontSize(theme);
	const { data } = query;
	const repo = data?.repo;

	return (
		<View
			onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
			style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
		>
			<ScrollView
				contentContainerStyle={{ padding: layout.compact ? 10 : 16, gap: 12 }}
				style={{ flex: 1 }}
			>
				<View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
					<View style={{ flex: 1 }}>
						<RepoTitle repo={data?.repo} theme={theme} />
						{data ? (
							<Text
								style={{
									color: theme.colors.foregroundMuted,
									fontSize: size.sm,
								}}
							>
								Updated at{" "}
								{new Date(data.updatedAt).toLocaleTimeString("en-US")}
							</Text>
						) : null}
					</View>
					<Button
						disabled={query.isFetching}
						label={query.isFetching ? "Refreshing..." : "Refresh"}
						onPress={() => {
							force.current = true;
							void query.refetch();
						}}
						theme={theme}
					/>
				</View>
				{query.error ? (
					<Note danger theme={theme}>
						{query.error.message}
					</Note>
				) : null}
				{data || query.error ? null : <Note theme={theme}>Loading...</Note>}
				{data && !data.repo ? (
					<Note danger theme={theme}>
						{data.repoError}
					</Note>
				) : null}
				{data && repo ? (
					<RepoContent
						columns={columns}
						data={data}
						key={repositoryKey(repo)}
						layout={layout}
						repo={repo}
						scope={scope}
						theme={theme}
					/>
				) : null}
			</ScrollView>
		</View>
	);
}

export function GitHubPanel({
	host,
	theme,
	layout,
	workspaceId,
}: PluginWorkspacePanelProps) {
	const directory = useWorkspace(
		workspaceId,
		(workspace) => workspace.directory
	);
	// Keyed by workspace and directory so an open dialog never carries over to another repository.
	return directory ? (
		<Lists
			key={`${host.id}:${workspaceId}:${directory}`}
			layout={layout}
			scope={{ hostId: host.id, workspaceId, directory }}
			theme={theme}
		/>
	) : null;
}
