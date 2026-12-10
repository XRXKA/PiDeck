import assert from "node:assert/strict";
import test from "node:test";
import { createTsSandbox } from "./helpers/createTsSandbox.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

/** Controlled IPC lets each test retire a picker before its request settles. */
function createHarness(initial = {}) {
	const host = quickMessageHookHost();
	const requests = [];
	const notices = [];
	let writes = 0;
	let options = { sessionId: "catalog-session", backend: "pi", projectId: "project-a", enabled: true, ...initial };
	// 目录走会话级通道（sessions:list-models，主进程按 location 分流）；这里用一个 request 队列表达。
	const request = (force, sessionId) => {
		const deferred = Promise.withResolvers();
		requests.push({ ...deferred, force, sessionId });
		return deferred.promise;
	};
	const { useBackendModelCatalog } = createTsSandbox({
		globals: { Error },
		stubs: {
			react: {
				...host.react,
				useState(initialValue) {
					const [value, setValue] = host.react.useState(initialValue);
					return [
						value,
						(next) => {
							writes++;
							setValue(next);
						},
					];
				},
			},
			"../desktopApi": {
				desktopApi: { sessions: { listModels: (sessionId, force) => request(force, sessionId) } },
			},
			"../i18n": { t: (key) => `localized:${key}` },
			"../utils/notice": { showNotice: (...args) => notices.push(args) },
		},
	})("src/renderer/src/hooks/useBackendModelCatalog.ts");
	return {
		requests,
		notices,
		get writes() {
			return writes;
		},
		render(patch = {}) {
			options = { ...options, ...patch };
			return host.render(() => useBackendModelCatalog(options));
		},
		unmount: host.unmount,
	};
}

/** Full report/model fixtures keep assertions on the public hook result. */
function report(id = "model-a") {
	return {
		models: [{ provider: "provider-a", id, name: id }],
		ok: true,
		reason: null,
		version: "1.0.0",
		detail: "",
		source: "cli",
		at: 1,
	};
}

const settle = () => new Promise(setImmediate);

function assertNoCatalog(value) {
	assert.equal(value.models.length, 0);
	assert.equal(value.report, null);
}

test("disabled catalog stays lazy, including manual reload", () => {
	const h = createHarness({ enabled: false });
	const value = h.render();
	value.reload(true);
	assert.equal(h.requests.length, 0);
	assertNoCatalog(value);
	assert.equal(value.loading, false);
	assert.equal(value.refreshing, false);
	h.unmount();
});

test("Pi catalog publishes its report and does not refetch on unchanged renders", async () => {
	const h = createHarness();
	h.render();
	assert.equal(h.render().loading, true);
	assert.equal(h.requests.length, 1);
	// pi 目录现在按会话取：request 带的是 sessionId（主进程据此按 location 分流），
	// projectId 只留在 hook 的 scope 判定里（不进请求）。
	assert.equal(h.requests[0].sessionId, "catalog-session");
	assert.equal(h.requests[0].force, false);
	const next = report();
	h.requests[0].resolve(next);
	await settle();
	const value = h.render();
	assert.equal(value.models, next.models);
	assert.equal(value.report, next);
	assert.equal(value.loading, false);
	assert.equal(value.refreshing, false);
	assert.equal(h.requests.length, 1);
	h.unmount();
});

for (const outcome of ["success", "failure"]) {
	for (const retirement of ["close", "unmount"]) {
		test(`late catalog ${outcome} cannot write state or show a notice after ${retirement}`, async () => {
			const h = createHarness();
			h.render();
			if (retirement === "close") h.render({ enabled: false });
			else h.unmount();
			const writesAfterRetirement = h.writes;
			if (outcome === "success") h.requests[0].resolve(report("retired"));
			else h.requests[0].reject(new Error("retired failure"));
			await settle();
			assert.equal(h.writes, writesAfterRetirement);
			assert.equal(h.notices.length, 0);
			if (retirement === "close") {
				const value = h.render();
				assertNoCatalog(value);
				assert.equal(value.loading, false);
				assert.equal(value.refreshing, false);
				h.unmount();
			}
		});
	}

	test(`reopening ignores a retired ${outcome} without settling the new request`, async () => {
		const h = createHarness();
		h.render();
		h.render({ enabled: false });
		h.render({ enabled: true });
		assert.equal(h.requests.length, 2);
		if (outcome === "success") h.requests[0].resolve(report("retired"));
		else h.requests[0].reject(new Error("retired failure"));
		await settle();
		assertNoCatalog(h.render());
		assert.equal(h.render().loading, true);
		assert.equal(h.notices.length, 0);
		const current = report("current");
		h.requests[1].resolve(current);
		await settle();
		assert.equal(h.render().report, current);
		h.unmount();
	});
}

