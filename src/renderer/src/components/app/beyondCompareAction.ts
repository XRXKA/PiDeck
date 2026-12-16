import type { ProjectFileTarget } from "../../../../shared/types/project";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";

export type BeyondCompareOpenArgs = {
	fileName: string;
	filePath: string;
	fileTarget?: ProjectFileTarget;
	originalContent: string;
	modifiedContent: string;
	isRemote?: boolean;
};

/**
 * 调用本机已安装的 Beyond Compare 打开双栏文件对比。
 * 本地绝对路径或工作区 fileTarget 会交由主进程解析为磁盘真实路径（可直接编辑保存），
 * 远端或历史快照则由主进程落临时文件。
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
		fileTarget: args.isRemote ? undefined : args.fileTarget,
	}).catch((error: unknown) => {
		const message = error instanceof Error ? error.message : String(error);
		if (message.includes("BEYOND_COMPARE_NOT_FOUND")) {
			showNotice(t("editor.beyondCompareNotFound"), 5000, "error");
			return;
		}
		showNotice(t("editor.beyondCompareFailed", { error: message }), 5000, "error");
	});
}
