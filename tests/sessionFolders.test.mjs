import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { SessionFolderStore } = loadTsCommonJs("src/main/sessions/SessionFolderStore.ts");
const { SESSION_FOLDER_MAX_DEPTH } = loadTsCommonJs("src/shared/types/sessionFolders.ts");
const { buildProjectFolderTree, collectFolderedSessionIds, findSessionFolderId, flattenFolderOptions, isSessionDragEvent, orderFolderSessionIds, resolveDroppedSessionId, shouldHideFolderedSession } = loadTsCommonJs("src/renderer/src/components/sidebar/sessionFoldersModel.ts");
const { SESSION_TAB_DRAG_MIME } = loadTsCommonJs("src/renderer/src/utils/sessionSplitEdge.ts");

async function withTempFile(fn) {
	const dir = await mkdtemp(join(tmpdir(), "pideck-session-folders-"));
	try {
		await fn(join(dir, "session-folders.json"));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test("SessionFolderStore supports nested CRUD, single membership, and non-destructive delete", async () => {
	await withTempFile(async (filePath) => {
		const store = new SessionFolderStore(filePath);
		let changes = 0;
		store.onChanged(() => {
			changes += 1;
		});
		await store.load();

		await store.create({ projectId: "p1", name: "Backend", sessionId: "s1" });
		const root = store.list()[0];
		assert.equal(root.name, "Backend");
		assert.deepEqual(plain(root.sessionIds), ["s1"]);

		// Creating a subfolder with s1 moves s1 out of root into the subfolder.
		await store.create({ projectId: "p1", parentId: root.id, name: "Perf", sessionId: "s1" });
		let list = store.list();
		const sub = list.find((f) => f.name === "Perf");
		assert.ok(sub);
		assert.equal(sub.parentId, root.id);
		assert.deepEqual(plain(list.find((f) => f.id === root.id).sessionIds), []);
		assert.deepEqual(plain(sub.sessionIds), ["s1"]);

		// Move s2 into root, then rename root.
		await store.moveSession({ projectId: "p1", sessionId: "s2", folderId: root.id });
		await store.rename({ folderId: root.id, name: "Server" });
		assert.equal(store.list().find((f) => f.id === root.id).name, "Server");

		// Cross-project parent rejected.
		await assert.rejects(() => store.create({ projectId: "p2", parentId: root.id, name: "Bad" }), /parent-not-found/);

		// Deleting root promotes sub to root level and leaves s2 unassigned (not deleted).
		await store.delete(root.id);
		list = store.list();
		assert.equal(list.length, 1);
		assert.equal(list[0].id, sub.id);
		assert.equal(list[0].parentId, null);
		assert.deepEqual(plain(list[0].sessionIds), ["s1"]);

		// Move s1 out to root (null).
		await store.moveSession({ projectId: "p1", sessionId: "s1", folderId: null });
		assert.deepEqual(plain(store.list()[0].sessionIds), []);
		assert.ok(changes >= 5);

		// Reload persistence check (also emits change when non-empty to prevent cold-start race).
		const reloaded = new SessionFolderStore(filePath);
		let loadChanges = 0;
		reloaded.onChanged(() => {
			loadChanges += 1;
		});
		await reloaded.load();
		assert.equal(loadChanges, 1);
		assert.equal(reloaded.list().length, 1);
		assert.equal(reloaded.list()[0].name, "Perf");
	});
});

test("SessionFolderStore enforces max depth and repairs cycles/duplicates on load", async () => {
	await withTempFile(async (filePath) => {
		const store = new SessionFolderStore(filePath);
		await store.load();
		let parentId = null;
		for (let depth = 1; depth <= SESSION_FOLDER_MAX_DEPTH; depth += 1) {
			const created = await store.create({ projectId: "p1", parentId, name: `D${depth}` });
			parentId = created[created.length - 1].id;
		}
		await assert.rejects(() => store.create({ projectId: "p1", parentId, name: "TooDeep" }), /max-depth/);

		// Corrupt file with cycle + duplicate session assignment + cross-project parent.
		await writeFile(
			filePath,
			JSON.stringify({
				version: 1,
				folders: [
					{ id: "a", projectId: "p1", parentId: "b", name: "A", createdAt: 1, sessionIds: ["s1", "s1"] },
					{ id: "b", projectId: "p1", parentId: "a", name: "B", createdAt: 2, sessionIds: ["s1", "s2"] },
					{ id: "c", projectId: "p2", parentId: "a", name: "C", createdAt: 3, sessionIds: ["s1"] },
				],
			}),
			"utf8",
		);
		const repaired = new SessionFolderStore(filePath);
		await repaired.load();
		const byId = new Map(repaired.list().map((f) => [f.id, f]));
		// Breaking a's parent link resolves the a<->b cycle into a valid forest (a root, b under a).
		assert.equal(byId.get("a").parentId, null);
		assert.equal(byId.get("b").parentId, "a");
		assert.equal(byId.get("c").parentId, null);
		assert.deepEqual(plain(byId.get("a").sessionIds), ["s1"]);
		assert.deepEqual(plain(byId.get("b").sessionIds), ["s2"]);
		assert.deepEqual(plain(byId.get("c").sessionIds), ["s1"]);
	});
});

test("sessionFoldersModel builds nested tree, hides foldered sessions only without search, and flattens options", () => {
	const folders = [
		{ id: "r1", projectId: "p1", parentId: null, name: "Backend", createdAt: 1, sessionIds: ["s1", "dead"] },
		{ id: "c1", projectId: "p1", parentId: "r1", name: "Perf", createdAt: 2, sessionIds: ["s2"] },
		{ id: "other", projectId: "p2", parentId: null, name: "Other", createdAt: 3, sessionIds: ["s9"] },
	];
	const available = new Set(["s1", "s2", "s3"]);
	const tree = buildProjectFolderTree(folders, "p1", available);
	assert.equal(tree.length, 1);
	assert.equal(tree[0].totalSessionCount, 2);
	assert.deepEqual(plain(tree[0].directSessionIds), ["s1"]);
	assert.deepEqual(plain(tree[0].children[0].directSessionIds), ["s2"]);
	assert.deepEqual([...tree[0].subtreeSessionIds].sort(), ["s1", "s2"]);

	const folderedIds = collectFolderedSessionIds(tree);
	assert.equal(folderedIds.has("dead"), false);
	assert.equal(shouldHideFolderedSession("s1", folderedIds, ""), true);
	assert.equal(shouldHideFolderedSession("s2", folderedIds, "  "), true);
	assert.equal(shouldHideFolderedSession("s2", folderedIds, "perf"), false);
	assert.equal(shouldHideFolderedSession("s3", folderedIds, ""), false);

	// Search matching nested session keeps ancestor chain only.
	const filtered = buildProjectFolderTree(folders, "p1", available, { matchedSessionIds: new Set(["s2"]), searchQuery: "latency" });
	assert.equal(filtered.length, 1);
	assert.deepEqual(plain(filtered[0].directSessionIds), []);
	assert.deepEqual(plain(filtered[0].children[0].directSessionIds), ["s2"]);

	assert.equal(findSessionFolderId(folders, "p1", "s2"), "c1");
	assert.equal(findSessionFolderId(folders, "p1", "s3"), null);
	assert.deepEqual(plain(flattenFolderOptions(folders, "p1")), [
		{ id: "r1", name: "Backend", depth: 1, pathLabel: "Backend" },
		{ id: "c1", name: "Perf", depth: 2, pathLabel: "Backend / Perf" },
	]);

	// Drag-and-drop helpers: only accept session drag MIME and session ids belonging to the project.
	assert.equal(isSessionDragEvent({ types: [SESSION_TAB_DRAG_MIME, "text/plain"] }), true);
	assert.equal(isSessionDragEvent({ types: ["text/plain"] }), false);
	assert.equal(isSessionDragEvent(null), false);
	const validIds = new Set(["s1", "s2"]);
	assert.equal(resolveDroppedSessionId({ getData: (t) => (t === SESSION_TAB_DRAG_MIME ? "s2" : "") }, validIds), "s2");
	assert.equal(resolveDroppedSessionId({ getData: (t) => (t === "text/plain" ? "s1" : "") }, validIds), "s1");
	assert.equal(resolveDroppedSessionId({ getData: (t) => (t === SESSION_TAB_DRAG_MIME ? "foreign" : "") }, validIds), null);

	// Folder sessions follow active sort ranking (drafts first, then sorted rank order).
	assert.deepEqual(
		plain(
			orderFolderSessionIds(
				["s-old", "s-mid", "s-new", "d-1"],
				new Map([
					["s-new", 0],
					["s-mid", 1],
					["s-old", 2],
				]),
				new Map([["d-1", 0]]),
			),
		),
		["d-1", "s-new", "s-mid", "s-old"],
	);
});

test("SessionFolderStore inheritSession migrates membership on edit/resend fork and branch fork", async () => {
	await withTempFile(async (filePath) => {
		const store = new SessionFolderStore(filePath);
		await store.load();
		await store.create({ projectId: "p1", name: "OSPF", sessionId: "old-1" });
		await store.moveSession({ projectId: "p1", sessionId: "keep-2", folderId: store.list()[0].id });

		// Tail edit/resend (replaceSource=true): replaces old-1 in place without losing position.
		assert.equal(await store.inheritSession({ sourceSessionId: "old-1", targetSessionId: "new-1", replaceSource: true }), true);
		assert.deepEqual(plain(store.list()[0].sessionIds), ["new-1", "keep-2"]);

		// Branch edit/resend (replaceSource=false): keeps source and places forked target next to it.
		assert.equal(await store.inheritSession({ sourceSessionId: "new-1", targetSessionId: "branch-1", replaceSource: false }), true);
		assert.deepEqual(plain(store.list()[0].sessionIds), ["new-1", "branch-1", "keep-2"]);

		// Source not in any folder -> no-op returning false.
		assert.equal(await store.inheritSession({ sourceSessionId: "unassigned", targetSessionId: "new-x", replaceSource: true }), false);
		assert.deepEqual(plain(store.list()[0].sessionIds), ["new-1", "branch-1", "keep-2"]);

		// Target already in another folder in same project -> deduplicated (single membership).
		await store.create({ projectId: "p1", name: "Other", sessionId: "branch-1" });
		assert.equal(await store.inheritSession({ sourceSessionId: "new-1", targetSessionId: "branch-1", replaceSource: false }), true);
		const byName = new Map(store.list().map((f) => [f.name, plain(f.sessionIds)]));
		assert.deepEqual(byName.get("OSPF"), ["new-1", "branch-1", "keep-2"]);
		assert.deepEqual(byName.get("Other"), []);
	});
});
