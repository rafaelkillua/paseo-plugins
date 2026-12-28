import type { CiState, PullRequest } from "../shared/github";

export interface CiReport {
	ciState: CiState;
	hasRuns: boolean;
	headSha: string;
	number: number;
}

/** Writes what the CI dialog read into the list, only for the commit it read. */
export function applyCiReport<T extends { prs: PullRequest[] }>(
	list: T,
	{ number, headSha, ciState, hasRuns }: CiReport
): T {
	return {
		...list,
		prs: list.prs.map((pr) =>
			pr.number === number && pr.headSha === headSha
				? { ...pr, ciState, hasRuns: pr.hasRuns || hasRuns }
				: pr
		),
	};
}
