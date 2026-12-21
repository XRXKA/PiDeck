import type { editor } from "monaco-editor";

/**
 * 参考 Orca monaco-find-options：
 * - 不在顶部额外挤压空白；
 * - 不自动限定在选区内查找（避免选中单个词按 Ctrl+F 时搜不到全文其它匹配）；
 * - 打开查找框时自动以当前选区填充搜索词。
 */
export const MONACO_FIND_OPTIONS: editor.IEditorFindOptions = {
	addExtraSpaceOnTop: false,
	autoFindInSelection: "never",
	seedSearchStringFromSelection: "selection",
};

function getOpenMonacoFindWidget(root: ParentNode | null | undefined): HTMLElement | null {
	if (!root) return null;
	const widget = root.querySelector(".find-widget");
	// Monaco 通过 aria-hidden 标记查找框显隐，避免按 Escape 时误关外层弹窗或标签页。
	if (!(widget instanceof HTMLElement) || widget.getAttribute("aria-hidden") === "true") {
		return null;
	}
	return widget;
}

export function isMonacoFindWidgetOpen(root: ParentNode | null | undefined): boolean {
	return getOpenMonacoFindWidget(root) !== null;
}

export function closeMonacoFindWidget(root: ParentNode | null | undefined): boolean {
	const widget = getOpenMonacoFindWidget(root);
	if (!widget) return false;
	const closeButton = widget.querySelector<HTMLElement>(".codicon-widget-close");
	if (!closeButton) return false;
	closeButton.click();
	return true;
}
