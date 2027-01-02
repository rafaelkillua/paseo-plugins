import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import type { Comment } from "../shared/github";
import { commentsRpc, MAX_COMMENT_CHARS } from "../shared/github";
import { formatMinimizedReason } from "./comment-format";
import { GitHubMarkdown } from "./github-markdown";
import type { CommentTarget } from "./query-keys";
import { githubCommentsKey } from "./query-keys";
import type { PluginTheme } from "./ui";
import { Button, fontSize, formatRelative, IconButton, Note } from "./ui";

function CommentActions({
	theme,
	comment,
	editing,
	confirmingDelete,
	onEdit,
	onDelete,
}: {
	theme: PluginTheme;
	comment: Comment;
	editing: boolean;
	confirmingDelete: boolean;
	onEdit: () => void;
	onDelete: () => void;
}) {
	if (
		confirmingDelete ||
		!(comment.canEdit || comment.canDelete || comment.url)
	) {
		return null;
	}
	return (
		<View
			style={{
				flexDirection: "row",
				alignItems: "center",
				gap: 4,
				marginLeft: "auto",
			}}
		>
			{comment.canEdit && !editing ? (
				<IconButton
					icon="Pencil"
					onPress={onEdit}
					theme={theme}
					tooltip="Edit comment"
				/>
			) : null}
			{comment.canDelete && !editing ? (
				<IconButton
					danger
					icon="Trash2"
					onPress={onDelete}
					theme={theme}
					tooltip="Delete comment"
				/>
			) : null}
			{comment.url ? (
				<IconButton
					icon="ExternalLink"
					onPress={() => void openExternalUrl(comment.url)}
					theme={theme}
					tooltip="Open on GitHub"
				/>
			) : null}
		</View>
	);
}

export interface CommentDeleteInput {
	cancel: (commentId: number) => void;
	error: (commentId: number) => string | null;
	isConfirming: (commentId: number) => boolean;
	pending: (commentId: number) => boolean;
	remove: (commentId: number) => void;
	start: (commentId: number) => void;
}

export interface CommentEditInput {
	cancel: (commentId: number) => void;
	change: (commentId: number, text: string) => void;
	getDraft: (commentId: number, initial: string) => string;
	getError: (commentId: number) => string | null;
	getPending: (commentId: number) => boolean;
	isEditing: (commentId: number) => boolean;
	save: (commentId: number, body: string) => Promise<boolean>;
	start: (commentId: number) => void;
}

function CommentForm({
	theme,
	accessibilityLabel,
	placeholder,
	value,
	onChangeText,
	onSubmit,
	onCancel,
	pending,
	submitDisabled,
	submitLabel,
	pendingLabel,
	error,
	cancelDisabled,
}: {
	theme: PluginTheme;
	accessibilityLabel: string;
	placeholder: string;
	value: string;
	onChangeText: (text: string) => void;
	onSubmit: () => void;
	onCancel: () => void;
	pending: boolean;
	submitDisabled: boolean;
	submitLabel: string;
	pendingLabel: string;
	error: string | null;
	cancelDisabled: boolean;
}) {
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const [focused, setFocused] = useState(false);
	return (
		<View style={{ gap: 8 }}>
			<TextInput
				accessibilityLabel={accessibilityLabel}
				editable={!pending}
				maxLength={MAX_COMMENT_CHARS}
				multiline
				onBlur={() => setFocused(false)}
				onChangeText={onChangeText}
				onFocus={() => setFocused(true)}
				placeholder={placeholder}
				placeholderTextColor={theme.colors.foregroundMuted}
				style={{
					minHeight: 80,
					borderWidth: 1,
					borderColor:
						focused && !pending ? theme.colors.accent : theme.colors.surface2,
					borderRadius: 8,
					padding: 10,
					color: theme.colors.foreground,
					fontSize: size.base,
					textAlignVertical: "top",
				}}
				// Android draws its own underline across the bordered box.
				underlineColorAndroid="transparent"
				value={value}
			/>
			<View
				style={{
					flexDirection: "row",
					alignItems: "center",
					gap: 8,
				}}
			>
				{value.length > 0 ? (
					<Text style={muted}>
						{value.length}/{MAX_COMMENT_CHARS}
					</Text>
				) : null}
				<View
					style={{
						flexDirection: "row",
						alignItems: "center",
						gap: 8,
						marginLeft: "auto",
					}}
				>
					<Button
						disabled={cancelDisabled}
						label="Cancel"
						onPress={onCancel}
						theme={theme}
					/>
					<Button
						disabled={submitDisabled}
						label={pending ? pendingLabel : submitLabel}
						onPress={onSubmit}
						primary
						theme={theme}
					/>
				</View>
			</View>
			{error ? (
				<Note danger theme={theme}>
					{error}
				</Note>
			) : null}
		</View>
	);
}

