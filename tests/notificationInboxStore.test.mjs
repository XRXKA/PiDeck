import assert from "node:assert/strict";
import test from "node:test";
import { createTsSandbox } from "./helpers/createTsSandbox.mjs";

function loadStore() {
	return createTsSandbox()("src/renderer/src/utils/notificationInboxStore.ts");
}

test("pushInboxNotice stores newest first, deduplicates by id, and preserves actions", () => {
	const store = loadStore();
	const clicked = [];
	store.pushInboxNotice({ id: "a", timestamp: 1, kind: "info", title: "任务完成", duration: 3000 });
	store.pushInboxNotice({
		id: "ask-1",
		timestamp: 2,
		kind: "question",
		title: "会话等待确认",
		duration: Number.POSITIVE_INFINITY,
		actions: { action: { label: "前往会话", onClick: () => clicked.push("ask-1") } },
	});
	assert.equal(store.getInboxUnreadCount(), 2);
	assert.deepEqual(
		Array.from(store.getInboxSnapshot(), (x) => x.id),
		["ask-1", "a"],
	);
	store.getInboxSnapshot()[0].actions.action.onClick();
	assert.deepEqual(clicked, ["ask-1"]);

	// Mark read then update same id -> moves to front & becomes unread again
	store.markInboxNoticeRead("a");
	assert.equal(store.getInboxUnreadCount(), 1);
	store.pushInboxNotice({ id: "a", timestamp: 3, kind: "warning", title: "任务已更新", duration: 3000 });
	assert.equal(store.getInboxSnapshot().length, 2);
	assert.equal(store.getInboxSnapshot()[0].id, "a");
	assert.equal(store.getInboxUnreadCount(), 2);
});

test("dismiss, markAllRead, and clear update snapshot and unread count cleanly", () => {
	const store = loadStore();
	let notifications = 0;
	const unsub = store.subscribeInbox(() => {
		notifications += 1;
	});
	store.pushInboxNotice({ id: "1", timestamp: 1, kind: "question", title: "等待回答", duration: Number.POSITIVE_INFINITY });
	store.pushInboxNotice({ id: "2", timestamp: 2, kind: "info", title: "已完成", duration: 4000 });
	assert.equal(notifications, 2);

	store.dismissInboxNotice("1");
	assert.equal(store.getInboxSnapshot().length, 1);
	assert.equal(store.getInboxUnreadCount(), 1);

	store.markAllInboxNoticesRead();
	assert.equal(store.getInboxUnreadCount(), 0);

	store.clearInboxNotices();
	assert.equal(store.getInboxSnapshot().length, 0);
	unsub();
	store.pushInboxNotice({ id: "3", timestamp: 3, kind: "info", title: "新消息", duration: 4000 });
	assert.equal(notifications, 5);
});
