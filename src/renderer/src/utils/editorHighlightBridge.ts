/**
 * 文件查看器顶栏 ↔ CodeMirror 编辑器的阅读高亮桥接。
 * 只做回调注册，不 import CodeMirror，保持编辑器懒加载分包边界。
 */

export type EditorHighlightHandlers = {
	toggleSelection: () => number;
	clearAll: () => number;
};

let handlers: EditorHighlightHandlers | null = null;

export function setEditorHighlightHandlers(next: EditorHighlightHandlers | null): void {
	handlers = next;
}

export function requestEditorToggleHighlight(): number | null {
	return handlers ? handlers.toggleSelection() : null;
}

export function requestEditorClearHighlights(): number | null {
	return handlers ? handlers.clearAll() : null;
}