function CommentEditor({
	theme,
	initial,
	commentId,
	edit,
	canEdit,
}: {
	theme: PluginTheme;
	initial: string;
	commentId: number;
	edit: CommentEditInput;
	canEdit: boolean;
}) {
	const draft = edit.getDraft(commentId, initial);
	const pending = edit.getPending(commentId);
	const error = edit.getError(commentId);
	const canSave =
		canEdit && draft.trim().length > 0 && draft !== initial && !pending;
	const save = () => {
		if (canSave) {
			void edit.save(commentId, draft);
		}
	};
	return (
		<CommentForm
			accessibilityLabel="Edit comment"
			cancelDisabled={pending}
			error={error}
			onCancel={() => edit.cancel(commentId)}
			onChangeText={(text) => edit.change(commentId, text)}
			onSubmit={save}
			pending={pending}
			pendingLabel="Saving..."
			placeholder="Edit comment..."
			submitDisabled={!canSave}
			submitLabel="Save changes"
			theme={theme}
			value={draft}
		/>
	);
}

function MinimizedComment({
	theme,
	comment,
	target,
}: {
	theme: PluginTheme;
	comment: Comment;
	target: CommentTarget;
}) {
	const [shown, setShown] = useState(false);
	const reason = formatMinimizedReason(comment.minimizedReason);
	return (
		<>
			<Note theme={theme}>
				Minimized by GitHub
				{reason ? `: ${reason}` : ""}.
			</Note>
			<View style={{ flexDirection: "row", alignItems: "center" }}>
				<Button
					icon={shown ? "EyeOff" : "Eye"}
					label={shown ? "Hide comment" : "Show comment"}
					onPress={() => setShown((current) => !current)}
					theme={theme}
				/>
			</View>
			{shown ? <GitHubMarkdown body={comment.body} target={target} /> : null}
		</>
	);
}

function DeleteComment({
	theme,
	error,
	onClose,
	onDelete,
	pending,
	canDelete,
}: {
	theme: PluginTheme;
	error: string | null;
	onClose: () => void;
	onDelete: () => void;
	pending: boolean;
	canDelete: boolean;
}) {
	return (
		<View style={{ gap: 8 }}>
			<Note theme={theme}>Delete this comment? This cannot be undone.</Note>
			<View
				style={{
					flexDirection: "row",
					alignItems: "center",
					justifyContent: "flex-end",
					gap: 8,
				}}
			>
				<Button
					disabled={pending}
					label="Cancel"
					onPress={onClose}
					theme={theme}
				/>
				<Button
					danger
					disabled={pending || !canDelete}
					label={pending ? "Deleting..." : "Delete"}
					onPress={() => {
						if (canDelete) {
							onDelete();
						}
					}}
					theme={theme}
				/>
			</View>
			{error ? (
				<Note danger theme={theme}>
					{error}
				</Note>
			) : null}
		</View>
	);
}

