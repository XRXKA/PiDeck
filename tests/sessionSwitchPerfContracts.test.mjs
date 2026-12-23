import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { SessionHistoryReader } = loadTsCommonJs("src/main/pi/SessionHistoryReader.ts");
const { createSessionPaneHotStore, EMPTY_QUEUED_PROMPTS } = loadTsCommonJs("src/renderer/src/components/session/SessionPaneServices.tsx");
const { shouldDowngradeMarkdownForPause } = loadTsCommonJs("src/renderer/src/components/session/markdownStreamPolicy.ts");

function makeHotState(overrides = {}) {
	return {
		activeProjectId: "p1",
		activeTerminalOwnerKey: "project:p1",
		agents: [],
		queuedPromptsBySession: {},
		restartingAgentId: null,
		sessionDurationByAgent: {},
		stoppingAgentId: null,
		activatingSessionId: null,
		reloadingSessionId: null,
		terminalStatesByOwner: {},
		availableTerminalHeight: 120,
		...overrides,
	};
}

test("SessionPaneHotStore ignores identical snapshots and notifies on change", () => {
	const initial = makeHotState();
	const store = createSessionPaneHotStore(initial);
	let notifications = 0;
	const unsubscribe = store.subscribe(() => {
		notifications += 1;
	});

	store.publish({ ...initial });
	assert.equal(notifications, 0, "identical shallow snapshot must not notify subscribers");
	assert.equal(store.getSnapshot().queuedPromptsBySession.missing ?? EMPTY_QUEUED_PROMPTS, EMPTY_QUEUED_PROMPTS);

	const next = { ...initial, activeProjectId: "p2" };
	store.publish(next);
	assert.equal(notifications, 1);
	assert.equal(store.getSnapshot().activeProjectId, "p2");

	unsubscribe();
	store.publish({ ...initial, activeProjectId: "p3" });
	assert.equal(notifications, 1);
});

test("SessionHistoryReader coalesces concurrent sidecar get-index requests for the same version", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pideck-index-singleflight-"));
	try {
		const sessionPath = join(dir, "session.jsonl");
		const content = [JSON.stringify({ id: "session", type: "session" }), JSON.stringify({ id: "u1", parentId: "session", type: "message", message: { role: "user", content: "hello" } }), JSON.stringify({ id: "a1", parentId: "u1", type: "message", message: { role: "assistant", content: "world" } })].join("\n") + "\n";
		await writeFile(sessionPath, content, "utf8");

		let readCalls = 0;
		let release;
		const gate = new Promise((resolve) => {
			release = resolve;
		});
		const reader = new SessionHistoryReader({
			toHostPath: (p) => p,
			convertMessages: (_agentId, rawMessages, entryIds = []) =>
				rawMessages.map((message, index) => ({
					id: entryIds[index] ?? `m-${index}`,
					role: message.role,
					text: typeof message.content === "string" ? message.content : "",
				})),
			trimMessages: (messages) => messages,
			translate: () => "Summary unavailable.",
			readIndexTable: async (_hostPath, version) => {
				readCalls += 1;
				await gate;
				return {
					size: version.size,
					mtimeMs: version.mtimeMs,
					endsWithNewline: true,
					entries: [],
				};
			},
		});

		const pending = Array.from({ length: 5 }, () => reader.readRecentMessages(sessionPath, 20));
		await new Promise((resolve) => setTimeout(resolve, 25));
		assert.equal(readCalls, 1, "5 concurrent callers must coalesce into a single sidecar get-index call");
		release();
		const results = await Promise.all(pending);
		assert.equal(results.length, 5);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("shouldDowngradeMarkdownForPause preserves settled full DOM across tab switches", () => {
	// Settled and fully rendered history stays intact when parked/hidden/background.
	assert.equal(shouldDowngradeMarkdownForPause({ isStreaming: false, settleFull: true, paused: true, background: false }), false);
	assert.equal(shouldDowngradeMarkdownForPause({ isStreaming: false, settleFull: true, paused: false, background: true }), false);
	// Streaming or not-yet-settled markdown still downgrades while hidden/background.
	assert.equal(shouldDowngradeMarkdownForPause({ isStreaming: true, settleFull: false, paused: true, background: false }), true);
	assert.equal(shouldDowngradeMarkdownForPause({ isStreaming: true, settleFull: true, paused: false, background: true }), true);
	assert.equal(shouldDowngradeMarkdownForPause({ isStreaming: false, settleFull: false, paused: true, background: false }), true);
	assert.equal(shouldDowngradeMarkdownForPause({ isStreaming: false, settleFull: false, paused: false, background: false }), false);
});
