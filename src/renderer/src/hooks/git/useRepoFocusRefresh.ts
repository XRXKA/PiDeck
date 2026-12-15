import { useCallback, useEffect, useRef, useState } from "react";

export const DEFAULT_REPO_REFRESH_THROTTLE_MS = 3000;

export function shouldThrottleRepoRefresh(lastScanAtMs: number, nowMs: number, throttleMs = DEFAULT_REPO_REFRESH_THROTTLE_MS): boolean {
	if (lastScanAtMs <= 0) return false;
	return nowMs - lastScanAtMs < throttleMs;
}

/**
 * 为仓库列表发现提供「窗口重新聚焦时节流自动重扫」与「显式点击刷新（带 loading 态）」组合能力。
 */
export function useRepoFocusRefresh(refreshFn: () => Promise<void> | void, enabled = true, throttleMs = DEFAULT_REPO_REFRESH_THROTTLE_MS) {
	const lastScanAtRef = useRef(0);
	const refreshFnRef = useRef(refreshFn);
	refreshFnRef.current = refreshFn;
	const [refreshing, setRefreshing] = useState(false);

	const markScanned = useCallback(() => {
		lastScanAtRef.current = Date.now();
	}, []);

	const manualRefresh = useCallback(async () => {
		lastScanAtRef.current = Date.now();
		setRefreshing(true);
		try {
			await refreshFnRef.current();
		} finally {
			setRefreshing(false);
		}
	}, []);

	useEffect(() => {
		if (!enabled || typeof window === "undefined") return;
		const triggerIfDue = () => {
			if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
			const now = Date.now();
			if (shouldThrottleRepoRefresh(lastScanAtRef.current, now, throttleMs)) return;
			lastScanAtRef.current = now;
			void refreshFnRef.current();
		};
		window.addEventListener("focus", triggerIfDue);
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", triggerIfDue);
		}
		return () => {
			window.removeEventListener("focus", triggerIfDue);
			if (typeof document !== "undefined") {
				document.removeEventListener("visibilitychange", triggerIfDue);
			}
		};
	}, [enabled, throttleMs]);

	return {
		refreshing,
		markScanned,
		manualRefresh,
	};
}
