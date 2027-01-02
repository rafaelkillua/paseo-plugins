import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEffect } from "react";
import {
	Pressable,
	Modal as RNModal,
	StyleSheet,
	Text,
	View,
} from "react-native";
import type { PullRequest, RepositoryRef } from "../shared/github";
import { ciRpc } from "../shared/github";
import { useAutoRefresh } from "./auto-refresh";
import type { CiReport } from "./ci-state";
import { useCommentActions } from "./comment-actions";
import type {
	CommentDeleteInput,
	CommentEditInput,
	CommentInput,
} from "./comments";
import { Comments } from "./comments";
import { CommitsDialog } from "./commits";
import { isCommitsView } from "./commits-state";
import { useDetailQuery } from "./detail-query";
import { DiffDialog } from "./diff";
import type { Selection } from "./diff-state";
import { isDiffView, showView, toggleFile } from "./diff-state";
import { GitHubMarkdown } from "./github-markdown";
import { LabelEditor } from "./label-editor";
import type { MergeAction } from "./merge";
import { ActionRow, MergeConfirmation, useMergeAction } from "./merge";
import type { CommentTarget } from "./query-keys";
import { githubCiKey, githubDetailKey } from "./query-keys";
import type { PluginTheme, Scope } from "./ui";
import {
	Button,
	ciColor,
	Dot,
	fontSize,
	formatDuration,
	hoverStyle,
	LabelChip,
	Note,
} from "./ui";

function Description({
	theme,
	body,
	error,
	target,
}: {
	theme: PluginTheme;
	target: CommentTarget;
	body: string | undefined;
	error: Error | null;
}) {
	if (error) {
		return (
			<Note danger theme={theme}>
				{error.message}
			</Note>
		);
	}
	if (body === undefined) {
		return <Note theme={theme}>Loading description...</Note>;
	}
	return body.trim() ? (
		<GitHubMarkdown body={body} target={target} />
	) : (
		<Note theme={theme}>No description.</Note>
	);
}

function DetailDialog({
	theme,
	scope,
	selection,
	onShowCi,
	onShowDiff,
	onShowCommits,
	comment,
	edit,
	deletion,
	repository,
	mergeAction,
}: {
	theme: PluginTheme;
	scope: Scope;
	selection: Selection;
	onShowCi: () => void;
	onShowDiff: () => void;
	onShowCommits: () => void;
	comment: CommentInput;
	edit: CommentEditInput;
	deletion: CommentDeleteInput;
	repository: RepositoryRef;
	mergeAction: MergeAction;
}) {
	const { number, url } = selection.item;
	const target: CommentTarget = {
		scope,
		kind: selection.kind,
		number,
		repository,
	};
	const query = useDetailQuery(target);
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const { data } = query;
	return (
		<>
			<Text
				style={{
					color: theme.colors.foreground,
					fontSize: size.xl,
					fontWeight: "600",
				}}
			>
				#{number} {data?.title ?? selection.item.title}
			</Text>
			<View
				style={{
					flexDirection: "row",
					flexWrap: "wrap",
					alignItems: "center",
					gap: 8,
				}}
			>
				{data?.author ? <Text style={muted}>@{data.author}</Text> : null}
				{data?.pr ? (
					<>
						<Text style={muted}>
							{data.pr.headRefName} → {data.pr.baseRefName}
						</Text>
						<Text
							style={{ color: theme.colors.statusSuccess, fontSize: size.sm }}
						>
							+{data.pr.additions}
						</Text>
						<Text
							style={{ color: theme.colors.statusDanger, fontSize: size.sm }}
						>
							-{data.pr.deletions}
						</Text>
						<Text style={muted}>
							{data.pr.changedFiles}{" "}
							{data.pr.changedFiles === 1 ? "file" : "files"}
						</Text>
					</>
				) : null}
				{data?.labels.map((label) => (
					<LabelChip key={label.name} label={label} theme={theme} />
				))}
				{data ? (
					<LabelEditor
						disabled={query.isFetching || query.isError}
						key={JSON.stringify(githubDetailKey(target))}
						labels={data.labels}
						target={target}
						theme={theme}
					/>
				) : null}
			</View>
			<ActionRow
				fetching={query.isFetching}
				loading={query.isPending}
				merge={data?.pr?.merge ?? null}
				onMerge={() => {
					const pr = data?.pr;
					if (pr?.merge) {
						mergeAction.open(target, {
							baseRefName: pr.baseRefName,
							headRefName: pr.headRefName,
							headSha: pr.merge.headSha,
							methods: pr.merge.methods,
						});
					}
				}}
				showMerge={selection.kind === "pr"}
				theme={theme}
			>
				<Button
					icon="ExternalLink"
					label="Open on GitHub"
					onPress={() => void openExternalUrl(url)}
					theme={theme}
				/>
				{selection.kind === "pr" ? (
					<>
						<Button
							icon="GitCommit"
							label="View commits"
							onPress={onShowCommits}
							theme={theme}
						/>
						<Button
							icon="FileDiff"
							label="View diff"
							onPress={onShowDiff}
							theme={theme}
						/>
						<Button
							icon="Activity"
							label="View CI"
							onPress={onShowCi}
							theme={theme}
						/>
					</>
				) : null}
			</ActionRow>
			<View style={{ height: 1, backgroundColor: theme.colors.surface2 }} />
			<Description
				body={data?.body}
				error={query.error}
				target={target}
				theme={theme}
			/>
			<View style={{ height: 1, backgroundColor: theme.colors.surface2 }} />
			<Comments
				comment={comment}
				edit={edit}
				remove={deletion}
				target={target}
				theme={theme}
			/>
		</>
	);
}

