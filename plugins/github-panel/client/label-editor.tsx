import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import type { Label } from "../shared/github";
import { editLabelsRpc, LABEL_LIMIT } from "../shared/github";
import { LabelPicker } from "./filters";
import { labelChanges, toggleName } from "./label-state";
import type { CommentTarget } from "./query-keys";
import { githubDetailKey, invalidateListQueries } from "./query-keys";
import type { PluginTheme } from "./ui";
import { Button, Note } from "./ui";

export function LabelEditor({
	target,
	labels,
	theme,
	disabled,
}: {
	target: CommentTarget;
	labels: Label[];
	theme: PluginTheme;
	disabled: boolean;
}) {
	const [draft, setDraft] = useState<{
		original: string[];
		selected: string[];
	} | null>(null);
	const editLabels = useRpc(editLabelsRpc);
	const client = useQueryClient();
	const save = useMutation({
		mutationFn: (delta: ReturnType<typeof labelChanges>) =>
			editLabels({
				workspaceId: target.scope.workspaceId,
				repository: target.repository,
				number: target.number,
				...delta,
			}),
		retry: false,
		// Even a failed save may have applied some changes.
		onSettled: async () => {
			const queryKey = githubDetailKey(target);
			await client.cancelQueries({ queryKey });
			await Promise.all([
				client.invalidateQueries({ queryKey }),
				invalidateListQueries(client, target.scope),
			]);
			setDraft(null);
		},
	});
	if (!draft) {
		return (
			<>
				<Button
					disabled={disabled || save.isPending}
					label="Edit labels"
					onPress={() => {
						save.reset();
						const original = labels.map(({ name }) => name);
						setDraft({ original, selected: original });
					}}
					theme={theme}
				/>
				{save.error ? (
					<Note danger theme={theme}>
						{save.error.message}
					</Note>
				) : null}
			</>
		);
	}
	const changes = labelChanges(draft.original, draft.selected);
	const count = changes.add.length + changes.remove.length;
	return (
		<View style={{ width: "100%", gap: 8 }}>
			<LabelPicker
				disabled={save.isPending}
				names={draft.selected}
				onToggle={(name) =>
					setDraft({ ...draft, selected: toggleName(draft.selected, name) })
				}
				pinned={draft.original}
				repository={target.repository}
				scope={target.scope}
				theme={theme}
			/>
			{changes.add.length > 0 ? (
				<Note theme={theme}>Add: {changes.add.join(", ")}</Note>
			) : null}
			{changes.remove.length > 0 ? (
				<Note theme={theme}>Remove: {changes.remove.join(", ")}</Note>
			) : null}
			{count > LABEL_LIMIT ? (
				<Note danger theme={theme}>
					Change at most {LABEL_LIMIT} labels at a time.
				</Note>
			) : null}
			<View style={{ flexDirection: "row", gap: 8 }}>
				<Button
					disabled={save.isPending}
					label="Cancel"
					onPress={() => setDraft(null)}
					theme={theme}
				/>
				<Button
					disabled={
						disabled || save.isPending || count === 0 || count > LABEL_LIMIT
					}
					label={save.isPending ? "Saving..." : "Save"}
					onPress={() => save.mutate(changes)}
					primary
					theme={theme}
				/>
			</View>
		</View>
	);
}
