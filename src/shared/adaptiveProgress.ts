/**
 * 自适应进度/流式刷新节流器（概念借鉴自 Pi Roam `@earendil-works/chord` 的 `Progress`）。
 *
 * 与固定防抖/固定节流的区别：
 * - 空闲后的首次变更立即触发（不白等一个周期）；
 * - 每次提交后，下一次延迟 = clamp(max(minIntervalMs, bytes * 1000 / bytesPerSecond), maxIntervalMs)，
 *   小帧保持低延迟（如 80ms），大帧自动退避，避免持续打爆 IPC / 渲染主线程；
 * - 同一时刻最多一个 flush 在飞，期间到达的新变更自动合并为一次补刷。
 */

export const DEFAULT_PROGRESS_BYTES_PER_SECOND = 100 * 1024;
export const DEFAULT_PROGRESS_MAX_INTERVAL_MS = 1_500;

export type AdaptiveProgressClock = {
	now: () => number;
	setTimer: (callback: () => void, delayMs: number) => () => void;
};

const SYSTEM_CLOCK: AdaptiveProgressClock = {
	now: () => Date.now(),
	setTimer: (callback, delayMs) => {
		const timer = setTimeout(callback, delayMs);
		if (typeof (timer as { unref?: () => void }).unref === "function") {
			(timer as { unref: () => void }).unref();
		}
		return () => clearTimeout(timer);
	},
};

export function adaptiveFlushDelayMs(
	bytes: number,
	options: {
		minIntervalMs: number;
		bytesPerSecond?: number;
		maxIntervalMs?: number;
	},
): number {
	const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
	const rate = options.bytesPerSecond && options.bytesPerSecond > 0 ? options.bytesPerSecond : DEFAULT_PROGRESS_BYTES_PER_SECOND;
	const scaled = (safeBytes * 1000) / rate;
	const raw = Math.max(options.minIntervalMs, scaled);
	const max = options.maxIntervalMs ?? DEFAULT_PROGRESS_MAX_INTERVAL_MS;
	return Math.min(Math.max(options.minIntervalMs, max), Math.ceil(raw));
}

export type AdaptiveProgressOptions = {
	minIntervalMs: number;
	bytesPerSecond?: number;
	maxIntervalMs?: number;
	onError?: (error: unknown) => void;
	clock?: AdaptiveProgressClock;
};

export class AdaptiveProgress {
	private readonly write: () => number | Promise<number>;
	private readonly minIntervalMs: number;
	private readonly bytesPerSecond: number;
	private readonly maxIntervalMs: number;
	private readonly onError: (error: unknown) => void;
	private readonly clock: AdaptiveProgressClock;
	private cancelTimer: (() => void) | undefined;
	private inFlight: Promise<void> | undefined;
	private nextAt = 0;
	private dirty = false;
	private stopped = false;

	constructor(write: () => number | Promise<number>, options: AdaptiveProgressOptions) {
		this.write = write;
		this.minIntervalMs = options.minIntervalMs;
		this.bytesPerSecond = options.bytesPerSecond ?? DEFAULT_PROGRESS_BYTES_PER_SECOND;
		this.maxIntervalMs = options.maxIntervalMs ?? DEFAULT_PROGRESS_MAX_INTERVAL_MS;
		this.onError = options.onError ?? (() => {});
		this.clock = options.clock ?? SYSTEM_CLOCK;
	}

	mark(): void {
		if (this.stopped) return;
		this.dirty = true;
		this.schedule();
	}

	async stop(): Promise<void> {
		this.stopped = true;
		this.cancelTimer?.();
		this.cancelTimer = undefined;
		await this.inFlight;
	}

	get pending(): boolean {
		return this.dirty || this.cancelTimer !== undefined || this.inFlight !== undefined;
	}

	private schedule(): void {
		if (this.stopped || this.cancelTimer !== undefined || this.inFlight !== undefined) return;
		const wait = this.nextAt - this.clock.now();
		if (wait <= 0) {
			this.flush();
			return;
		}
		this.cancelTimer = this.clock.setTimer(() => {
			this.cancelTimer = undefined;
			this.schedule();
		}, wait);
	}

	private flush(): void {
		if (this.stopped || !this.dirty) return;
		this.dirty = false;
		const started = this.clock.now();
		let result: Promise<number>;
		try {
			result = Promise.resolve(this.write());
		} catch (error) {
			this.nextAt = started + this.minIntervalMs;
			this.onError(error);
			return;
		}
		this.inFlight = result
			.then(
				(bytes) => {
					this.nextAt =
						started +
						adaptiveFlushDelayMs(bytes, {
							minIntervalMs: this.minIntervalMs,
							bytesPerSecond: this.bytesPerSecond,
							maxIntervalMs: this.maxIntervalMs,
						});
				},
				(error: unknown) => {
					this.nextAt = started + this.minIntervalMs;
					this.onError(error);
				},
			)
			.finally(() => {
				this.inFlight = undefined;
				if (this.dirty && !this.stopped) this.schedule();
			});
	}
}
