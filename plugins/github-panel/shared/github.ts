import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const ciState = z.enum(["passed", "running", "failed", "skipped", "none"]);
const kind = z.enum(["pr", "issue"]);
const label = z.object({ name: z.string(), color: z.string() });
/** A full git object id (SHA-1 or SHA-256). */
export const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/iu;
const mergeMethod = z.enum(["merge", "squash", "rebase"]);
const mergeInfo = z.object({
	state: z.enum(["OPEN", "CLOSED", "MERGED"]),
	isDraft: z.boolean(),
	/** `true` when GitHub reports merge conflicts; unknown counts as none. */
	hasConflicts: z.boolean(),
	/** Head commit that a merge is allowed to include. */
	headSha: z.string(),
	viewerCanMerge: z.boolean(),
	/** Methods the repository allows, the viewer's default first. */
	methods: z.array(mergeMethod),
});

/** Identifies a GitHub repository across hosts and owners. */
export const repositoryRef = z.object({
	hostname: z.string().min(1),
	nameWithOwner: z.string().min(1),
});

export function repositoryKey(repository: {
	hostname: string;
	nameWithOwner: string;
}): string {
	return `${repository.hostname.toLowerCase()}/${repository.nameWithOwner.toLowerCase()}`;
}

const IMAGE_EXTENSION = /\.(?<extension>png|jpe?g|gif|webp)$/iu;

const ATTACHMENT =
	/^https:\/\/github\.com\/user-attachments\/assets\/(?<id>[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/u;

/** The asset id of a file dragged into a github.com text box, or null. */
export function parseAttachment(url: string): string | null {
	return ATTACHMENT.exec(url)?.groups?.id ?? null;
}

/**
 * Reads a URL of an image file stored in `repository`, or null for any other
 * URL. A ref that contains a slash is not supported.
 */
export function parseRepositoryImage(
	url: string,
	repository: { hostname: string; nameWithOwner: string }
): { path: string; ref: string; extension: string } | null {
	let parsed: URL;
	let segments: string[];
	try {
		parsed = new URL(url);
		segments = parsed.pathname.split("/").slice(1).map(decodeURIComponent);
	} catch {
		return null;
	}
	const host = parsed.hostname.toLowerCase();
	const repositoryHost = repository.hostname.toLowerCase();
	const [owner, name, ...rest] = segments;
	if (
		`${owner}/${name}`.toLowerCase() !== repository.nameWithOwner.toLowerCase()
	) {
		return null;
	}
	const isRaw =
		host === "raw.githubusercontent.com" && repositoryHost === "github.com";
	if (!isRaw) {
		const view = rest.shift();
		if (host !== repositoryHost || (view !== "blob" && view !== "raw")) {
			return null;
		}
	}
	const [ref, ...file] = rest;
	const extension = IMAGE_EXTENSION.exec(file.at(-1) ?? "")?.groups?.extension;
	if (parsed.protocol !== "https:" || !ref || !extension) {
		return null;
	}
	return { path: file.join("/"), ref, extension: extension.toLowerCase() };
}

const comment = z.object({
	id: z.string(),
	databaseId: z.number().int().positive(),
	author: z.string(),
	body: z.string(),
	/** Full body sent to the editor when the display body was truncated. */
	editBody: z.string().nullable(),
	createdAt: z.string(),
	url: z.string(),
	isMinimized: z.boolean(),
	minimizedReason: z.string().nullable(),
	canEdit: z.boolean(),
	canDelete: z.boolean(),
});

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

const itemState = z.enum(["open", "closed", "merged"]);

const issue = z.object({
	number: z.number(),
	state: itemState,
	title: z.string(),
	url: z.string(),
	author: z.string(),
	labels: z.array(label),
	updatedAt: z.string(),
});

const pr = z.object({
	number: z.number(),
	state: itemState,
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

/** Maximum number of pull requests or issues that each list returns. */
export const LIST_LIMIT = 200;

/** Maximum number of conversation comments that the detail dialog reads. */
export const COMMENT_LIMIT = 100;

/** Maximum number of commits that the pull request commits view reads. */
export const MAX_PR_COMMITS = 250;

/** Maximum number of files that the pull request diff view reads. */
export const MAX_DIFF_FILES = 100;

/** Maximum number of patch lines returned per file in the diff view. */
export const MAX_DIFF_LINES = 500;

/** GitHub's maximum comment length in characters. */
export const MAX_COMMENT_CHARS = 65_536;

export const listRpc = defineRpc({
	name: "github.list",
	input: z.object({ workspaceId: z.string().min(1), force: z.boolean() }),
	output: z.object({
		updatedAt: z.number(),
		repo: z
			.object({
				hostname: z.string(),
				nameWithOwner: z.string(),
				url: z.string(),
			})
			.nullable(),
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

/** Maximum repository labels offered, or changes submitted in one edit. */
export const LABEL_LIMIT = 200;

/** Maximum length of the text filter. */
export const MAX_FILTER_TEXT = 200;

/** Maximum length of the author and assignee filters. */
export const MAX_FILTER_USER = 100;

/** Maximum number of labels in one filter. */
export const MAX_FILTER_LABELS = 10;

const listFilter = z.object({
	/** `closed` leaves merged pull requests out. `merged` is for pull requests only. */
	state: z.enum([...itemState.options, "all"]),
	/** Plain words, all of which must match. Search qualifiers are not interpreted. */
	text: z.string().max(MAX_FILTER_TEXT),
	/** An item must have every label. */
	labels: z.array(z.string().min(1)).max(MAX_FILTER_LABELS),
	/** A login, or `@me`. Empty means anyone. */
	author: z.string().max(MAX_FILTER_USER),
	assignee: z.string().max(MAX_FILTER_USER),
});

/** Reads one list with a filter, over the whole repository. */
export const searchRpc = defineRpc({
	name: "github.search",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
		kind,
		filter: listFilter,
	}),
	output: z.object({
		/** Empty when the search is for issues. */
		prs: z.array(pr),
		/** Empty when the search is for pull requests. */
		issues: z.array(issue),
		runsReadAt: z.number(),
		/** Set when the workflow runs could not be read, so no CI state is known. */
		runError: z.string().nullable(),
	}),
});

export const labelsRpc = defineRpc({
	name: "github.labels",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
	}),
	output: z.object({ labels: z.array(label) }),
});

// Count Unicode characters, excluding control characters and unpaired surrogates.
const labelName = z
	.string()
	.regex(/^[^\p{Cc}\p{Cs}]{1,50}$/u)
	.refine((name) => name.trim().length > 0);

export const editLabelsRpc = defineRpc({
	name: "github.labels.edit",
	input: z
		.object({
			workspaceId: z.string().min(1),
			repository: repositoryRef,
			number: z.number().int().positive(),
			add: z.array(labelName).max(LABEL_LIMIT),
			// Dot segments in a DELETE path can target a different endpoint.
			remove: z
				.array(labelName.refine((name) => name !== "." && name !== ".."))
				.max(LABEL_LIMIT),
		})
		.refine(({ add, remove }) => {
			const count = add.length + remove.length;
			if (count === 0 || count > LABEL_LIMIT) {
				return false;
			}
			const names = new Set(
				[...add, ...remove].map((name) => name.toLowerCase())
			);
			return names.size === count;
		}, "Choose distinct labels to add or remove."),
	output: z.object({ ok: z.literal(true) }),
});

const itemRef = z.object({
	workspaceId: z.string().min(1),
	kind,
	number: z.number().int().positive(),
});

export const detailRpc = defineRpc({
	name: "github.detail",
	input: itemRef,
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
				/** `null` when the merge settings could not be read. */
				merge: mergeInfo.nullable(),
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

export const commentsRpc = defineRpc({
	name: "github.comments",
	input: itemRef,
	output: z.object({ comments: z.array(comment) }),
});

export const imageRpc = defineRpc({
	name: "github.image",
	input: z.object({
		workspaceId: z.string(),
		repository: repositoryRef,
		/** The issue or pull request that shows the image. */
		number: z.number().int().positive(),
		url: z.string(),
	}),
	/** Null when the file is not an image that can be shown. */
	output: z.object({ dataUri: z.string().nullable() }),
});

export const addCommentRpc = defineRpc({
	name: "github.comment",
	input: itemRef.extend({
		repository: repositoryRef,
		body: z.string().min(1).max(MAX_COMMENT_CHARS),
	}),
	output: z.object({ url: z.string() }),
});

export const editCommentRpc = defineRpc({
	name: "github.comment.edit",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
		commentId: z.number().int().positive(),
		body: z.string().min(1).max(MAX_COMMENT_CHARS),
	}),
	output: z.object({ url: z.string() }),
});

export const deleteCommentRpc = defineRpc({
	name: "github.comment.delete",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
		commentId: z.number().int().positive(),
	}),
	output: z.object({}),
});

export const mergeRpc = defineRpc({
	name: "github.merge",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
		number: z.number().int().positive(),
		headSha: z.string().regex(COMMIT_SHA_PATTERN),
		/** Base branch shown in the confirmation; the merge is refused if it moved. */
		baseRefName: z.string().min(1),
		method: mergeMethod,
	}),
	output: z.object({}),
});

