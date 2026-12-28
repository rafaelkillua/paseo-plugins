import type { PluginServerContext } from "@getpaseo/plugin/server";
import { getCi, getDetail, listGitHub } from "./server/github";
import { ciRpc, detailRpc, listRpc } from "./shared/github";

export default function contribute(server: PluginServerContext) {
	server.handle(listRpc, listGitHub);
	server.handle(detailRpc, getDetail);
	server.handle(ciRpc, getCi);
	return () => {
		// Nothing to dispose.
	};
}
