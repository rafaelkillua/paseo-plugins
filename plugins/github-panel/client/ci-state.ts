import type { CiState, PullRequest } from "../shared/github";

export interface CiReport {
	ciState: CiState;
	hasRuns: boolean;
	headSha: string;
	number: number;
	/** When the server read the runs. */
	runsReadAt: number;
}

export type CiReports = Record<string, CiReport>;

const key = ({ number, headSha }: { number: number; headSha: string }) =>
	`${number}:${headSha}`;

export function addCiReport(reports: CiReports, report: CiReport): CiReports {
	return { ...reports, [key(report)]: report };
}

/**
 * Lays what the CI dialog read over the list, only for the same commit and only
 * when it is newer than the list. The cached list itself is not rewritten.
 */
export function applyCiReports<
	T extends { prs: PullRequest[]; runsReadAt: number },
>(list: T, reports: CiReports): T {
	return {
		...list,
		prs: list.prs.map((pr) => {
			const report = reports[key(pr)];
			return report && report.runsReadAt > list.runsReadAt
				? {
						...pr,
						ciState: report.ciState,
						hasRuns: pr.hasRuns || report.hasRuns,
					}
				: pr;
		}),
	};
}
