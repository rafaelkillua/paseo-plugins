import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discover, fetchUsage } from "./usage";

let agentDir: string;

beforeEach(() => {
	agentDir = mkdtempSync(join(tmpdir(), "vercel-usage-"));
	vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
	vi.stubEnv("AI_GATEWAY_API_KEY", "");
});

afterEach(() => {
	rmSync(agentDir, { recursive: true, force: true });
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
});

function login(key: string) {
	writeFileSync(
		join(agentDir, "auth.json"),
		JSON.stringify({ "vercel-ai-gateway": { type: "api_key", key } })
	);
}

function respond(body: unknown, status = 200) {
	const request = vi.fn(async () => Response.json(body, { status }));
	vi.stubGlobal("fetch", request);
	return request;
}

const session = (model: string, env: Record<string, string> = {}) =>
	({
		kind: "session",
		provider: "pi",
		model,
		env: { PI_CODING_AGENT_DIR: agentDir, ...env },
	}) as const;

describe("discover", () => {
	it("finds no account without a key", async () => {
		expect(await discover({ kind: "global" })).toEqual([]);
	});

	it("finds the Pi login without putting the key in the account", async () => {
		login("secret-key");
		const accounts = await discover({ kind: "global" });
		expect(accounts).toMatchObject([{ harness: "Pi", input: { agentDir } }]);
		expect(JSON.stringify(accounts)).not.toContain("secret-key");
	});

	it("uses the environment key when auth.json holds a command", async () => {
		login("!print-key");
		vi.stubEnv("AI_GATEWAY_API_KEY", "env-key");
		expect(await discover({ kind: "global" })).toHaveLength(1);
	});

	it("reports only sessions that run on a Vercel model", async () => {
		login("secret-key");
		expect(await discover(session("vercel-ai-gateway/x/y"))).toHaveLength(1);
		expect(await discover(session("anthropic/x"))).toEqual([]);
	});

	it("skips a session whose key the daemon cannot read", async () => {
		expect(
			await discover(
				session("vercel-ai-gateway/x/y", { AI_GATEWAY_API_KEY: "other" })
			)
		).toEqual([]);
	});
});

describe("fetchUsage", () => {
	beforeEach(() => login("secret-key"));

	it("reports both Token Pass windows and the balances", async () => {
		const request = respond({
			balance: "5",
			token_pass: {
				granted: "5",
				remaining: "4",
				resets_at: "2030-01-30T08:00:00.000Z",
				window: { limit: "1", used: "0.5", resets_at: null },
			},
		});
		expect(await fetchUsage({ agentDir })).toMatchObject({
			status: "available",
			windows: [
				{ id: "five_hour", usedPct: 50, resetsAt: null },
				{ id: "monthly", usedPct: 20, resetsAt: "2030-01-30T08:00:00.000Z" },
			],
			balances: [
				{ id: "token_pass", remaining: 4 },
				{ id: "credits", remaining: 5 },
			],
		});
		expect(request).toHaveBeenCalledWith(
			"https://ai-gateway.vercel.sh/v1/credits",
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: "Bearer secret-key",
				}),
			})
		);
	});

	it("keeps an unreadable amount unknown instead of zero", async () => {
		respond({ balance: null, token_pass: { granted: "5", remaining: null } });
		expect(await fetchUsage({ agentDir })).toMatchObject({
			windows: [{ id: "monthly", usedPct: null }],
			balances: [],
		});
	});

	it("reports only the balance without a Token Pass", async () => {
		respond({ balance: "2.5", token_pass: null });
		expect(await fetchUsage({ agentDir })).toMatchObject({
			windows: [],
			balances: [{ id: "credits", remaining: 2.5 }],
		});
	});

	it("reports a rejected key", async () => {
		respond({}, 401);
		expect(await fetchUsage({ agentDir })).toMatchObject({
			status: "unavailable",
			problem: { kind: "rejected", status: 401 },
		});
	});

	it("throws on a server error", async () => {
		respond({}, 500);
		await expect(fetchUsage({ agentDir })).rejects.toThrow("500");
	});
});
