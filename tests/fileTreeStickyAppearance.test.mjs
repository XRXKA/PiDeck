import assert from "node:assert/strict";
import test from "node:test";
import { createTsSandbox } from "./helpers/createTsSandbox.mjs";

/** 提供可控的目录自然位置与 sticky 槽位，验证吸顶外观而不启动浏览器。 */
function rowAt(top, naturalTop, slotTop) {
	const row = { top, naturalTop, slotTop, dataset: {} };
	row.getBoundingClientRect = () => ({ top: row.top });
	row.parentElement = { getBoundingClientRect: () => ({ top: row.naturalTop }) };
	return row;
}

/** hook 的 DOM / 帧 / observer 宿主：只替换浏览器边界，加载真实生产模块。 */
function mount(rows, enabled = true, options = {}) {
	const listeners = new Map();
	const outerListeners = new Map();
	const frames = new Map();
	const observed = new Set();
	let nextFrame = 0;
	let cleanup;
	let onResize;
	let disconnected = false;
	const scrollContainer = options.scrollContainer
		? {
				...options.scrollContainer,
				scrollTop: options.scrollContainer.scrollTop ?? 0,
				addEventListener: (name, listener) => outerListeners.set(name, listener),
				removeEventListener: (name, listener) => {
					if (outerListeners.get(name) === listener) outerListeners.delete(name);
				},
			}
		: null;
	const toolbar = options.toolbar ?? null;
	const panel = {
		clientTop: 0,
		scrollTop: options.scrollTop ?? 0,
		getBoundingClientRect: () => ({ top: options.panelTop ?? 0 }),
		closest: (selector) => (selector === ".drawer-content-frame" ? scrollContainer : null),
		querySelector: (selector) => (selector === "[data-file-tree-toolbar]" ? toolbar : null),
		querySelectorAll: () => rows,
		addEventListener: (name, listener) => listeners.set(name, listener),
		removeEventListener: (name, listener) => {
			if (listeners.get(name) === listener) listeners.delete(name);
		},
	};
	const load = createTsSandbox({
		stubs: {
			react: {
				useLayoutEffect: (effect) => {
					cleanup = effect();
				},
			},
		},
		globals: {
			getComputedStyle: (target) => (target === panel ? { overflowY: options.panelOverflowY ?? "auto" } : { top: `${target.slotTop}px` }),
			requestAnimationFrame: (callback) => {
				const id = ++nextFrame;
				frames.set(id, callback);
				return id;
			},
			cancelAnimationFrame: (id) => frames.delete(id),
			ResizeObserver: class {
				constructor(callback) {
					onResize = callback;
				}
				observe(element) {
					observed.add(element);
				}
				disconnect() {
					disconnected = true;
					observed.clear();
				}
			},
		},
	});
	const { useFileTreeStickyAppearance } = load("src/renderer/src/hooks/files/useFileTreeStickyAppearance.ts");
	useFileTreeStickyAppearance({ current: panel }, [], new Set(), enabled);
	return {
		listeners,
		outerListeners,
		scrollContainer,
		frames,
		observed,
		get disconnected() {
			return disconnected;
		},
		scroll: () => (options.panelOverflowY === "visible" && scrollContainer ? outerListeners.get("scroll")?.() : listeners.get("scroll")?.()),
		resize: () => onResize?.(),
		flush: () => {
			const pending = [...frames.values()];
			frames.clear();
			for (const callback of pending) callback();
		},
		unmount: () => cleanup?.(),
	};
}

test("普通目录行不加吸顶阴影", () => {
	const rows = [rowAt(28, 28, 28), rowAt(56, 56, 56)];
	const host = mount(rows);
	assert.deepEqual(
		rows.map((row) => row.dataset.fileStuck),
		["false", "false"],
	);
	assert.deepEqual(
		rows.map((row) => row.dataset.fileStickyLast),
		["false", "false"],
	);
	host.unmount();
});

test("三层真正吸顶时只有最后一行显示阴影", () => {
	const rows = [rowAt(28, -300, 28), rowAt(56, -272, 56), rowAt(84, -244, 84)];
	const host = mount(rows);
	assert.deepEqual(
		rows.map((row) => row.dataset.fileStuck),
		["true", "true", "true"],
	);
	assert.deepEqual(
		rows.map((row) => row.dataset.fileStickyLast),
		["false", "false", "true"],
	);
	host.unmount();
});

