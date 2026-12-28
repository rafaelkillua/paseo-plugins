import { useEffect, useRef, useState } from "react";

export const CI_REFRESH_SECONDS = 30;

interface AutoRefreshOptions {
	onSecondsLeft: (seconds: number) => void;
	refetch: () => unknown;
}

/** Counts down from the last settled request and calls `refetch` once at zero. */
export function createAutoRefresh({
	refetch,
	onSecondsLeft,
}: AutoRefreshOptions) {
	let settledAt = 0;
	let isFetching = true;
	let requestedFor = 0;
	const tick = () => {
		const left = Math.min(
			CI_REFRESH_SECONDS,
			Math.max(
				0,
				Math.ceil((settledAt - Date.now()) / 1000) + CI_REFRESH_SECONDS
			)
		);
		onSecondsLeft(left);
		if (
			left === 0 &&
			settledAt > 0 &&
			!isFetching &&
			requestedFor !== settledAt
		) {
			requestedFor = settledAt;
			refetch();
		}
	};
	const timer = setInterval(tick, 1000);
	return {
		update(nextSettledAt: number, nextIsFetching: boolean) {
			settledAt = nextSettledAt;
			isFetching = nextIsFetching;
			tick();
		},
		stop() {
			clearInterval(timer);
		},
	};
}

/** Refreshes while mounted and returns the seconds left. */
export function useAutoRefresh(
	settledAt: number,
	isFetching: boolean,
	refetch: () => unknown
): number {
	const [left, setLeft] = useState(CI_REFRESH_SECONDS);
	const latestRefetch = useRef(refetch);
	latestRefetch.current = refetch;
	const controller = useRef<ReturnType<typeof createAutoRefresh> | null>(null);
	useEffect(() => {
		const created = createAutoRefresh({
			refetch: () => latestRefetch.current(),
			onSecondsLeft: setLeft,
		});
		controller.current = created;
		return created.stop;
	}, []);
	useEffect(() => {
		controller.current?.update(settledAt, isFetching);
	}, [settledAt, isFetching]);
	return left;
}
