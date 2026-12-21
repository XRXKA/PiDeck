import { useSetAtom } from "jotai";
import { Users } from "lucide-react";
import { openBotGroupsPageAtom } from "../../atoms/bot-group-atoms";
import { t } from "../../i18n";

/**
 * 侧栏顶部动作区的「群聊」入口（与「智能体」同级，不收进「更多」）。
 * 点击打开或激活会话 Tab 栏里的「群聊」页面 Tab。
 */
export function BotGroupsDockButton() {
	const openBotGroupsPage = useSetAtom(openBotGroupsPageAtom);

	return (
		<button type="button" className="group flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-control text-text-secondary transition-colors hover:bg-muted/60 hover:text-foreground" aria-label={t("botGroups.title")} title={t("botGroups.title")} onClick={() => openBotGroupsPage()}>
			<Users className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
			<span className="min-w-0 flex-1 truncate">{t("botGroups.title")}</span>
		</button>
	);
}
