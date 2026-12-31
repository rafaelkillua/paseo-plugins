import type { MergeInfo, MergeMethod } from "../shared/github";

/** What the confirmation dialog shows, frozen when it opens. */
export interface MergeSnapshot {
	baseRefName: string;
	headRefName: string;
	headSha: string;
	methods: MergeMethod[];
}

function blockedReason(merge: MergeInfo): string | null {
	if (merge.isDraft) {
		return "Draft pull requests cannot be merged.";
	}
	if (merge.hasConflicts) {
		return "Resolve the merge conflicts before merging.";
	}
	return merge.methods.length === 0
		? "The repository settings and branch rules allow no merge method."
		: null;
}

/** Why the loaded pull request cannot be merged, or `null` when it can. */
export function unavailableReason(merge: MergeInfo | null): string | null {
	if (!merge) {
		return "The merge settings could not be read.";
	}
	if (merge.state === "MERGED") {
		return "This pull request was merged.";
	}
	if (merge.state === "CLOSED") {
		return "This pull request is closed.";
	}
	return merge.viewerCanMerge
		? blockedReason(merge)
		: "You do not have permission to merge this pull request.";
}

/** `true` when a newer read no longer matches what the user is confirming. */
export function snapshotOutdated(
	snapshot: MergeSnapshot,
	current: { baseRefName: string; merge: MergeInfo | null } | null
): boolean {
	const merge = current?.merge ?? null;
	return (
		!(current && merge) ||
		unavailableReason(merge) !== null ||
		current.baseRefName !== snapshot.baseRefName ||
		merge.headSha !== snapshot.headSha ||
		merge.methods.join() !== snapshot.methods.join()
	);
}
