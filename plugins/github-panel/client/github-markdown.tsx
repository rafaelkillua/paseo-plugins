import { useRpc } from "@getpaseo/plugin/client";
import { Markdown } from "@getpaseo/plugin/client/ui";
import { useQueries } from "@tanstack/react-query";
import {
	imageRpc,
	parseAttachment,
	parseRepositoryImage,
} from "../shared/github";
import {
	imageUrls,
	replaceImageUrls,
	toDisplayMarkdown,
} from "./display-markdown";
import type { CommentTarget } from "./query-keys";
import { githubImageKey } from "./query-keys";

/** A description or comment body as GitHub wrote it. */
export function GitHubMarkdown({
	body,
	target,
}: {
	body: string;
	target: CommentTarget;
}) {
	const readImage = useRpc(imageRpc);
	const { scope, repository, number } = target;
	const markdown = toDisplayMarkdown(body);
	// The app has no GitHub session, so the daemon reads private images.
	const urls = imageUrls(markdown).filter(
		(url) => parseAttachment(url) || parseRepositoryImage(url, repository)
	);
	const images = useQueries({
		queries: urls.map((url) => ({
			queryKey: githubImageKey(scope, repository, url),
			queryFn: () =>
				readImage({
					workspaceId: scope.workspaceId,
					repository,
					number,
					url,
				}),
		})),
	});
	const replacements = new Map(
		urls.flatMap((url, index) => {
			const dataUri = images[index]?.data?.dataUri;
			return dataUri ? [[url, dataUri] as const] : [];
		})
	);
	return <Markdown>{replaceImageUrls(markdown, replacements)}</Markdown>;
}