function statusText(value: string): string {
	return value.replaceAll("_", " ");
}

function CiDialog({
	theme,
	scope,
	pr,
	onReport,
	repository,
}: {
	theme: PluginTheme;
	scope: Scope;
	pr: PullRequest;
	onReport: (report: CiReport) => void;
	repository: RepositoryRef;
}) {
	const ci = useRpc(ciRpc);
	const query = useQuery({
		queryKey: githubCiKey({
			scope,
			repository,
			number: pr.number,
			headSha: pr.headSha,
		}),
		queryFn: () => ci({ workspaceId: scope.workspaceId, headSha: pr.headSha }),
		staleTime: 0,
	});
	const secondsLeft = useAutoRefresh(
		Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
		query.isFetching,
		query.refetch
	);
	const { data } = query;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `onReport` is a new function on each render; only new data must be reported.
	useEffect(() => {
		if (data) {
			onReport({
				number: pr.number,
				headSha: pr.headSha,
				ciState: data.ciState,
				hasRuns: data.runs.length > 0,
				runsReadAt: data.runsReadAt,
			});
		}
	}, [data]);
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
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
			<Text style={muted}>
				{pr.branch} · {pr.headSha.slice(0, 7)}
				{query.data
					? ` · updated at ${new Date(query.data.updatedAt).toLocaleTimeString("en-US")}`
					: ""}
			</Text>
			<View
				style={{
					flexDirection: "row",
					flexWrap: "wrap",
					alignItems: "center",
					gap: 8,
				}}
			>
				<Button
					icon="ExternalLink"
					label="GitHub Checks"
					onPress={() => void openExternalUrl(`${pr.url}/checks`)}
					theme={theme}
				/>
				<Button
					disabled={query.isFetching}
					label={query.isFetching ? "Refreshing..." : "Refresh"}
					onPress={() => void query.refetch()}
					theme={theme}
				/>
				{query.isFetching ? null : (
					<Text style={muted}>auto-refresh in {secondsLeft}s</Text>
				)}
			</View>
			{query.error ? (
				<Note danger theme={theme}>
					{query.error.message}
				</Note>
			) : null}
			{query.data || query.error ? null : (
				<Note theme={theme}>Loading CI workflows...</Note>
			)}
			{query.data?.runs.length === 0 ? (
				<Note theme={theme}>No workflows found for this pull request.</Note>
			) : null}
			{query.data?.runs.map((run) => (
				<View
					key={run.id}
					style={{
						borderWidth: 1,
						borderColor: theme.colors.surface2,
						borderRadius: 8,
						overflow: "hidden",
					}}
				>
					<Pressable
						accessibilityRole="link"
						onPress={() => void openExternalUrl(run.url)}
						style={hoverStyle(
							theme,
							{
								flexDirection: "row",
								alignItems: "center",
								gap: 8,
								padding: 10,
							},
							theme.colors.surface1
						)}
					>
						<Dot color={ciColor(theme, run.state)} />
						<Text
							style={{
								flex: 1,
								color: theme.colors.foreground,
								fontSize: size.base,
								fontWeight: "600",
							}}
						>
							{run.workflowName}
						</Text>
						<Text style={muted}>
							{statusText(run.conclusion || run.status)}
						</Text>
						<Icon
							color={theme.colors.foregroundMuted}
							name="ExternalLink"
							size={size.sm}
						/>
					</Pressable>
					{run.jobs.map((job) => (
						<Pressable
							accessibilityRole="link"
							key={job.url + job.name}
							onPress={() => void openExternalUrl(job.url)}
							style={hoverStyle(theme, {
								flexDirection: "row",
								alignItems: "center",
								gap: 8,
								padding: 10,
							})}
						>
							<Dot color={ciColor(theme, job.state)} />
							<View style={{ flex: 1 }}>
								<Text
									style={{ color: theme.colors.foreground, fontSize: size.sm }}
								>
									{job.name}
								</Text>
								{job.currentStep ? (
									<Text style={muted}>Running: {job.currentStep}</Text>
								) : null}
							</View>
							<Text style={muted}>
								{job.durationSec === null
									? ""
									: `${formatDuration(job.durationSec)} · `}
								{statusText(job.conclusion || job.status)}
							</Text>
							<Icon
								color={theme.colors.foregroundMuted}
								name="ExternalLink"
								size={size.sm}
							/>
						</Pressable>
					))}
					{run.jobsError ? (
						<View style={{ padding: 12 }}>
							<Note danger theme={theme}>
								Could not load jobs: {run.jobsError}
							</Note>
						</View>
					) : null}
					{run.jobs.length === 0 && !run.jobsError ? (
						<View style={{ padding: 12 }}>
							<Note theme={theme}>
								{run.state === "skipped"
									? "Workflow skipped."
									: "No job details."}
							</Note>
						</View>
					) : null}
				</View>
			))}
		</>
	);
}

