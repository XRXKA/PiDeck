import { ListChecks, Target } from "lucide-react";
import type { ComposerAgentMode } from "../../../../shared/types";
import { t } from "../../i18n";

/**
 * 会话 Tab 上的计划/目标模式徽标。
 *
 * 数据源是输入框的本地模式选择（`sessionComposerModeByIdAtom`，与底栏 chip 同源），
 * Tab 只做镜像：短名 + 图标，全名留在 title/aria-label（Tab 很窄，旧全名「计划模式」
 * 会把标题再挤掉两个字）。
 *
 * - `simple`：简洁模式的会话行，无底色（行本身已是选中态，加底色会糊成一块）；
 * - `tab`：常规 Tab 条，用 bg-primary/15 淡底——不能用 bg-accent/15：激活 Tab 的
 *   滑动背景就是实底 bg-accent，叠上去完全不可见。
 */
export function SessionTabModeBadge(props: { mode: ComposerAgentMode; variant: "simple" | "tab" }) {
	const simple = props.variant === "simple";
	const symbolClass = simple ? "size-3" : "size-2.5";
	const wrapperClass = simple ? "inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground" : "inline-flex shrink-0 items-center gap-0.5 rounded bg-primary/15 px-1 text-micro font-medium leading-4 text-primary";
	if (props.mode === "plan") {
		return (
			<span className={wrapperClass} title={t("app.composerModePlan")} aria-label={t("app.composerModePlan")}>
				<ListChecks className={symbolClass} aria-hidden="true" />
				{t("app.composerModePlanShort")}
			</span>
		);
	}
	if (props.mode === "goal") {
		return (
			<span className={wrapperClass} title={t("app.composerModeGoal")} aria-label={t("app.composerModeGoal")}>
				<Target className={symbolClass} aria-hidden="true" />
				{t("app.composerModeGoalShort")}
			</span>
		);
	}
	return null;
}