for (const enabled of [true, false]) {
	for (const patch of [{ backend: "acp" }, { projectId: "project-b" }]) {
		const dimension = Object.keys(patch)[0];
		test(`switching ${dimension} hides an accepted old catalog on the first render (enabled=${enabled})`, async () => {
			const h = createHarness();
			h.render();
			h.requests[0].resolve(report("old-scope"));
			await settle();
			assert.equal(h.render().report.ok, true);
			// Consumers use report.ok to discard missing welcome preferences. An effect-only
			// reset is too late: the first new-scope render must not authorize that deletion.
			assertNoCatalog(h.render({ ...patch, enabled }));
			assertNoCatalog(h.render());
			assert.equal(h.requests.length, enabled ? 2 : 1);
			if (enabled) {
				const next = report("new-scope");
				h.requests[1].resolve(next);
				await settle();
				assert.equal(h.render().models, next.models);
			}
			h.unmount();
		});
	}
}

for (const backend of ["pi", "acp"]) {
	for (const outcome of ["success", "failure"]) {
		test(`switching away from ${backend} ignores pending ${outcome} without settling the replacement`, async () => {
			const h = createHarness({ backend });
			h.render();
			const replacement = backend === "pi" ? "acp" : "pi";
			h.render({ backend: replacement, projectId: "project-b" });
			const retired = report("retired");
			if (outcome === "success") h.requests[0].resolve(retired);
			else h.requests[0].reject(new Error("retired failure"));
			await settle();
			assertNoCatalog(h.render());
			assert.equal(h.render().loading, true);
			assert.equal(h.notices.length, 0);
			const current = report("replacement");
			h.requests[1].resolve(current);
			await settle();
			assert.equal(h.render().models, current.models);
			assert.equal(h.render().loading, false);
			h.unmount();
		});
	}
}

test("same-scope renders reuse the accepted catalog without starting a new lookup", async () => {
	// 目录现在按**会话**取（远端会话由它自己那台远端 pi 回答），因此 scope 判定必须含 sessionId：
	// 同一项目下的另一个会话可能是另一种 location，复用它的目录等于把本机模型给远端会话。
	const h = createHarness();
	h.render();
	const accepted = report();
	h.requests[0].resolve(accepted);
	await settle();
	// 同一个会话重复渲染（含 projectId 变化不影响已有 scope 的等价字段）→ 复用。
	assert.equal(h.render().report, accepted);
	assert.equal(h.requests.length, 1);
	h.unmount();
});

test("a different session in the same project does not reuse the accepted catalog", async () => {
	const h = createHarness();
	h.render();
	h.requests[0].resolve(report("session-a-model"));
	await settle();
	const other = h.render({ sessionId: "another-session" });
	// 首屏必须立刻丢弃旧会话的目录（不能等新响应回来才隐藏）。
	assert.equal(other.report, null);
	assert.equal(h.requests.length, 2, "a new session must issue its own lookup");
	h.requests[1].resolve(report("session-b-model"));
	await settle();
	assert.equal(h.render({ sessionId: "another-session" }).report.models[0].id, "session-b-model");
	h.unmount();
});

test("closing a refresh clears busy flags but retains accepted same-scope data", async () => {
	const h = createHarness();
	h.render();
	const accepted = report();
	h.requests[0].resolve(accepted);
	await settle();
	h.render().reload(true);
	assert.equal(h.render().refreshing, true);
	h.render({ enabled: false });
	const closed = h.render();
	assert.equal(closed.report, accepted);
	assert.equal(closed.loading, false);
	assert.equal(closed.refreshing, false);
	h.requests[1].resolve(report("discarded-refresh"));
	await settle();
	assert.equal(h.render().report, accepted);
	h.render({ enabled: true });
	assert.equal(h.requests.length, 3);
	const reopened = report("reopened");
	h.requests[2].resolve(reopened);
	await settle();
	assert.equal(h.render().report, reopened);
	h.unmount();
});

test("manual refresh supersedes initial load and owns the mutually exclusive busy state", async () => {
	const h = createHarness();
	h.render();
	h.render().reload(true);
	assert.equal(h.requests[1].force, true);
	assert.equal(h.render().refreshing, true);
	assert.equal(h.render().loading, false);
	h.requests[0].resolve(report("superseded"));
	await settle();
	assertNoCatalog(h.render());
	assert.equal(h.render().refreshing, true);
	const refreshed = report("refreshed");
	h.requests[1].resolve(refreshed);
	await settle();
	assert.equal(h.render().report, refreshed);
	assert.equal(h.render().refreshing, false);
	h.unmount();
});

test("current failure remains visible and a manual retry can recover", async () => {
	const h = createHarness();
	h.render();
	const detail = "catalog unavailable";
	h.requests[0].reject(new Error(detail));
	await settle();
	const failed = h.render();
	assert.equal(failed.models.length, 0);
	assert.equal(failed.report.ok, false);
	assert.equal(failed.report.reason, "cli-failed");
	assert.equal(failed.report.detail, detail);
	assert.deepEqual(h.notices, [[detail, 4000]]);
	assert.equal(failed.loading, false);
	failed.reload(true);
	const recovered = report("recovered");
	h.requests[1].resolve(recovered);
	await settle();
	assert.equal(h.render().models, recovered.models);
	assert.equal(h.render().refreshing, false);
	h.unmount();
});
