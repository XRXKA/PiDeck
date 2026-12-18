/**
 * 文件查看器顶栏 ↔ 编辑器（Monaco / Markra）的阅读高亮桥接。
 * 支持多标签页保活：按当前可见激活的实例路由，避免跨模块切换后失效或串台。
 */

export type EditorHighlightHandlers = {
	toggleSelection: () => number;
	clearAll: () => number;
};

type HighlightRegistration = {
	handlers: EditorHighlightHandlers;
	isActive: () => boolean;
};

let legacyHandlers: EditorHighlightHandlers | null = null;
const registrations: HighlightRegistration[] = [];

export function setEditorHighlightHandlers(next: EditorHighlightHandlers | null): void {
	legacyHandlers = next;
}

export function registerEditorHighlightHandlers(handlers: EditorHighlightHandlers, isActive: () => boolean): () => void {
	const entry: HighlightRegistration = { handlers, isActive };
	registrations.push(entry);
	return () => {
		const idx = registrations.lastIndexOf(entry);
		if (idx >= 0) registrations.splice(idx, 1);
	};
}

function resolveActiveHandlers(): EditorHighlightHandlers | null {
	for (let i = registrations.length - 1; i >= 0; i -= 1) {
		if (registrations[i].isActive()) return registrations[i].handlers;
	}
	return legacyHandlers;
}

export function requestEditorToggleHighlight(): number | null {
	const active = resolveActiveHandlers();
	return active ? active.toggleSelection() : null;
}

export function requestEditorClearHighlights(): number | null {
	const active = resolveActiveHandlers();
	return active ? active.clearAll() : null;
}
