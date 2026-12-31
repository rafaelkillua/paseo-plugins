import { useRpc } from "@getpaseo/plugin/client";
import { useQueryClient } from "@tanstack/react-query";
import { useReducer, useRef, useState } from "react";
import {
	addCommentRpc,
	deleteCommentRpc,
	editCommentRpc,
} from "../shared/github";
import {
	commentDraft,
	commentKey,
	commentSubmission,
	deleteCommentKey,
	editCommentKey,
	initialCommentState,
	reduceCommentState,
} from "./comment-state";
import type {
	CommentDeleteInput,
	CommentEditInput,
	CommentInput,
} from "./comments";
import type { CommentTarget } from "./query-keys";
import { invalidateCommentQueries } from "./query-keys";

function updateMembership(
	current: ReadonlySet<number>,
	id: number,
	present: boolean
): ReadonlySet<number> {
	if (current.has(id) === present) {
		return current;
	}
	const next = new Set(current);
	if (present) {
		next.add(id);
	} else {
		next.delete(id);
	}
	return next;
}

function useOpenIds() {
	const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set());
	return {
		close: (id: number) =>
			setIds((current) => updateMembership(current, id, false)),
		has: (id: number) => ids.has(id),
		open: (id: number) =>
			setIds((current) => updateMembership(current, id, true)),
	};
}

export function useCommentActions(target: CommentTarget | null) {
	const postComment = useRpc(addCommentRpc);
	const editComment = useRpc(editCommentRpc);
	const deleteComment = useRpc(deleteCommentRpc);
	const queryClient = useQueryClient();
	// Kept here so switching to CI or closing the dialog does not drop a draft
	// or forget an in-flight post and its error.
	const [commentState, dispatch] = useReducer(
		reduceCommentState,
		initialCommentState
	);
	const openEdits = useOpenIds();
	const openDeletes = useOpenIds();
	const posting = useRef(new Set<string>());
	const editing = useRef(new Set<number>());
	const deleting = useRef(new Set<number>());
	const itemKey = target ? commentKey(target) : "";
	const editKey = (commentId: number) =>
		target ? editCommentKey(target, commentId) : "";
	const deleteKey = (commentId: number) =>
		target ? deleteCommentKey(target, commentId) : "";
	const submission = itemKey
		? commentSubmission(commentState, itemKey)
		: { error: null, pending: false };

	const runSubmission = async <GuardKey>(
		guard: Set<GuardKey>,
		guardKey: GuardKey,
		key: string,
		commentTarget: CommentTarget,
		run: () => Promise<unknown>,
		onSuccess?: () => void
	): Promise<boolean> => {
		if (guard.has(guardKey)) {
			return false;
		}
		guard.add(guardKey);
		dispatch({ type: "start", key });
		try {
			await run();
			dispatch({ type: "success", key });
			onSuccess?.();
			return true;
		} catch (error) {
			dispatch({
				type: "failure",
				key,
				message: error instanceof Error ? error.message : String(error),
			});
			return false;
		} finally {
			guard.delete(guardKey);
			// A timeout can happen after GitHub accepted the write, so refresh on errors too.
			void invalidateCommentQueries(queryClient, commentTarget);
		}
	};

	const submitComment = (body: string) => {
		if (!target) {
			return;
		}
		const key = commentKey(target);
		void runSubmission(posting.current, key, key, target, () =>
			postComment({
				workspaceId: target.scope.workspaceId,
				kind: target.kind,
				number: target.number,
				body,
				repository: target.repository,
			})
		);
	};

	const deletion: CommentDeleteInput = {
		cancel: (commentId) => {
			const key = deleteKey(commentId);
			if (!key || commentSubmission(commentState, key).pending) {
				return;
			}
			dispatch({ type: "discard", key });
			openDeletes.close(commentId);
		},
		error: (commentId) => {
			const key = deleteKey(commentId);
			return key ? commentSubmission(commentState, key).error : null;
		},
		isConfirming: (commentId) => openDeletes.has(commentId),
		pending: (commentId) => {
			const key = deleteKey(commentId);
			return key ? commentSubmission(commentState, key).pending : false;
		},
		remove: (commentId) => {
			if (!target) {
				return;
			}
			void runSubmission(
				deleting.current,
				commentId,
				deleteCommentKey(target, commentId),
				target,
				() =>
					deleteComment({
						workspaceId: target.scope.workspaceId,
						commentId,
						repository: target.repository,
					}),
				() => openDeletes.close(commentId)
			);
		},
		start: openDeletes.open,
	};

	const edit: CommentEditInput = {
		getDraft: (commentId, initial) => {
			const key = editKey(commentId);
			return key ? commentDraft(commentState, key, initial) : initial;
		},
		getError: (commentId) => {
			const key = editKey(commentId);
			return key ? commentSubmission(commentState, key).error : null;
		},
		getPending: (commentId) => {
			const key = editKey(commentId);
			return key ? commentSubmission(commentState, key).pending : false;
		},
		isEditing: (commentId) => openEdits.has(commentId),
		start: openEdits.open,
		change: (commentId, text) => {
			const key = editKey(commentId);
			if (key) {
				dispatch({ type: "draft", key, text });
			}
		},
		cancel: (commentId) => {
			const key = editKey(commentId);
			if (!key || commentSubmission(commentState, key).pending) {
				return;
			}
			dispatch({ type: "discard", key });
			openEdits.close(commentId);
		},
		save: (commentId, body) => {
			if (!target) {
				return Promise.resolve(false);
			}
			return runSubmission(
				editing.current,
				commentId,
				editCommentKey(target, commentId),
				target,
				() =>
					editComment({
						workspaceId: target.scope.workspaceId,
						commentId,
						body,
						repository: target.repository,
					}),
				() => openEdits.close(commentId)
			);
		},
	};

	const comment: CommentInput = {
		error: submission.error,
		onCancel: () => {
			if (itemKey) {
				dispatch({ type: "discard", key: itemKey });
			}
		},
		onChange: (text) => {
			if (itemKey) {
				dispatch({ type: "draft", key: itemKey, text });
			}
		},
		onSubmit: submitComment,
		pending: submission.pending,
		text: itemKey ? commentDraft(commentState, itemKey) : "",
	};

	return { comment, deletion, edit };
}