const diffFileStatus = z.enum([
	"added",
	"removed",
	"modified",
	"renamed",
	"copied",
	"changed",
	"unchanged",
]);

const diffFile = z.object({
	filename: z.string(),
	previousFilename: z.string().nullable(),
	status: diffFileStatus,
	additions: z.number(),
	deletions: z.number(),
	patch: z.string().nullable(),
	patchCut: z.boolean(),
	url: z.string(),
});

export const diffRpc = defineRpc({
	name: "github.diff",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
		number: z.number().int().positive(),
		headSha: z.string().regex(COMMIT_SHA_PATTERN),
	}),
	output: z.object({
		files: z.array(diffFile),
		totalFiles: z.number(),
		additions: z.number(),
		deletions: z.number(),
		filesCut: z.boolean(),
		url: z.string(),
	}),
});

const prCommit = z.object({
	sha: z.string(),
	/** First line of the commit message. */
	title: z.string(),
	author: z.string(),
	date: z.string(),
	url: z.string(),
});

export const commitsRpc = defineRpc({
	name: "github.commits",
	input: z.object({
		workspaceId: z.string().min(1),
		repository: repositoryRef,
		number: z.number().int().positive(),
		headSha: z.string().regex(COMMIT_SHA_PATTERN),
	}),
	output: z.object({
		commits: z.array(prCommit),
		/** Whether the pull request has more commits than the view reads. */
		commitsCut: z.boolean(),
		url: z.string(),
	}),
});

export type DiffFileStatus = z.infer<typeof diffFileStatus>;
export type DiffFile = z.infer<typeof diffFile>;
export type PullRequestCommit = z.infer<typeof prCommit>;
export type MergeMethod = z.infer<typeof mergeMethod>;
export type MergeInfo = z.infer<typeof mergeInfo>;
export type ItemState = z.infer<typeof itemState>;
export type ListFilter = z.infer<typeof listFilter>;
export type Kind = z.infer<typeof kind>;
export type Comment = z.infer<typeof comment>;
export type RepositoryRef = z.infer<typeof repositoryRef>;
export type CiState = z.infer<typeof ciState>;
export type Label = z.infer<typeof label>;
export type PullRequest = z.infer<typeof pr>;
export type Issue = z.infer<typeof issue>;
