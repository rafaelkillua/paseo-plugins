import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { detailRpc } from "../shared/github";
import type { CommentTarget } from "./query-keys";
import { githubDetailKey } from "./query-keys";

export function useDetailQuery(target: CommentTarget) {
	const detail = useRpc(detailRpc);
	return useQuery({
		queryKey: githubDetailKey(target),
		queryFn: () =>
			detail({
				workspaceId: target.scope.workspaceId,
				kind: target.kind,
				number: target.number,
			}),
		// Merging is offered from this read, so a cached one is never enough.
		refetchOnMount: "always",
	});
}
