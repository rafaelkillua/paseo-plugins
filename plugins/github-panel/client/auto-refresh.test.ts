import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutoRefresh } from "./auto-refresh";

beforeEach(() => {
	vi.useFakeTimers({ now: 1000 });
});

afterEach(() => {
	vi.useRealTimers();
});

/** A countdown whose first request has just settled. */
function started() {
	const refetch = vi.fn();
	const onSecondsLeft = vi.fn();
	const refresh = createAutoRefresh({ refetch, onSecondsLeft });
	refresh.update(Date.now(), false);
	const left = () => onSecondsLeft.mock.lastCall?.[0];
	return { refresh, refetch, left };
}

describe("auto-refresh", () => {
	it("counts down and refetches at zero", () => {
		const { refetch, left } = started();
		expect(left()).toBe(30);
		vi.advanceTimersByTime(1000);
		expect(left()).toBe(29);
		vi.advanceTimersByTime(28_000);
		expect(refetch).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1000);
		expect(left()).toBe(0);
		expect(refetch).toHaveBeenCalledTimes(1);
	});

	it("starts again after a failed refresh", () => {
		const { refresh, refetch, left } = started();
		vi.advanceTimersByTime(30_000);
		refresh.update(1000, true);
		// A failure settles the request with a new error time.
		refresh.update(Date.now(), false);
		expect(left()).toBe(30);
		vi.advanceTimersByTime(30_000);
		expect(refetch).toHaveBeenCalledTimes(2);
	});

	it("restarts the countdown after a manual refresh", () => {
		const { refresh, refetch, left } = started();
		vi.advanceTimersByTime(20_000);
		refresh.update(1000, true);
		refresh.update(Date.now(), false);
		expect(left()).toBe(30);
		vi.advanceTimersByTime(29_000);
		expect(refetch).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1000);
		expect(refetch).toHaveBeenCalledTimes(1);
	});

	it("does not call again while a request is slow", () => {
		const { refresh, refetch } = started();
		vi.advanceTimersByTime(30_000);
		vi.advanceTimersByTime(5000);
		refresh.update(1000, true);
		vi.advanceTimersByTime(120_000);
		expect(refetch).toHaveBeenCalledTimes(1);
	});

	it("does not refetch before a first request settles", () => {
		const refetch = vi.fn();
		createAutoRefresh({ refetch, onSecondsLeft: vi.fn() });
		vi.advanceTimersByTime(60_000);
		expect(refetch).not.toHaveBeenCalled();
	});

	it("clears the timer when stopped", () => {
		const { refresh, refetch } = started();
		refresh.stop();
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(60_000);
		expect(refetch).not.toHaveBeenCalled();
	});
});
