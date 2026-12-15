import { GitCompareArrows } from "lucide-react";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";

export type BeyondCompareOpenArgs = {
	fileName: string;
	filePath: string;
	originalContent: string;
	modifiedContent: string;
	isRemote?: boolean;
};

/**
 * 调用本机已安装的 Beyond Compare 打开双栏文件对比。
 * 本地绝对路径会作为右侧候选路径传入（存在时可直接编辑保存），远端或历史快照则由主进程落临时文件。
 */
export function openDiffWithBeyondCompare(args: BeyondCompareOpenArgs): void {
	const openFn = window.piDesktop?.files?.openInBeyondCompare;
	if (!openFn) {
		showNotice(t("editor.beyondCompareUnavailable"), 4000, "error");
		return;
	}
	const isLocalAbsolute = !args.isRemote && /^([A-Za-z]:[\\/]|\/)/.test(args.filePath);
	void openFn({
		fileName: args.fileName,
		originalContent: args.originalContent,
		modifiedContent: args.modifiedContent,
		localRightPath: isLocalAbsolute ? args.filePath : undefined,
	}).catch((error: unknown) => {
		const message = error instanceof Error ? error.message : String(error);
		if (message.includes("BEYOND_COMPARE_NOT_FOUND")) {
			showNotice(t("editor.beyondCompareNotFound"), 5000, "error");
			return;
		}
		showNotice(t("editor.beyondCompareFailed", { error: message }), 5000, "error");
	});
}

export function BeyondCompareButton(props: BeyondCompareOpenArgs) {
	return (
		<Button variant="ghost" size="icon-sm" title={t("editor.openInBeyondCompare")} aria-label={t("editor.openInBeyondCompare")} onClick={() => openDiffWithBeyondCompare(props)} data-testid="editor-open-beyond-compare">
			<GitCompareArrows size={15} />
		</Button>
	);
}
