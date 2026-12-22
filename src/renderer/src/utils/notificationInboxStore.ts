/**
 * 应用内通知收件箱（左下角「通知」面板的数据源，纯模块，无 React/DOM 依赖，可单测）。
 *
 * 所有通过 `showNotice` 发出的消息（会话等待确认、任务完成、警告/错误、扩展提示等）
 * 统一写入本收件箱，不再在窗口右上角弹出浮层 toast；
 * 同时保留 `actions` 回调与稳定 id 去重语义，并在 `dismissNotice(id)` 时移除对应项。
 */
import { NOTICE_HISTORY_MAX_ENTRIES, type NoticeHistoryKind } from "../../../shared/types/noticeHistory";
import type { NoticeActions } from "./notice";

export type NotificationInboxItem = {
	id: string;
	timestamp: number;
	kind: NoticeHistoryKind;
	title: string;
	description?: string;
	duration: number;
	actions?: NoticeActions;
	read: boolean;
};

let items: NotificationInboxItem[] = [];
const listeners = new Set<() => void>();
let snapshot: readonly NotificationInboxItem[] = Object.freeze([]);
let unreadCount = 0;

function publish() {
	snapshot = Object.freeze(items.slice());
	let unread = 0;
	for (const item of items) {
		if (!item.read) unread += 1;
	}
	unreadCount = unread;
	for (const listener of listeners) listener();
}

function enforceCap() {
	if (items.length <= NOTICE_HISTORY_MAX_ENTRIES) return;
	// 优先淘汰最旧的已读消息，避免瞬态提示顶掉未读的重要通知（如等待确认）。
	while (items.length > NOTICE_HISTORY_MAX_ENTRIES) {
		let removeIdx = -1;
		for (let i = items.length - 1; i >= 0; i -= 1) {
			if (items[i].read) {
				removeIdx = i;
				break;
			}
		}
		if (removeIdx === -1) removeIdx = items.length - 1;
		items.splice(removeIdx, 1);
	}
}

/** 写入或更新一条通知（按 id 去重并置为最新未读）。 */
export function pushInboxNotice(input: Omit<NotificationInboxItem, "read">): void {
	const existingIdx = items.findIndex((item) => item.id === input.id);
	const nextItem: NotificationInboxItem = { ...input, read: false };
	if (existingIdx >= 0) {
		items.splice(existingIdx, 1);
	}
	items.unshift(nextItem);
	enforceCap();
	publish();
}

/** 移除一条通知（例如会话 Ask 已被回答/取消，或用户手动移除）。 */
export function dismissInboxNotice(id: string | number): void {
	const key = String(id);
	const next = items.filter((item) => item.id !== key);
	if (next.length === items.length) return;
	items = next;
	publish();
}

export function markInboxNoticeRead(id: string): void {
	const idx = items.findIndex((item) => item.id === id);
	if (idx < 0 || items[idx].read) return;
	items = items.slice();
	items[idx] = { ...items[idx], read: true };
	publish();
}

export function markAllInboxNoticesRead(): void {
	if (unreadCount === 0) return;
	items = items.map((item) => (item.read ? item : { ...item, read: true }));
	publish();
}

export function clearInboxNotices(): void {
	if (items.length === 0) return;
	items = [];
	publish();
}

export function getInboxSnapshot(): readonly NotificationInboxItem[] {
	return snapshot;
}

export function getInboxUnreadCount(): number {
	return unreadCount;
}

export function subscribeInbox(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
