import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
	UsageAccount,
	UsageBalance,
	UsageReport,
	UsageScope,
	UsageWindow,
} from "@getpaseo/plugin/server/usage";
import {
	balanceToneFromRemaining,
	hashAccountKey,
	toneFromUsedPct,
	unavailable,
	usedPctOf,
	windowFromUsedPct,
} from "@getpaseo/plugin/server/usage";
import { z } from "zod";

const CREDITS_URL = "https://ai-gateway.vercel.sh/v1/credits";
const TIMEOUT_MS = 15_000;
const PROVIDER = "vercel-ai-gateway";
/** Token Pass has a fixed 5-hour window. */
const FIVE_HOURS = 18_000;

export const inputSchema = z.strictObject({ agentDir: z.string() });

const authSchema = z.object({ [PROVIDER]: z.object({ key: z.string() }) });

const amount = z.string().nullish();
const creditsSchema = z.object({
	balance: amount,
	token_pass: z
		.object({
			granted: amount,
			remaining: amount,
			resets_at: z.string().nullish(),
			window: z
				.object({
					limit: amount,
					used: amount,
					resets_at: z.string().nullish(),
				})
				.nullish(),
		})
		.nullish(),
});

type Env = Record<string, string | undefined>;

function agentDirOf(env: Env): string {
	return env.PI_CODING_AGENT_DIR || join(env.HOME || homedir(), ".pi", "agent");
}

/** Same order as Pi: its auth.json first, then the environment. */
async function readKey(
	agentDir: string,
	env: Env
): Promise<string | undefined> {
	try {
		const auth: unknown = JSON.parse(
			await readFile(join(agentDir, "auth.json"), "utf8")
		);
		const key = authSchema.safeParse(auth).data?.[PROVIDER].key.trim();
		// Pi also accepts "$VAR" and "!command" here. This plugin does not run them.
		if (key && !(key.startsWith("$") || key.startsWith("!"))) {
			return key;
		}
	} catch {
		// No readable Pi login: the environment may still hold a key.
	}
	return env.AI_GATEWAY_API_KEY?.trim() || undefined;
}

export async function discover(scope: UsageScope): Promise<UsageAccount[]> {
	const isSession = scope.kind === "session";
	if (
		isSession &&
		!(scope.provider === "pi" && scope.model?.startsWith(`${PROVIDER}/`))
	) {
		return [];
	}
	const env = isSession ? scope.env : process.env;
	const agentDir = agentDirOf(env);
	const key = await readKey(agentDir, env);
	// fetch() runs with the daemon environment, so a session-only key cannot be reported.
	if (!key || key !== (await readKey(agentDir, process.env))) {
		return [];
	}
	return [
		{ key: hashAccountKey(agentDir), harness: "Pi", input: { agentDir } },
	];
}

/** Null when the gateway cannot read the value; Number(null) would read as 0. */
function toNumber(value: string | null | undefined): number | null {
	const parsed = value ? Number(value) : Number.NaN;
	return Number.isFinite(parsed) ? parsed : null;
}

function usageWindow(input: {
	id: string;
	label: string;
	shortLabel: string;
	used: number | null;
	limit: number | null;
	resetsAt: string | null | undefined;
	durationSeconds?: number;
}): UsageWindow {
	const usedPct = usedPctOf(input.used, input.limit);
	return windowFromUsedPct({
		id: input.id,
		label: input.label,
		shortLabel: input.shortLabel,
		utilizationPct: usedPct,
		resetsAt: input.resetsAt ?? null,
		durationSeconds: input.durationSeconds,
		summary: true,
		tone: toneFromUsedPct(usedPct),
	});
}

function dollars(
	id: string,
	label: string,
	shortLabel: string,
	remaining: number | null
): UsageBalance[] {
	if (remaining === null) {
		return [];
	}
	const tone = balanceToneFromRemaining(remaining);
	return [{ id, label, shortLabel, remaining, unit: "usd", tone }];
}

function toReport(credits: z.infer<typeof creditsSchema>): UsageReport {
	const balances = dollars(
		"credits",
		"Credits",
		"cr",
		toNumber(credits.balance)
	);
	const pass = credits.token_pass;
	if (!pass) {
		return { status: "available", windows: [], balances };
	}
	const granted = toNumber(pass.granted);
	const remaining = toNumber(pass.remaining);
	const windows = [
		usageWindow({
			id: "monthly",
			label: "Token Pass · Monthly",
			shortLabel: "mo",
			used: granted === null || remaining === null ? null : granted - remaining,
			limit: granted,
			resetsAt: pass.resets_at,
		}),
	];
	if (pass.window) {
		windows.unshift(
			usageWindow({
				id: "five_hour",
				label: "Token Pass · 5-hour",
				shortLabel: "5h",
				used: toNumber(pass.window.used),
				limit: toNumber(pass.window.limit),
				resetsAt: pass.window.resets_at,
				durationSeconds: FIVE_HOURS,
			})
		);
	}
	return {
		status: "available",
		planLabel: "Token Pass",
		windows,
		balances: [
			...dollars("token_pass", "Token Pass left", "pass", remaining),
			...balances,
		],
	};
}

export async function fetchUsage(value: unknown): Promise<UsageReport> {
	const { agentDir } = inputSchema.parse(value);
	const key = await readKey(agentDir, process.env);
	if (!key) {
		throw new Error("The Vercel AI Gateway key is no longer available");
	}
	const response = await fetch(CREDITS_URL, {
		headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
		redirect: "error",
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	if (response.status === 401 || response.status === 403) {
		return unavailable({ kind: "rejected", status: response.status });
	}
	if (!response.ok) {
		throw new Error(`Vercel AI Gateway returned ${response.status}`);
	}
	return toReport(creditsSchema.parse(await response.json()));
}
