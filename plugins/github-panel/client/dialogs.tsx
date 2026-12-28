import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { Markdown, Modal } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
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
				{selection.kind === "pr" ? (
					<Button label="View CI" onPress={onShowCi} theme={theme} />
				) : null}
				<Button
					label="Open on GitHub ↗"
					onPress={() => void openExternalUrl(url)}
					theme={theme}
				/>
			</View>
			<Description body={data?.body} error={query.error} theme={theme} />
		</>
	);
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
			<View style={{ flexDirection: "row", gap: 8 }}>
				<Button
					disabled={query.isFetching}
					label={query.isFetching ? "Refreshing..." : "Refresh"}
					onPress={() => void query.refetch()}
					theme={theme}
				/>
				<Button
					label="GitHub Checks ↗"
					onPress={() => void openExternalUrl(`${pr.url}/checks`)}
					theme={theme}
				/>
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

export function SelectionModal({
	theme,
	workspaceId,
	selection,
	onChange,
	onCiState,
}: {
	theme: PluginTheme;
	workspaceId: string;
	selection: Selection | null;
	onChange: (selection: Selection | null) => void;
	onCiState: (number: number, state: CiState) => void;
}) {
	return (
		<Modal
			onOpenChange={(open) => {
				if (!open) {
					onChange(null);
				}
			}}
			open={selection !== null}
			title={modalTitle(selection)}
		>
			<Modal.Content>
				{selection ? (
					<DialogBody
						onChange={onChange}
						onCiState={onCiState}
						selection={selection}
						theme={theme}
						workspaceId={workspaceId}
					/>
				) : null}
			</Modal.Content>
		</Modal>
	);
}