function modalTitle(selection: Selection | null): string {
	if (!selection) {
		return "";
	}
	const { number } = selection.item;
	if (selection.kind !== "pr") {
		return `Issue #${number}`;
	}
	if (selection.view === "ci") {
		return `CI #${number}`;
	}
	if (selection.view === "diff") {
		return `Changes #${number}`;
	}
	if (selection.view === "commits") {
		return `Commits #${number}`;
	}
	return `Pull request #${number}`;
}

function DialogBody({
	theme,
	scope,
	selection,
	onChange,
	onCiReport,
	comment,
	edit,
	deletion,
	repository,
	mergeAction,
}: {
	theme: PluginTheme;
	scope: Scope;
	selection: Selection;
	onChange: (selection: Selection | null) => void;
	onCiReport: (report: CiReport) => void;
	comment: CommentInput;
	edit: CommentEditInput;
	deletion: CommentDeleteInput;
	repository: RepositoryRef;
	mergeAction: MergeAction;
}) {
	if (selection.kind === "pr" && selection.view === "ci") {
		return (
			<CiDialog
				onReport={onCiReport}
				pr={selection.item}
				repository={repository}
				scope={scope}
				theme={theme}
			/>
		);
	}
	if (isCommitsView(selection)) {
		return (
			<CommitsDialog
				key={`${selection.item.number}:${selection.item.headSha}`}
				repository={repository}
				scope={scope}
				selection={selection}
				theme={theme}
			/>
		);
	}
	if (isDiffView(selection)) {
		return (
			<DiffDialog
				key={`${selection.item.number}:${selection.item.headSha}`}
				onToggleFile={(filename) => onChange(toggleFile(selection, filename))}
				repository={repository}
				scope={scope}
				selection={selection}
				theme={theme}
			/>
		);
	}
	return (
		<DetailDialog
			comment={comment}
			deletion={deletion}
			edit={edit}
			mergeAction={mergeAction}
			onShowCi={() => {
				if (selection.kind === "pr") {
					onChange(showView(selection, "ci"));
				}
			}}
			onShowCommits={() => {
				if (selection.kind === "pr") {
					onChange(showView(selection, "commits"));
				}
			}}
			onShowDiff={() => {
				if (selection.kind === "pr") {
					onChange(showView(selection, "diff"));
				}
			}}
			repository={repository}
			scope={scope}
			selection={selection}
			theme={theme}
		/>
	);
}

/**
 * The host `Modal` has a fixed width, so wide layouts draw their own, larger dialog.
 * Compact layouts keep the host sheet.
 */