test("滚回自然位置后移除吸顶阴影，滚动事件每帧只处理一次", () => {
	const row = rowAt(28, -200, 28);
	const host = mount([row]);
	assert.equal(row.dataset.fileStickyLast, "true");
	row.naturalTop = 28;
	host.scroll();
	host.scroll();
	host.resize();
	assert.equal(host.frames.size, 1);
	host.flush();
	assert.equal(row.dataset.fileStuck, "false");
	assert.equal(row.dataset.fileStickyLast, "false");
	host.unmount();
});

test("离开吸顶槽位的旧目录不保留阴影", () => {
	const rows = [rowAt(12, -500, 28), rowAt(56, -472, 56)];
	const host = mount(rows);
	assert.equal(rows[0].dataset.fileStuck, "false");
	assert.equal(rows[0].dataset.fileStickyLast, "false");
	assert.equal(rows[1].dataset.fileStickyLast, "true");
	host.unmount();
});

test("卸载时退订 scroll、observer、待处理帧并清除外观标记", () => {
	const row = rowAt(28, -200, 28);
	const host = mount([row]);
	assert.equal(host.listeners.size, 1);
	assert.equal(host.observed.size, 2);
	host.scroll();
	assert.equal(host.frames.size, 1);
	host.unmount();
	assert.equal(host.listeners.size, 0);
	assert.equal(host.frames.size, 0);
	assert.equal(host.disconnected, true);
	assert.deepEqual(row.dataset, {});
});

test("进入搜索视图时不注册文件树几何订阅", () => {
	const row = rowAt(28, -200, 28);
	const host = mount([row], false);
	assert.equal(host.listeners.size, 0);
	assert.equal(host.observed.size, 0);
	assert.deepEqual(row.dataset, {});
});

test("面板自身 overflowY=auto 时即使外层存在 .drawer-content-frame 也监听面板自身", () => {
	const toolbar = { dataset: {} };
	const rows = [rowAt(28, -200, 28), rowAt(56, -172, 56)];
	const host = mount(rows, true, {
		panelOverflowY: "auto",
		toolbar,
		scrollTop: 0,
		scrollContainer: {
			clientTop: 0,
			scrollTop: 0,
			getBoundingClientRect: () => ({ top: 80 }),
		},
	});
	assert.equal(host.listeners.size, 1);
	assert.equal(host.outerListeners.size, 0);
	host.unmount();
	assert.equal(host.listeners.size, 0);
});

test("面板 overflowY=visible 时回退监听外层 .drawer-content-frame 并以视口顶部计算吸顶态", () => {
	const toolbar = { dataset: {} };
	const rows = [rowAt(108, -220, 28), rowAt(136, -192, 56), rowAt(164, -164, 84)];
	const host = mount(rows, true, {
		panelOverflowY: "visible",
		panelTop: -240,
		toolbar,
		scrollContainer: {
			clientTop: 0,
			scrollTop: 0,
			getBoundingClientRect: () => ({ top: 80 }),
		},
	});
	assert.equal(host.listeners.size, 0);
	assert.equal(host.outerListeners.size, 1);
	assert.equal(toolbar.dataset.fileToolbarStuck, "false");
	assert.deepEqual(
		rows.map((row) => row.dataset.fileStuck),
		["true", "true", "true"],
	);
	assert.deepEqual(
		rows.map((row) => row.dataset.fileStickyLast),
		["false", "false", "true"],
	);
	host.scrollContainer.scrollTop = 120;
	rows[2].naturalTop = 164;
	host.scroll();
	host.flush();
	assert.equal(toolbar.dataset.fileToolbarStuck, "true");
	assert.equal(rows[2].dataset.fileStuck, "false");
	assert.equal(rows[1].dataset.fileStickyLast, "true");
	host.scrollContainer.scrollTop = 0;
	host.scroll();
	host.flush();
	assert.equal(toolbar.dataset.fileToolbarStuck, "false");
	host.unmount();
	assert.equal(host.outerListeners.size, 0);
	assert.deepEqual(toolbar.dataset, {});
});
