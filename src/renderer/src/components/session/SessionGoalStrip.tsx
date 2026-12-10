import { useAtomValue } from "jotai";
import { useCallback, useRef, useState } from "react";
import { Pause, Play, Target, Trash2 } from "lucide-react";
import { sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../../atoms";
import { parsePiGoalWidget } from "../../composerBehavior";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { ComposerWidgetFrame } from "./ComposerWidgetLayout";
import { isCoherentComposerRuntimeUi, type RuntimeHandle } from "./ComposerRuntimeIntegrations";
import { useSessionPaneServices } from "./SessionPaneServices";

/**
 * composer 上方的 goal 常驻条。
 *
 * 形态：与 todo / queue 同列同宽的独立 36px 卡（图标 + 阶段 + 截断目标 + 操作）。
 * 数据来自 pi 内置扩展 widget `pi-deck-goal`。
 * 无目标、已完成都不渲染。创建入口是模式选择器 / `/goal`。
 */
export function SessionGoalStrip(props: { sessionId: string }) {
	const paneServices = useSessionPaneServices();
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(props.sessionId));
	const runtimeUi = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(props.sessionId));
	const runtimeHandle: RuntimeHandle | undefined = runtime?.agentId ? { agentId: runtime.agentId, runtimeGeneration: runtime.runtimeGeneration } : undefined;
	const coherent = isCoherentComposerRuntimeUi(runtimeHandle, runtimeUi) ? runtimeUi : undefined;
	const piGoal = parsePiGoalWidget(coherent?.widgets?.["pi-deck-goal"]);
	const goal = piGoal
		? {
				phase: piGoal.phase,
				objective: piGoal.objective,
				roundsStarted: piGoal.roundsStarted,
				maxGoalRounds: piGoal.maxGoalRounds,
			}
		: undefined;
	const [busy, setBusy] = useState(false);
	const pendingRef = useRef(false);

	const runAction = useCallback(
		async (action: "pause" | "resume" | "clear") => {
			if (pendingRef.current) return;
			// 目标条三个动作不走 composer 的 promoteAndSend：这里补同一条「主动交互 → 晋升常驻」。
			// 否则在预览 Tab 里恢复目标后它仍是斜体，切到别的会话就被顶掉，与「发消息后自动固定」不一致。
			paneServices.promoteSessionToPermanent(props.sessionId);
			pendingRef.current = true;
			setBusy(true);
			try {
				const command = action === "pause" ? "/goal pause" : action === "resume" ? "/goal resume" : "/goal clear";
				const result = await desktopApi.sessions.sendPrompt({
					sessionId: props.sessionId,
					requestId: crypto.randomUUID(),
					message: command,
				});
				if (!result.accepted) {
					showNotice(result.error ?? t("common.error"), 4000);
				}
			} catch (error) {
				showNotice(error instanceof Error ? error.message : String(error), 4000);
			} finally {
				pendingRef.current = false;
				setBusy(false);
			}
		},
		[paneServices, props.sessionId],
	);

	// 无投影 / 已完成：不占输入区。blocked 仍展示，否则用户看不到卡住原因。
	if (!goal || goal.phase === "complete") return null;

	const phaseLabel = goal.phase === "active" ? t("goal.statusActive") : t("goal.statusPaused");

	return (
		<ComposerWidgetFrame data-testid="session-goal-strip" aria-label={t("sessionGoal.aria")}>
			<div className="flex h-9 w-full items-center gap-2.5 px-3">
				<Target size={14} aria-hidden="true" className="shrink-0 text-text-tertiary" />
				<span className="shrink-0 text-control font-medium leading-6 text-foreground">{phaseLabel}</span>
				<span className="min-w-0 flex-1 truncate text-control leading-5 text-text-tertiary" title={goal.objective}>
					{goal.objective}
				</span>
				<div className="flex shrink-0 items-center gap-0.5">
					{goal.phase === "active" ? (
						<Button
							variant="ghost"
							size="icon-xs"
							className="size-7 rounded-full text-text-tertiary"
							aria-label={t("app.composerModeCancelGoal")}
							title={t("app.composerModeCancelGoal")}
							disabled={busy}
							onClick={() => {
								void runAction("pause");
							}}
						>
							<Pause size={14} aria-hidden="true" />
						</Button>
					) : null}
					{/* paused 与 blocked 都给出恢复：blocked 若只能清除，条上就没有纠错入口。 */}
					{goal.phase === "paused" || goal.phase === "blocked" ? (
						<Button
							variant="ghost"
							size="icon-xs"
							className="size-7 rounded-full text-text-tertiary"
							aria-label={t("goal.statusActive")}
							title={t("goal.statusActive")}
							disabled={busy}
							onClick={() => {
								void runAction("resume");
							}}
						>
							<Play size={14} aria-hidden="true" />
						</Button>
					) : null}
					<Button
						variant="ghost"
						size="icon-xs"
						className="size-7 rounded-full text-text-tertiary hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
						aria-label={t("common.clear")}
						title={t("common.clear")}
						disabled={busy}
						onClick={() => {
							void runAction("clear");
						}}
					>
						<Trash2 size={14} aria-hidden="true" />
					</Button>
				</div>
			</div>
		</ComposerWidgetFrame>
	);
}
