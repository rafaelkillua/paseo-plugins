import type { Kind, RepositoryRef } from "../shared/github";
import { repositoryKey } from "../shared/github";

export interface CommentSubmission {
	error: string | null;
	pending: boolean;
}

export const MAX_COMMENT_ITEMS = 50;

export interface CommentState {
	drafts: Record<string, string>;
	/**
	 * Keys with evictable state (drafts or settled errors), oldest first. Pending
	 * submissions are removed while posting and added back only on failure.
	 */
	order: string[];
	submissions: Record<string, CommentSubmission>;
}

export const initialCommentState: CommentState = {
	drafts: {},
	order: [],
	submissions: {},
};

const IDLE_SUBMISSION: CommentSubmission = { error: null, pending: false };

export interface CommentTargetIdentity {
	kind: Kind;
	number: number;
	repository: RepositoryRef;
}

export const commentKey = ({
	kind,
	number,
	repository,
}: CommentTargetIdentity) => `${kind}:${number}@${repositoryKey(repository)}`;

export const editCommentKey = (
	{ repository }: CommentTargetIdentity,
	commentId: number
) => `edit:${commentId}@${repositoryKey(repository)}`;

export const deleteCommentKey = (
	{ repository }: CommentTargetIdentity,
	commentId: number
) => `delete:${commentId}@${repositoryKey(repository)}`;

const isEditKey = (key: string) => key.startsWith("edit:");

export const commentDraft = (state: CommentState, key: string, fallback = "") =>
	state.drafts[key] ?? fallback;

export const commentSubmission = (state: CommentState, key: string) =>
	state.submissions[key] ?? IDLE_SUBMISSION;

function removeKey(state: CommentState, key: string): CommentState {
	if (
		!(
			key in state.drafts ||
			key in state.submissions ||
			state.order.includes(key)
		)
	) {
		return state;
	}
	const drafts = { ...state.drafts };
	delete drafts[key];
	const submissions = { ...state.submissions };
	delete submissions[key];
	return {
		...state,
		drafts,
		order: state.order.filter((item) => item !== key),
		submissions,
	};
}

function pruneOrder(state: CommentState): CommentState {
	if (state.order.length <= MAX_COMMENT_ITEMS) {
		return state;
	}
	const evicted = new Set(
		state.order.slice(0, state.order.length - MAX_COMMENT_ITEMS)
	);
	const drafts = { ...state.drafts };
	const submissions = { ...state.submissions };
	for (const key of evicted) {
		delete drafts[key];
		delete submissions[key];
	}
	return {
		...state,
		drafts,
		order: state.order.filter((key) => !evicted.has(key)),
		submissions,
	};
}

function touch(
	state: CommentState,
	key: string,
	drafts: Record<string, string>,
	submissions: Record<string, CommentSubmission>
): CommentState {
	return pruneOrder({
		...state,
		drafts,
		order: [...state.order.filter((item) => item !== key), key],
		submissions,
	});
}

export type CommentAction =
	| { type: "draft"; key: string; text: string }
	| { type: "discard"; key: string }
	| { type: "start"; key: string }
	| { type: "success"; key: string }
	| { type: "failure"; key: string; message: string };

export function reduceCommentState(
	state: CommentState,
	action: CommentAction
): CommentState {
	switch (action.type) {
		case "draft": {
			if (state.submissions[action.key]?.pending) {
				return state;
			}
			const hasDraft = action.key in state.drafts;
			if (
				hasDraft
					? state.drafts[action.key] === action.text
					: !isEditKey(action.key) && action.text === ""
			) {
				return state;
			}
			const drafts = { ...state.drafts };
			const keepEmpty = isEditKey(action.key);
			if (action.text || keepEmpty) {
				drafts[action.key] = action.text;
			} else {
				delete drafts[action.key];
			}
			const next = { ...state, drafts };
			if (!(action.text || keepEmpty || state.submissions[action.key]?.error)) {
				return removeKey(next, action.key);
			}
			return touch(next, action.key, drafts, state.submissions);
		}
		case "discard":
			if (state.submissions[action.key]?.pending) {
				return state;
			}
			return removeKey(state, action.key);
		case "start":
			if (state.submissions[action.key]?.pending) {
				return state;
			}
			return {
				...state,
				order: state.order.filter((item) => item !== action.key),
				submissions: {
					...state.submissions,
					[action.key]: { error: null, pending: true },
				},
			};
		case "success":
			return pruneOrder(removeKey(state, action.key));
		case "failure":
			return touch(state, action.key, state.drafts, {
				...state.submissions,
				[action.key]: { error: action.message, pending: false },
			});
		default:
			return state;
	}
}