function Dialog({
	theme,
	compact,
	title,
	open,
	onClose,
	onBack,
	overlay,
	children,
}: {
	theme: PluginTheme;
	compact: boolean;
	title: string;
	open: boolean;
	onClose: () => void;
	/** Shown in the fixed header so long sub-views never hide the way back. */
	onBack?: () => void;
	/** Covers the dialog, inside its own modal layer. */
	overlay: ReactNode;
	children: ReactNode;
}) {
	if (compact) {
		return (
			<Modal
				onOpenChange={(next) => {
					if (!next) {
						onClose();
					}
				}}
				open={open}
				title={title}
			>
				<Modal.Content
					contentContainerStyle={{ padding: 0, gap: 0 }}
					scrollable={false}
				>
					{onBack ? (
						<View
							style={{
								paddingHorizontal: 24,
								paddingTop: 12,
								paddingBottom: 12,
								borderBottomWidth: 1,
								borderBottomColor: theme.colors.surface2,
							}}
						>
							<View style={{ flexDirection: "row" }}>
								<Button
									icon="ArrowLeft"
									iconPosition="left"
									label="Back"
									onPress={onBack}
									theme={theme}
								/>
							</View>
						</View>
					) : null}
					<ScrollView
						contentContainerStyle={{ padding: 24, gap: 16 }}
						keyboardShouldPersistTaps="handled"
						style={{ flex: 1 }}
					>
						{children}
					</ScrollView>
					{overlay}
				</Modal.Content>
			</Modal>
		);
	}
	return (
		<RNModal
			animationType="fade"
			onRequestClose={onClose}
			transparent
			visible={open}
		>
			<View
				style={{
					flex: 1,
					alignItems: "center",
					justifyContent: "center",
					padding: 24,
				}}
			>
				<Pressable
					accessibilityLabel="Close dialog"
					onPress={onClose}
					style={[
						StyleSheet.absoluteFill,
						{ backgroundColor: "rgba(0, 0, 0, 0.6)" },
					]}
				/>
				<View
					style={{
						width: "100%",
						maxWidth: 920,
						height: "85%",
						backgroundColor: theme.colors.surface0,
						borderWidth: 1,
						borderColor: theme.colors.surface2,
						borderRadius: 12,
						overflow: "hidden",
					}}
				>
					<View
						style={{
							flexDirection: "row",
							alignItems: "center",
							justifyContent: "space-between",
							paddingHorizontal: 24,
							paddingVertical: 12,
							borderBottomWidth: 1,
							borderBottomColor: theme.colors.surface2,
							gap: 8,
						}}
					>
						<View
							style={{
								flexDirection: "row",
								alignItems: "center",
								gap: 8,
								flex: 1,
								minWidth: 0,
							}}
						>
							{onBack ? (
								<Button
									icon="ArrowLeft"
									iconPosition="left"
									label="Back"
									onPress={onBack}
									theme={theme}
								/>
							) : null}
							<Text
								numberOfLines={1}
								style={{
									color: theme.colors.foreground,
									fontSize: fontSize(theme).base,
									fontWeight: "600",
									flexShrink: 1,
								}}
							>
								{title}
							</Text>
						</View>
						<Button
							accessibilityLabel="Close dialog"
							icon="X"
							onPress={onClose}
							theme={theme}
						/>
					</View>
					<ScrollView
						contentContainerStyle={{ padding: 24, gap: 16 }}
						keyboardShouldPersistTaps="handled"
						style={{ flex: 1 }}
					>
						{children}
					</ScrollView>
					{overlay}
				</View>
			</View>
		</RNModal>
	);
}

export function SelectionModal({
	theme,
	compact,
	scope,
	selection,
	onChange,
	onCiReport,
	repository,
}: {
	theme: PluginTheme;
	compact: boolean;
	scope: Scope;
	selection: Selection | null;
	onChange: (selection: Selection | null) => void;
	onCiReport: (report: CiReport) => void;
	repository: RepositoryRef;
}) {
	const target: CommentTarget | null = selection
		? {
				scope,
				kind: selection.kind,
				number: selection.item.number,
				repository,
			}
		: null;
	const { comment, deletion, edit } = useCommentActions(target);
	const mergeAction = useMergeAction();
	const { confirmation } = mergeAction;
	let onBack: (() => void) | undefined;
	if (selection?.kind === "pr" && selection.view !== "detail") {
		const current = selection;
		onBack = () => onChange(showView(current, "detail"));
	}
	return (
		<Dialog
			compact={compact}
			// Escape and the close button dismiss the confirmation first.
			onBack={onBack}
			onClose={() => (confirmation ? mergeAction.close() : onChange(null))}
			open={selection !== null}
			overlay={
				confirmation ? (
					<MergeConfirmation
						action={mergeAction}
						confirmation={confirmation}
						theme={theme}
					/>
				) : null
			}
			theme={theme}
			title={modalTitle(selection)}
		>
			{selection ? (
				<DialogBody
					comment={comment}
					deletion={deletion}
					edit={edit}
					mergeAction={mergeAction}
					onChange={onChange}
					onCiReport={onCiReport}
					repository={repository}
					scope={scope}
					selection={selection}
					theme={theme}
				/>
			) : null}
		</Dialog>
	);
}
