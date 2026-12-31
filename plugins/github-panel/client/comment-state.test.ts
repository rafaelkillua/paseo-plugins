import { describe, expect, it } from "vitest";
import type { Kind, RepositoryRef } from "../shared/github";
import {
	commentDraft,
	commentKey,
	commentSubmission,
	deleteCommentKey,
	editCommentKey,
	initialCommentState,
	MAX_COMMENT_ITEMS,
	reduceCommentState,
} from "./comment-state";

const repo: RepositoryRef = {
	hostname: "ghe.example.com",
	nameWithOwner: "o/r",
};
const otherRepo: RepositoryRef = {
	hostname: "github.com",
	nameWithOwner: "o/r",
};
const target = (kind: Kind, number: number, repository = repo) => ({
	kind,
	number,
	repository,
});
const prTarget = target("pr", 7);
const issueTarget = target("issue", 3);
const prKey = commentKey(prTarget);
const issueKey = commentKey(issueTarget);

describe("comment state", () => {
	it("keeps separate drafts per item", () => {
		const withPr = reduceCommentState(initialCommentState, {
			type: "draft",
			key: prKey,
			text: "first",
		});
		const withBoth = reduceCommentState(withPr, {
			type: "draft",
			key: issueKey,
			text: "second",
		});

		expect(commentDraft(withBoth, prKey)).toBe("first");
		expect(commentDraft(withBoth, issueKey)).toBe("second");
	});

	it("ignores draft edits while the item is posting", () => {
		const started = reduceCommentState(
			reduceCommentState(initialCommentState, {
				type: "draft",
				key: prKey,
				text: "first",
			}),
			{ type: "start", key: prKey }
		);
		const edited = reduceCommentState(started, {
			type: "draft",
			key: prKey,
			text: "changed while posting",
		});

		expect(edited).toBe(started);
		expect(commentDraft(edited, prKey)).toBe("first");
		expect(commentSubmission(edited, prKey).pending).toBe(true);
	});

	it("keeps the draft and exposes the error after a failed post", () => {
		const started = reduceCommentState(
			reduceCommentState(initialCommentState, {
				type: "draft",
				key: prKey,
				text: "first",
			}),
			{ type: "start", key: prKey }
		);
		const failed = reduceCommentState(started, {
			type: "failure",
			key: prKey,
			message: "timeout",
		});

		expect(commentDraft(failed, prKey)).toBe("first");
		expect(commentSubmission(failed, prKey)).toEqual({
			error: "timeout",
			pending: false,
		});

		const retried = reduceCommentState(failed, {
			type: "start",
			key: prKey,
		});
		expect(commentDraft(retried, prKey)).toBe("first");
		expect(commentSubmission(retried, prKey)).toEqual({
			error: null,
			pending: true,
		});
	});

	it("clears only the posted draft on success and leaves other items alone", () => {
		let state = reduceCommentState(initialCommentState, {
			type: "draft",
			key: prKey,
			text: "first",
		});
		state = reduceCommentState(state, {
			type: "draft",
			key: issueKey,
			text: "second",
		});
		state = reduceCommentState(state, { type: "start", key: prKey });
		state = reduceCommentState(state, { type: "start", key: prKey });
		state = reduceCommentState(state, { type: "success", key: prKey });

		expect(commentDraft(state, prKey)).toBe("");
		expect(commentDraft(state, issueKey)).toBe("second");
		expect(commentSubmission(state, prKey)).toEqual({
			error: null,
			pending: false,
		});
		expect(commentSubmission(state, issueKey)).toEqual({
			error: null,
			pending: false,
		});
	});

	it("bounds retained items without evicting pending submissions", () => {
		const pendingKey = commentKey(target("issue", 1));
		let state = reduceCommentState(initialCommentState, {
			type: "start",
			key: pendingKey,
		});
		for (let number = 2; number <= MAX_COMMENT_ITEMS + 2; number += 1) {
			state = reduceCommentState(state, {
				type: "draft",
				key: commentKey(target("issue", number)),
				text: `draft ${number}`,
			});
		}

		expect(commentSubmission(state, pendingKey).pending).toBe(true);
		expect(state.order).toHaveLength(MAX_COMMENT_ITEMS);
		expect(commentDraft(state, commentKey(target("issue", 2)))).toBe("");
		expect(
			commentDraft(state, commentKey(target("issue", MAX_COMMENT_ITEMS + 2)))
		).toBe(`draft ${MAX_COMMENT_ITEMS + 2}`);
	});

	it("keeps pending drafts out of the eviction order", () => {
		let state = initialCommentState;
		for (let number = 1; number <= MAX_COMMENT_ITEMS + 2; number += 1) {
			const key = commentKey(target("issue", number));
			state = reduceCommentState(state, {
				type: "draft",
				key,
				text: `draft ${number}`,
			});
			state = reduceCommentState(state, { type: "start", key });
		}

		expect(state.order).toHaveLength(0);
		expect(state.drafts[commentKey(target("issue", 1))]).toBe("draft 1");
		expect(
			commentSubmission(state, commentKey(target("issue", 1))).pending
		).toBe(true);

		for (let number = 1; number <= MAX_COMMENT_ITEMS + 2; number += 1) {
			state = reduceCommentState(state, {
				type: "failure",
				key: commentKey(target("issue", number)),
				message: "failed",
			});
		}
		expect(state.order).toHaveLength(MAX_COMMENT_ITEMS);
		expect(commentDraft(state, commentKey(target("issue", 1)))).toBe("");
		expect(
			commentDraft(state, commentKey(target("issue", MAX_COMMENT_ITEMS + 2)))
		).toBe(`draft ${MAX_COMMENT_ITEMS + 2}`);
	});

	it("discards a draft and error, but not while posting", () => {
		let state = reduceCommentState(initialCommentState, {
			type: "draft",
			key: prKey,
			text: "first",
		});
		state = reduceCommentState(state, {
			type: "failure",
			key: prKey,
			message: "denied",
		});
		state = reduceCommentState(state, { type: "discard", key: prKey });

		expect(commentDraft(state, prKey)).toBe("");
		expect(commentSubmission(state, prKey)).toEqual({
			error: null,
			pending: false,
		});
		expect(state.order).not.toContain(prKey);

		const posting = reduceCommentState(initialCommentState, {
			type: "start",
			key: issueKey,
		});
		const kept = reduceCommentState(posting, {
			type: "discard",
			key: issueKey,
		});
		expect(kept).toBe(posting);
	});

	it("persists clearing an edit body before any edit draft exists", () => {
		const editKey = editCommentKey(prTarget, 43);
		const state = reduceCommentState(initialCommentState, {
			type: "draft",
			key: editKey,
			text: "",
		});

		expect(commentDraft(state, editKey, "original body")).toBe("");
		expect(state.drafts[editKey]).toBe("");
		expect(state.order).toContain(editKey);
	});

	it("keeps edit state separate from posting state and supports an initial body", () => {
		const editKey = editCommentKey(prTarget, 42);
		let state = reduceCommentState(initialCommentState, {
			type: "start",
			key: editKey,
		});
		expect(commentDraft(state, editKey, "original body")).toBe("original body");
		expect(commentSubmission(state, editKey).pending).toBe(true);

		state = reduceCommentState(state, {
			type: "failure",
			key: editKey,
			message: "denied",
		});
		expect(commentDraft(state, editKey, "original body")).toBe("original body");
		expect(commentSubmission(state, editKey)).toEqual({
			error: "denied",
			pending: false,
		});
		expect(commentSubmission(state, prKey)).toEqual({
			error: null,
			pending: false,
		});

		const cleared = reduceCommentState(
			reduceCommentState(state, {
				type: "draft",
				key: editKey,
				text: "edited",
			}),
			{ type: "draft", key: editKey, text: "" }
		);
		expect(commentDraft(cleared, editKey, "original body")).toBe("");
	});

	it("tracks pending and errors independently for two items", () => {
		let state = reduceCommentState(initialCommentState, {
			type: "start",
			key: prKey,
		});
		state = reduceCommentState(state, {
			type: "failure",
			key: prKey,
			message: "denied",
		});
		state = reduceCommentState(state, { type: "start", key: issueKey });

		expect(commentSubmission(state, prKey)).toEqual({
			error: "denied",
			pending: false,
		});
		expect(commentSubmission(state, issueKey)).toEqual({
			error: null,
			pending: true,
		});
	});

	it("keeps drafts, edits and deletions separate for the same item on different repositories", () => {
		const otherPrTarget = target("pr", 7, otherRepo);
		const otherPrKey = commentKey(otherPrTarget);
		const editKey = editCommentKey(prTarget, 42);
		const otherEditKey = editCommentKey(otherPrTarget, 42);
		let state = reduceCommentState(initialCommentState, {
			type: "draft",
			key: prKey,
			text: "first repo",
		});
		state = reduceCommentState(state, {
			type: "draft",
			key: otherPrKey,
			text: "second repo",
		});
		state = reduceCommentState(state, {
			type: "start",
			key: editKey,
		});
		state = reduceCommentState(state, {
			type: "start",
			key: otherEditKey,
		});

		expect(commentDraft(state, prKey)).toBe("first repo");
		expect(commentDraft(state, otherPrKey)).toBe("second repo");
		expect(commentSubmission(state, editKey).pending).toBe(true);
		expect(commentSubmission(state, otherEditKey).pending).toBe(true);
		expect(deleteCommentKey(prTarget, 42)).not.toBe(
			deleteCommentKey(otherPrTarget, 42)
		);
	});
});
