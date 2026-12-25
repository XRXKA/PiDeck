import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { AdaptiveProgress, adaptiveFlushDelayMs } = loadTsCommonJs("src/shared/adaptiveProgress.ts");

function fakeClock() {
	let now = 0;
	let nextId = 1;
	const timers = new Map();
	return {
		clock: {
			now: () => now,
			setTimer: (cb, delayMs) => {
				const id = nextId++;
				timers.set(id, { at: now + delayMs, cb });
				return () => timers.delete(id);
			},
		},
		advance(ms) {
			now += ms;
			const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at);
			for (const [id, t] of due) {
				if (!timers.delete(id)) continue;
				t.cb();
			}
		},
		pendingTimers: () => timers.size,
	};
}

test("adaptiveFlushDelayMs scales with byte size and clamps to [min, max]", () => {
	assert.equal(adaptiveFlushDelayMs(0, { minIntervalMs: 80 }), 80);
	assert.equal(adaptiveFlushDelayMs(1024, { minIntervalMs: 80 }), 80);
	// 50 KiB at 100 KiB/s -> 500ms
	assert.equal(adaptiveFlushDelayMs(50 * 1024, { minIntervalMs: 80, maxIntervalMs: 1500 }), 500);
	// 500 KiB -> capped at maxIntervalMs
	assert.equal(adaptiveFlushDelayMs(500 * 1024, { minIntervalMs: 80, maxIntervalMs: 400 }), 400);
	assert.equal(adaptiveFlushDelayMs(-10, { minIntervalMs: 80 }), 80);
});

test("AdaptiveProgress flushes immediately once idle, then backs off by written bytes and coalesces", async () => {
	const fc = fakeClock();
	const writes = [];
	const progress = new AdaptiveProgress(
		() => {
			writes.push(fc.clock.now());
			return 50 * 1024; // -> 500ms backoff
		},
		{ minIntervalMs: 80, maxIntervalMs: 1500, clock: fc.clock },
	);

	progress.mark();
	await Promise.resolve();
	assert.deepEqual(writes, [0], "first mark commits immediately");

	// Burst of marks during backoff coalesces into one flush at t=500
	progress.mark();
	progress.mark();
	fc.advance(200);
	await Promise.resolve();
	assert.deepEqual(writes, [0], "must wait out backoff");

	fc.advance(300);
	await Promise.resolve();
	assert.deepEqual(writes, [0, 500], "coalesced mark commits once backoff expires");
	await progress.stop();
	assert.equal(fc.pendingTimers(), 0);
});

async function flushMicrotasks() {
	for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

test("AdaptiveProgress recovers after write error using minIntervalMs", async () => {
	const fc = fakeClock();
	const errors = [];
	let calls = 0;
	const progress = new AdaptiveProgress(
		() => {
			calls += 1;
			if (calls === 1) return Promise.reject(new Error("boom"));
			return 0;
		},
		{ minIntervalMs: 80, clock: fc.clock, onError: (err) => errors.push(err) },
	);

	progress.mark();
	await flushMicrotasks();
	assert.equal(errors.length, 1);

	progress.mark();
	fc.advance(80);
	await flushMicrotasks();
	assert.equal(calls, 2);
	await progress.stop();
});
