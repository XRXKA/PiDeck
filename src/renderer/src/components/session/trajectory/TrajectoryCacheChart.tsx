import { useMemo } from "react";
import { t } from "../../../i18n";
import type { TrajectoryRecord } from "./buildTrajectory";

/**
 * 单次模型请求的 Prompt Cache 命中分析点（概念借鉴自 Pi Roam `pi.debug` Trace 视图）。
 *
 * 将未缓存输入（inputTokens + cacheWriteTokens）与缓存命中（cacheReadTokens）并排成堆叠条，
 * 并在上一轮已暖缓存（命中率 ≥ 30%）且本轮骤降 ≥ 30 个百分点时标记 `cacheBreak`，
 * 一眼定位哪次 prompt/工具/上下文变更打穿了缓存。
 */
export type PromptCachePoint = {
	recordId: string;
	turnIndex: number;
	inputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	totalPromptTokens: number;
	hitRate: number;
	cacheBreak: boolean;
};

export type PromptCacheSummary = {
	points: PromptCachePoint[];
	maxPromptTokens: number;
	totalPromptTokens: number;
	totalCacheReadTokens: number;
	overallHitRate: number;
	breakCount: number;
};

const WARM_CACHE_THRESHOLD = 0.3;
const CACHE_BREAK_DROP = 0.3;

export function buildPromptCacheSummary(records: readonly TrajectoryRecord[]): PromptCacheSummary {
	const points: PromptCachePoint[] = [];
	let maxPromptTokens = 0;
	let totalPromptTokens = 0;
	let totalCacheReadTokens = 0;
	let breakCount = 0;
	let prevHitRate: number | undefined;

	for (const record of records) {
		const usage = record.usage;
		if (!usage) continue;
		const cacheReadTokens = Math.max(0, usage.cacheReadTokens ?? 0);
		const cacheWriteTokens = Math.max(0, usage.cacheWriteTokens ?? 0);
		const inputTokens = Math.max(0, usage.inputTokens);
		const promptTokens = inputTokens + cacheReadTokens + cacheWriteTokens;
		if (promptTokens <= 0) continue;

		const hitRate = cacheReadTokens / promptTokens;
		const cacheBreak = prevHitRate !== undefined && prevHitRate >= WARM_CACHE_THRESHOLD && prevHitRate - hitRate >= CACHE_BREAK_DROP;
		if (cacheBreak) breakCount += 1;

		points.push({
			recordId: record.id,
			turnIndex: record.turnIndex,
			inputTokens,
			cacheReadTokens,
			cacheWriteTokens,
			totalPromptTokens: promptTokens,
			hitRate,
			cacheBreak,
		});
		if (promptTokens > maxPromptTokens) maxPromptTokens = promptTokens;
		totalPromptTokens += promptTokens;
		totalCacheReadTokens += cacheReadTokens;
		prevHitRate = hitRate;
	}

	return {
		points,
		maxPromptTokens,
		totalPromptTokens,
		totalCacheReadTokens,
		overallHitRate: totalPromptTokens > 0 ? totalCacheReadTokens / totalPromptTokens : 0,
		breakCount,
	};
}

function formatPercent(rate: number): string {
	return `${Math.round(rate * 100)}%`;
}

function formatCompact(value: number): string {
	if (value >= 10_000) return `${Math.round(value / 1000)}k`;
	if (value >= 1_000) return `${(value / 1000).toFixed(1)}k`;
	return String(value);
}

export function TrajectoryCacheChart(props: { records: readonly TrajectoryRecord[]; selectedId?: string; onSelect: (recordId: string) => void }) {
	const summary = useMemo(() => buildPromptCacheSummary(props.records), [props.records]);
	// 完全没有缓存数据时不占垂直空间（旧会话或不上报 cacheRead 的模型）。
	const hasCacheData = summary.points.some((point) => point.cacheReadTokens > 0 || point.cacheWriteTokens > 0);
	if (summary.points.length === 0 || !hasCacheData) return null;

	return (
		<div className="shrink-0 border-b border-border/60 px-3 py-1.5" data-testid="trajectory-cache-chart">
			<div className="mb-1 flex items-center justify-between gap-2 text-micro text-muted-foreground">
				<div className="flex min-w-0 items-center gap-2">
					<span className="font-medium text-foreground">{t("session.trajectory.cache.title")}</span>
					<span className="tabular-nums">{t("session.trajectory.cache.hitRate", { rate: formatPercent(summary.overallHitRate) })}</span>
					<span className="tabular-nums text-muted-foreground/80">
						{formatCompact(summary.totalCacheReadTokens)}/{formatCompact(summary.totalPromptTokens)}
					</span>
					{summary.breakCount > 0 ? <span className="rounded bg-[var(--color-danger-soft)] px-1 text-[var(--color-danger)] tabular-nums">{t("session.trajectory.cache.breaks", { count: summary.breakCount })}</span> : null}
				</div>
				<div className="flex shrink-0 items-center gap-2">
					<span className="inline-flex items-center gap-1">
						<span className="size-1.5 rounded-xs bg-primary/70" aria-hidden="true" />
						{t("session.trajectory.cache.cached")}
					</span>
					<span className="inline-flex items-center gap-1">
						<span className="size-1.5 rounded-xs bg-warning/75" aria-hidden="true" />
						{t("session.trajectory.cache.uncached")}
					</span>
				</div>
			</div>
			<div className="flex h-7 items-end gap-px overflow-hidden rounded-sm bg-muted/40 px-0.5 pt-0.5" role="list" aria-label={t("session.trajectory.cache.title")}>
				{summary.points.map((point) => {
					const barHeightPct = Math.max(12, Math.round((point.totalPromptTokens / summary.maxPromptTokens) * 100));
					const cachedPct = Math.round(point.hitRate * 100);
					const uncachedPct = Math.max(0, 100 - cachedPct);
					const selected = point.recordId === props.selectedId;
					const title = t("session.trajectory.cache.barTitle", {
						turn: point.turnIndex + 1,
						rate: formatPercent(point.hitRate),
						cached: point.cacheReadTokens,
						total: point.totalPromptTokens,
					});
					return (
						<button
							key={point.recordId}
							type="button"
							role="listitem"
							title={point.cacheBreak ? `${title} · ${t("session.trajectory.cache.breakHint")}` : title}
							aria-label={title}
							onClick={() => props.onSelect(point.recordId)}
							className={`flex h-full min-w-[3px] flex-1 flex-col justify-end rounded-t-[1px] transition-opacity hover:opacity-100 ${selected ? "opacity-100 ring-1 ring-foreground" : "opacity-85"}`}
						>
							<span className="flex w-full flex-col justify-end overflow-hidden rounded-t-[1px]" style={{ height: `${barHeightPct}%` }}>
								{point.cacheBreak ? <span className="h-[2px] w-full shrink-0 bg-[var(--color-danger)]" aria-hidden="true" /> : null}
								{uncachedPct > 0 ? <span className="w-full bg-warning/75" style={{ height: `${uncachedPct}%` }} /> : null}
								{cachedPct > 0 ? <span className="w-full bg-primary/70" style={{ height: `${cachedPct}%` }} /> : null}
							</span>
						</button>
					);
				})}
			</div>
		</div>
	);
}
