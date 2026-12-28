import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Markdown, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
	Pressable,
	Modal as RNModal,
	StyleSheet,
	Text,
	View,
} from "react-native";
import type { CiState, Issue, PullRequest } from "../shared/github";
import { ciRpc, detailRpc } from "../shared/github";
import type { PluginTheme } from "./ui";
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

export type Selection =
	| { kind: "pr"; item: PullRequest; view: "detail" | "ci" }
	| { kind: "issue"; item: Issue };

function Description({
	theme,
	body,
	error,
}: {
	theme: PluginTheme;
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
		<Markdown>{body}</Markdown>
	) : (
		<Note theme={theme}>No description.</Note>
	);
}

export function DetailDialog({
	theme,
	workspaceId,
	selection,
	onShowCi,
}: {
	theme: PluginTheme;
	workspaceId: string;
	selection: Selection;
	onShowCi: () => void;
}) {
	const detail = useRpc(detailRpc);
	const { number, url } = selection.item;
	const query = useQuery({
		queryKey: ["github-detail", workspaceId, selection.kind, number],
		queryFn: () => detail({ workspaceId, kind: selection.kind, number }),
	});
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const { data } = query;
	return (
		<>
			<Text
				style={{
					color: theme.colors.foreground,
					fontSize: size.lg,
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
						<Text style={muted}>{data.pr.changedFiles} files</Text>
					</>
				) : null}
				{data?.labels.map((label) => (
					<LabelChip key={label.name} label={label} theme={theme} />
				))}
			</View>
			<View style={{ flexDirection: "row", gap: 8 }}>
				<Button
					label="Open on GitHub ↗"
					onPress={() => void openExternalUrl(url)}
					theme={theme}
				/>
				{selection.kind === "pr" ? (
					<Button label="View CI" onPress={onShowCi} theme={theme} />
				) : null}
			</View>
			<Description body={data?.body} error={query.error} theme={theme} />
		</>
	);
}

const CI_REFRESH_SECONDS = 30;

/** Refetches every 30s while mounted and returns the seconds left. Closing the dialog unmounts it and clears the timer. */
function useAutoRefresh(
	settledAt: number,
	isFetching: boolean,
	refetch: () => unknown
): number {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	const left = Math.min(
		CI_REFRESH_SECONDS,
		Math.max(0, Math.ceil((settledAt - now) / 1000) + CI_REFRESH_SECONDS)
	);
	const due = settledAt > 0 && left === 0 && !isFetching;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `refetch` must not retrigger this; only becoming due does.
	useEffect(() => {
		if (due) {
			refetch();
		}
	}, [due]);
	return left;
}

function CiDialog({
	theme,
	workspaceId,
	pr,
	onState,
}: {
	theme: PluginTheme;
	workspaceId: string;
	pr: PullRequest;
	onState: (state: CiState) => void;
}) {
	const ci = useRpc(ciRpc);
	const query = useQuery({
		queryKey: ["github-ci", workspaceId, pr.number, pr.headSha],
		queryFn: () => ci({ workspaceId, headSha: pr.headSha }),
		staleTime: 0,
	});
	const secondsLeft = useAutoRefresh(
		Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
		query.isFetching,
		query.refetch
	);
	const state = query.data?.ciState;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `onState` is a new function on each render; only a state change must be reported.
	useEffect(() => {
		if (state) {
			onState(state);
		}
	}, [state]);
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	return (
		<>
			<Text
				style={{
					color: theme.colors.foreground,
					fontSize: size.lg,
					fontWeight: "600",
				}}
			>
				#{pr.number} {pr.title}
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
					label="GitHub Checks ↗"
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
				<Note theme={theme}>No workflows found for this PR.</Note>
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
						<Text style={muted}>{run.conclusion || run.status} ↗</Text>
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
								{job.conclusion || job.status}
							</Text>
						</Pressable>
					))}
					{run.jobs.length === 0 ? (
						<Note theme={theme}>
							{run.state === "skipped"
								? "Workflow skipped."
								: "No job details."}
						</Note>
					) : null}
				</View>
			))}
		</>
	);
}

function modalTitle(selection: Selection | null): string {
	if (selection?.kind !== "pr") {
		return "Issue";
	}
	return selection.view === "ci" ? "CI" : "Pull request";
}

function DialogBody({
	theme,
	workspaceId,
	selection,
	onChange,
	onCiState,
}: {
	theme: PluginTheme;
	workspaceId: string;
	selection: Selection;
	onChange: (selection: Selection | null) => void;
	onCiState: (number: number, state: CiState) => void;
}) {
	if (selection.kind === "pr" && selection.view === "ci") {
		return (
			<CiDialog
				onState={(state) => onCiState(selection.item.number, state)}
				pr={selection.item}
				theme={theme}
				workspaceId={workspaceId}
			/>
		);
	}
	return (
		<DetailDialog
			onShowCi={() => {
				if (selection.kind === "pr") {
					onChange({ ...selection, view: "ci" });
				}
			}}
			selection={selection}
			theme={theme}
			workspaceId={workspaceId}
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
	children,
}: {
	theme: PluginTheme;
	compact: boolean;
	title: string;
	open: boolean;
	onClose: () => void;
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
				<Modal.Content>{children}</Modal.Content>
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
						}}
					>
						<Text
							style={{
								color: theme.colors.foreground,
								fontSize: fontSize(theme).base,
								fontWeight: "600",
							}}
						>
							{title}
						</Text>
						<Button label="✕" onPress={onClose} theme={theme} />
					</View>
					<ScrollView
						contentContainerStyle={{ padding: 24, gap: 16 }}
						style={{ flex: 1 }}
					>
						{children}
					</ScrollView>
				</View>
			</View>
		</RNModal>
	);
}

export function SelectionModal({
	theme,
	compact,
	workspaceId,
	selection,
	onChange,
	onCiState,
}: {
	theme: PluginTheme;
	compact: boolean;
	workspaceId: string;
	selection: Selection | null;
	onChange: (selection: Selection | null) => void;
	onCiState: (number: number, state: CiState) => void;
}) {
	return (
		<Dialog
			compact={compact}
			onClose={() => onChange(null)}
			open={selection !== null}
			theme={theme}
			title={modalTitle(selection)}
		>
			{selection ? (
				<DialogBody
					onChange={onChange}
					onCiState={onCiState}
					selection={selection}
					theme={theme}
					workspaceId={workspaceId}
				/>
			) : null}
		</Dialog>
	);
}
