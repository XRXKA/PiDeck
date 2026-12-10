import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

/**
 * SessionRuntimePreferences.applyPreferences 的契约：
 * - #545：本地 pi 会按模型 thinkingLevelMap 收敛档位，激活后必须把实际档位写回 catalog；
 * - 权限预设激活时经 /permission 应用；下发失败不改写既有错误语义（照旧抛出）。
 */
const { SessionRuntimePreferences } = loadTsCommonJs("src/main/sessions/runtime/sessionRuntimePreferences.ts");

const PI_ENTRY = { id: "session-1", backend: "pi", model: { provider: "custom", modelId: "model-b", modelName: "Model B" }, thinkingLevel: "xhigh" };

function createHarness({ entry = PI_ENTRY, runtimeLevel = "high", isRemote = false, permissionError } = {}) {
	const updates = [];
	const warnings = [];
	const notified = [];
	const calls = { setModel: 0, setThinking: 0, reads: 0, setPermission: 0 };
	const catalog = {
		get: () => entry,
		update: async (_id, patch) => {
			updates.push(patch);
			return { ...entry, ...patch };
		},
	};
	const agents = {
		setModel: async () => {
			calls.setModel += 1;
		},
		setThinking: async () => {
			calls.setThinking += 1;
		},
		getRuntimeModelThinkingState: async () => {
			calls.reads += 1;
			return { provider: entry.model.provider, modelId: entry.model.modelId, modelName: entry.model.modelName, thinkingLevel: runtimeLevel };
		},
		setPermission: async () => {
			calls.setPermission += 1;
			if (permissionError) throw permissionError;
		},
		notifyPermissionPreferenceIgnored: (agentId, preset) => notified.push({ agentId, preset }),
	};
	const logger = { info: () => undefined, warn: (scope, message) => warnings.push({ scope, message }), error: () => undefined };
	const preferences = new SessionRuntimePreferences(catalog, agents, logger, () => isRemote, new Map(), new Map());
	return { preferences, updates, warnings, notified, calls };
}

test("pi activation writes the runtime-clamped thinking level back to the catalog (#545)", async () => {
	const h = createHarness();
	await h.preferences.applyLatestPreferences(PI_ENTRY.id, "agent-1");
	assert.equal(h.calls.setThinking, 1, "pi still receives the persisted preference");
	assert.equal(h.updates.length, 1);
	assert.equal(h.updates[0].thinkingLevel, "high");
	assert.equal(typeof h.updates[0].updatedAt, "number");
});

test("no catalog write when the runtime kept the requested level", async () => {
	const h = createHarness({ runtimeLevel: "xhigh" });
	await h.preferences.applyLatestPreferences(PI_ENTRY.id, "agent-1");
	assert.deepEqual(h.updates, []);
});

test("remote sessions keep the no-extra-round-trip contract", async () => {
	const h = createHarness({ isRemote: true });
	await h.preferences.applyLatestPreferences(PI_ENTRY.id, "agent-1");
	assert.equal(h.calls.reads, 0, "remote activation must not add a readback RPC");
	assert.deepEqual(h.updates, []);
});

test("a successful permission replay stays silent", async () => {
	const h = createHarness({ entry: { ...PI_ENTRY, permissionPreset: "unrestricted" } });
	await h.preferences.applyLatestPreferences(PI_ENTRY.id, "agent-1");
	assert.equal(h.calls.setPermission, 1);
	assert.deepEqual(h.notified, []);
});

test("a permission setter rejection fails the activation instead of degrading silently", async () => {
	// 权限没生效必须照旧抛出，不能静默吞掉造成「记录与运行态不一致」。
	const h = createHarness({ entry: { ...PI_ENTRY, permissionPreset: "unrestricted" }, permissionError: new Error("boom") });
	await assert.rejects(() => h.preferences.applyLatestPreferences(PI_ENTRY.id, "agent-1"), /boom/);
	assert.deepEqual(h.notified, []);
});
