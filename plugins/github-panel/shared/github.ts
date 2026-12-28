import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const ciState = z.enum(["passed", "running", "failed", "skipped", "none"]);
const label = z.object({ name: z.string(), color: z.string() });

const run = z.object({
	id: z.number(),
	workflowName: z.string(),
	status: z.string(),
	conclusion: z.string(),
	state: ciState,
	url: z.string(),
});

const job = z.object({
	name: z.string(),
	status: z.string(),
	conclusion: z.string(),
	state: ciState,
	url: z.string(),
	durationSec: z.number().nullable(),
	currentStep: z.string(),
});

const issue = z.object({
	number: z.number(),
	title: z.string(),
	url: z.string(),
	author: z.string(),
	labels: z.array(label),
	updatedAt: z.string(),
});

const pr = z.object({
	number: z.number(),
	title: z.string(),
	url: z.string(),
	author: z.string(),
	branch: z.string(),
	headSha: z.string(),
	isDraft: z.boolean(),
	updatedAt: z.string(),
	ciState,
	hasRuns: z.boolean(),
});

/** Maximum number of open pull requests or issues that each list returns. */
export const LIST_LIMIT = 200;

export const listRpc = defineRpc({
	name: "github.list",
	input: z.object({ workspaceId: z.string().min(1), force: z.boolean() }),
	output: z.object({
		updatedAt: z.number(),
		repo: z.object({ nameWithOwner: z.string(), url: z.string() }).nullable(),
		repoError: z.string().nullable(),
		prs: z.array(pr),
		issues: z.array(issue),
		/** Open items in the repository; the lists stop at `LIST_LIMIT`. */
		prTotal: z.number().nullable(),
		issueTotal: z.number().nullable(),
		runsReadAt: z.number(),
		prError: z.string().nullable(),
		issueError: z.string().nullable(),
		/** Set when the workflow runs could not be read, so no CI state is known. */
		runError: z.string().nullable(),
	}),
});

export const detailRpc = defineRpc({
	name: "github.detail",
	input: z.object({
		workspaceId: z.string().min(1),
		kind: z.enum(["pr", "issue"]),
		number: z.number().int().positive(),
	}),
	output: z.object({
		title: z.string(),
		body: z.string(),
		author: z.string(),
		labels: z.array(label),
		pr: z
			.object({
				headRefName: z.string(),
				baseRefName: z.string(),
				additions: z.number(),
				deletions: z.number(),
				changedFiles: z.number(),
			})
			.nullable(),
	}),
});

export const ciRpc = defineRpc({
	name: "github.ci",
	input: z.object({
		workspaceId: z.string().min(1),
		headSha: z.string().min(1),
	}),
	output: z.object({
		updatedAt: z.number(),
		runsReadAt: z.number(),
		ciState,
		runs: z.array(
			run.extend({ jobs: z.array(job), jobsError: z.string().nullable() })
		),
	}),
});

export type CiState = z.infer<typeof ciState>;
export type Label = z.infer<typeof label>;
export type PullRequest = z.infer<typeof pr>;
export type Issue = z.infer<typeof issue>;