function CommentCard({
	theme,
	comment,
	target,
	edit,
	remove,
}: {
	theme: PluginTheme;
	comment: Comment;
	target: CommentTarget;
	edit: CommentEditInput;
	remove: CommentDeleteInput;
}) {
	const size = fontSize(theme);
	const muted = { color: theme.colors.foregroundMuted, fontSize: size.sm };
	const confirmingDelete =
		remove.isConfirming(comment.databaseId) && comment.canDelete;
	const editing =
		edit.isEditing(comment.databaseId) && comment.canEdit && !confirmingDelete;
	const deleteDenied =
		remove.isConfirming(comment.databaseId) && !comment.canDelete;
	const editDenied = edit.isEditing(comment.databaseId) && !comment.canEdit;
	return (
		<View
			style={{
				borderWidth: 1,
				borderColor: theme.colors.surface2,
				borderRadius: 8,
				padding: 12,
				gap: 8,
			}}
		>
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
						color: theme.colors.foreground,
						fontSize: size.sm,
						fontWeight: "600",
					}}
				>
					@{comment.author || "unknown"}
				</Text>
				<Text style={muted}>{formatRelative(comment.createdAt)}</Text>
				<CommentActions
					comment={comment}
					confirmingDelete={confirmingDelete}
					editing={editing}
					onDelete={() => remove.start(comment.databaseId)}
					onEdit={() => edit.start(comment.databaseId)}
					theme={theme}
				/>
			</View>
			{deleteDenied ? (
				<Note theme={theme}>
					You no longer have permission to delete this comment.
				</Note>
			) : null}
			{editDenied ? (
				<Note theme={theme}>
					You no longer have permission to edit this comment. Your draft was
					kept.
				</Note>
			) : null}
			{confirmingDelete ? (
				<DeleteComment
					canDelete={comment.canDelete}
					error={remove.error(comment.databaseId)}
					onClose={() => remove.cancel(comment.databaseId)}
					onDelete={() => remove.remove(comment.databaseId)}
					pending={remove.pending(comment.databaseId)}
					theme={theme}
				/>
			) : null}
			{editing ? (
				<CommentEditor
					canEdit={comment.canEdit}
					commentId={comment.databaseId}
					edit={edit}
					initial={comment.editBody ?? comment.body}
					theme={theme}
				/>
			) : null}
			{!editing && comment.isMinimized ? (
				<MinimizedComment comment={comment} target={target} theme={theme} />
			) : null}
			{editing || comment.isMinimized ? null : (
				<GitHubMarkdown body={comment.body} target={target} />
			)}
		</View>
	);
}

export interface CommentInput {
	error: string | null;
	onCancel: () => void;
	onChange: (text: string) => void;
	onSubmit: (text: string) => void;
	pending: boolean;
	text: string;
}

export function Comments({
	theme,
	target,
	comment,
	edit,
	remove,
}: {
	theme: PluginTheme;
	target: CommentTarget;
	comment: CommentInput;
	edit: CommentEditInput;
	remove: CommentDeleteInput;
}) {
	const listComments = useRpc(commentsRpc);
	const size = fontSize(theme);
	const query = useQuery({
		queryKey: githubCommentsKey(target),
		queryFn: () =>
			listComments({
				workspaceId: target.scope.workspaceId,
				kind: target.kind,
				number: target.number,
			}),
	});
	const canPost = comment.text.trim().length > 0;
	const canCancel =
		!comment.pending && (comment.text.length > 0 || comment.error !== null);
	const { data, error } = query;

	return (
		<View style={{ gap: 12 }}>
			<Text
				style={{
					color: theme.colors.foreground,
					fontSize: size.lg,
					fontWeight: "600",
				}}
			>
				Comments
			</Text>
			{error ? (
				<Note danger theme={theme}>
					{error.message}
				</Note>
			) : null}
			{data === undefined && !error ? (
				<Note theme={theme}>Loading comments...</Note>
			) : null}
			{data?.comments.length === 0 ? (
				<Note theme={theme}>No comments yet.</Note>
			) : null}
			{data?.comments.map((item) => (
				<CommentCard
					comment={item}
					edit={edit}
					key={item.id || String(item.databaseId)}
					remove={remove}
					target={target}
					theme={theme}
				/>
			))}
			<CommentForm
				accessibilityLabel="New comment"
				cancelDisabled={!canCancel}
				error={comment.error}
				onCancel={comment.onCancel}
				onChangeText={comment.onChange}
				onSubmit={() => comment.onSubmit(comment.text)}
				pending={comment.pending}
				pendingLabel="Posting..."
				placeholder="Write a comment..."
				submitDisabled={!canPost || comment.pending}
				submitLabel="Post comment"
				theme={theme}
				value={comment.text}
			/>
		</View>
	);
}
