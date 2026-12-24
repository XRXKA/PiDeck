/**
 * 停驻会话视图轻量快照（借鉴 Winc `winc-editor/src/document/parked.rs`）。
 *
 * 只保存纯数值 `{ scrollTop, wasAtBottom, savedAt }`，绝不持有 DOM 节点引用：
 * - 单栏保活超出 `SOLO_PANE_KEEP_ALIVE`（6 个）或后续卸载后台 DOM 树时，
 *   仍可无痛恢复用户的阅读位置；
 * - 固定 LRU 上限（默认 64），避免长期使用无限增长；
 * - 关闭的 Tab（不在 openTabIds 内）随 prune 释放。
 */

export const PARKED_SCROLL_LIMIT = 64;
const AT_BOTTOM_THRESHOLD_PX = 24;

export type ParkedScrollSnapshot = {
	scrollTop: number;
	wasAtBottom: boolean;
	savedAt: number;
};

export type ScrollMetrics = {
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
};

/** 从滚动容器几何数据提取轻量快照；无有效内容高度时返回 null。 */
export function computeParkedScrollSnapshot(metrics: ScrollMetrics, now = Date.now()): ParkedScrollSnapshot | null {
	if (!Number.isFinite(metrics.scrollTop) || !Number.isFinite(metrics.scrollHeight) || !Number.isFinite(metrics.clientHeight)) {
		return null;
	}
	if (metrics.clientHeight <= 0 || metrics.scrollHeight <= 0) return null;
	const scrollTop = Math.max(0, metrics.scrollTop);
	const distanceToBottom = metrics.scrollHeight - scrollTop - metrics.clientHeight;
	return {
		scrollTop,
		wasAtBottom: distanceToBottom <= AT_BOTTOM_THRESHOLD_PX,
		savedAt: now,
	};
}

export function createParkedScrollStore(limit = PARKED_SCROLL_LIMIT) {
	const map = new Map<string, ParkedScrollSnapshot>();
	const cap = Math.max(1, Math.floor(limit));

	return {
		save(sessionId: string, snapshot: ParkedScrollSnapshot): void {
			if (!sessionId) return;
			if (map.has(sessionId)) map.delete(sessionId);
			map.set(sessionId, snapshot);
			while (map.size > cap) {
				const oldestKey = map.keys().next().value;
				if (oldestKey === undefined) break;
				map.delete(oldestKey);
			}
		},
		get(sessionId: string): ParkedScrollSnapshot | undefined {
			const entry = map.get(sessionId);
			if (!entry) return undefined;
			// Refresh LRU recency.
			map.delete(sessionId);
			map.set(sessionId, entry);
			return entry;
		},
		delete(sessionId: string): void {
			map.delete(sessionId);
		},
		prune(keepIds: ReadonlySet<string>): void {
			for (const id of [...map.keys()]) {
				if (!keepIds.has(id)) map.delete(id);
			}
		},
		size(): number {
			return map.size;
		},
	};
}

export const parkedPaneScrollStore = createParkedScrollStore();
