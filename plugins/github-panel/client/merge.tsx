import type { RpcOutput } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { detailRpc, MergeInfo, MergeMethod } from "../shared/github";
import { mergeRpc } from "../shared/github";
import { useDetailQuery } from "./detail-query";
import type { MergeSnapshot } from "./merge-state";
import { snapshotOutdated, unavailableReason } from "./merge-state";
import type { CommentTarget } from "./query-keys";
import { githubDetailKey, invalidateListQueries } from "./query-keys";
import type { PluginTheme } from "./ui";
import { Button, fontSize, Note, Toggle } from "./ui";

const METHOD_LABELS: Record<MergeMethod, string> = {
	merge: "Merge commit",
	squash: "Squash and merge",
	rebase: "Rebase and merge",
};

type Detail = RpcOutput<typeof detailRpc>;

interface Confirmation extends MergeSnapshot {
	selected: MergeMethod;
	target: CommentTarget;
}

/**
 * Lives above the dialog body, so the dialog can refuse to close mid-merge and
 * the error survives refetches of the detail.
 */
export function useMergeAction() {
	const mergePr = useRpc(mergeRpc);
	const queryClient = useQueryClient();
	const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
	// `isPending` updates on the next render; a double press would send twice.
	const lock = useRef<boolean>(false);
	const mutation = useMutation({
		mutationFn: ({ target, selected, headSha, baseRefName }: Confirmation) =>
			mergePr({
				workspaceId: target.scope.workspaceId,
				repository: target.repository,
				number: target.number,
				headSha,
				baseRefName,
				method: selected,
			}),
		onSuccess: async (_result, { target }) => {
			const queryKey = githubDetailKey(target);
			await queryClient.cancelQueries({ queryKey });
			// Before closing, so the button never looks mergeable again.
			queryClient.setQueryData<Detail>(queryKey, (old) =>
				old?.pr?.merge
					? {
							...old,
							pr: { ...old.pr, merge: { ...old.pr.merge, state: "MERGED" } },
						}
					: old
			);
			setConfirmation(null);
		},
		// A timeout can happen after GitHub merged, so refresh on errors too.
		onSettled: (_result, _error, { target }) => {
			lock.current = false;
			void queryClient.invalidateQueries({
				queryKey: githubDetailKey(target),
			});
			void invalidateListQueries(queryClient, target.scope);
		},
	});
	return {
		confirmation,
		error: mutation.error,
		pending: mutation.isPending,
		open: (target: CommentTarget, snapshot: MergeSnapshot) => {
			const [selected] = snapshot.methods;
			if (selected) {
				mutation.reset();
				setConfirmation({ ...snapshot, selected, target });
			}
		},
		select: (selected: MergeMethod) =>
			setConfirmation((old) => (old ? { ...old, selected } : old)),
		close: () => {
			if (!lock.current) {
				setConfirmation(null);
			}
		},
		confirm: () => {
			if (confirmation && !lock.current) {
				lock.current = true;
				mutation.mutate(confirmation);
			}
		},
	};
}

export type MergeAction = ReturnType<typeof useMergeAction>;

/**
 * Drawn over the dialog that offers the merge. A second native modal would not
 * share the host's modal stack, so Escape could close the dialog mid-merge.
 */
export function MergeConfirmation({
	theme,
	action,
	confirmation,
}: {
	theme: PluginTheme;
	action: MergeAction;
	confirmation: Confirmation;
}) {
	const { target, selected, headSha, headRefName, baseRefName, methods } =
		confirmation;
	const query = useDetailQuery(target);
	const outdated =
		!(action.pending || query.isFetching) &&
		snapshotOutdated(confirmation, query.data?.pr ?? null);
	const size = fontSize(theme);
	return (
		<View
			accessibilityViewIsModal
			style={[
				StyleSheet.absoluteFill,
				{
					zIndex: 30,
					alignItems: "center",
					justifyContent: "center",
					padding: 24,
				},
			]}
		>
			<Pressable
				accessibilityLabel="Cancel merge"
				onPress={action.close}
				style={[
					StyleSheet.absoluteFill,
					{ backgroundColor: "rgba(0, 0, 0, 0.6)" },
				]}
			/>
			<View
				style={{
					width: "100%",
					maxWidth: 440,
					gap: 12,
					padding: 20,
					backgroundColor: theme.colors.surface0,
					borderWidth: 1,
					borderColor: theme.colors.surface2,
					borderRadius: 12,
				}}
			>
				<Text
					style={{
						color: theme.colors.foreground,
						fontSize: size.lg,
						fontWeight: "600",
					}}
				>
					Merge pull request #{target.number}?
				</Text>
				<Text
					style={{ color: theme.colors.foregroundMuted, fontSize: size.sm }}
				>
					{headRefName} → {baseRefName} · {headSha.slice(0, 7)}. This cannot be
					undone from the panel.
				</Text>
				<View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
					{methods.map((method) => (
						<Toggle
							accessibilityLabel={METHOD_LABELS[method]}
							disabled={action.pending}
							key={method}
							onPress={() => action.select(method)}
							role="radio"
							selected={method === selected}
							theme={theme}
						>
							{method === selected ? (
								<Icon
									color={theme.colors.foreground}
									name="Check"
									size={size.sm}
								/>
							) : null}
							<Text
								style={{
									color: theme.colors.foreground,
									fontSize: size.sm,
								}}
							>
								{METHOD_LABELS[method]}
							</Text>
						</Toggle>
					))}
				</View>
				{action.error ? (
					<Note danger theme={theme}>
						{action.error.message}
					</Note>
				) : null}
				{outdated ? (
					<Note danger theme={theme}>
						The pull request changed. Cancel and review it before merging.
					</Note>
				) : null}
				<View
					style={{
						flexDirection: "row",
						justifyContent: "flex-end",
						gap: 8,
					}}
				>
					<Button
						disabled={action.pending}
						label="Cancel"
						onPress={action.close}
						theme={theme}
					/>
					<Button
						danger
						disabled={action.pending || query.isFetching || outdated}
						label={action.pending ? "Merging..." : "Confirm merge"}
						onPress={action.confirm}
						theme={theme}
					/>
				</View>
			</View>
		</View>
	);
}

/** The dialog's button row, with merging after the buttons passed as children. */
export function ActionRow({
	theme,
	showMerge,
	loading,
	fetching,
	merge,
	onMerge,
	children,
}: {
	theme: PluginTheme;
	showMerge: boolean;
	/** The button is drawn, disabled, before the status loads to avoid a layout shift. */
	loading: boolean;
	/** A refetch is running: what is shown may be stale. */
	fetching: boolean;
	/** `null` while loading or when the merge settings could not be read. */
	merge: MergeInfo | null;
	onMerge: () => void;
	children: ReactNode;
}) {
	const reason = loading ? null : unavailableReason(merge);
	return (
		<View>
			<View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
				{children}
				{showMerge ? (
					<Button
						disabled={loading || fetching || reason !== null}
						icon="GitMerge"
						label="Merge"
						onPress={onMerge}
						theme={theme}
					/>
				) : null}
			</View>
			{showMerge && reason ? (
				<View style={{ marginTop: 8 }}>
					<Note theme={theme}>{reason}</Note>
				</View>
			) : null}
		</View>
	);
}
