import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
	addComment,
	deleteComment,
	editComment,
	editLabels,
	getCi,
	getComments,
	getCommits,
	getDetail,
	getDiff,
	getImage,
	getLabels,
	listGitHub,
	mergePullRequest,
	searchItems,
} from "./server/github";
import {
	addCommentRpc,
	ciRpc,
	commentsRpc,
	commitsRpc,
	deleteCommentRpc,
	detailRpc,
	diffRpc,
	editCommentRpc,
	editLabelsRpc,
	imageRpc,
	labelsRpc,
	listRpc,
	mergeRpc,
	searchRpc,
} from "./shared/github";

export default function contribute(server: PluginServerContext) {
	server.handle(listRpc, listGitHub);
	server.handle(searchRpc, searchItems);
	server.handle(labelsRpc, getLabels);
	server.handle(editLabelsRpc, editLabels);
	server.handle(detailRpc, getDetail);
	server.handle(ciRpc, getCi);
	server.handle(diffRpc, getDiff);
	server.handle(commitsRpc, getCommits);
	server.handle(imageRpc, getImage);
	server.handle(commentsRpc, getComments);
	server.handle(addCommentRpc, addComment);
	server.handle(editCommentRpc, editComment);
	server.handle(deleteCommentRpc, deleteComment);
	server.handle(mergeRpc, mergePullRequest);
	return () => {
		// Nothing to dispose.
	};
}
