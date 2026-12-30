import type { PluginServerContext } from "@getpaseo/plugin/server";
import { discover, fetchUsage, inputSchema } from "./server/usage";

export default function contribute(server: PluginServerContext) {
	server.registerUsageSource({
		id: "vercel-token-pass",
		label: "Vercel AI Gateway",
		icon: "assets/icon.svg",
		input: inputSchema,
		discover,
		fetch: fetchUsage,
	});
	return () => {
		// Nothing to release: the source holds no timers or sockets.
	};
}
