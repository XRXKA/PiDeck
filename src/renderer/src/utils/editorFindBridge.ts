/**
 * 文件面板 ↔ 编辑器的查找快捷键仲裁。
 *
 * 支持多个保活编辑器实例（Monaco / Markra / Docx）同时挂载：
 * 每个实例注册自己的 handler，仅当自身处于可见激活态（非 `.hidden`）时返回 true 接管。
 */

type FindHandler = () => boolean;

let legacyHandler: FindHandler | null = null;
const registeredHandlers: FindHandler[] = [];

/** 兼容旧的单槽注册入口。 */
export function setEditorFindHandler(next: FindHandler | null): void {
	legacyHandler = next;
}

/** 按组件实例注册查找处理器，返回清理函数。 */
export function registerEditorFindHandler(fn: FindHandler): () => void {
	registeredHandlers.push(fn);
	return () => {
		const idx = registeredHandlers.lastIndexOf(fn);
		if (idx >= 0) registeredHandlers.splice(idx, 1);
	};
}

/** 请求在活动编辑器里打开查找面板；true = 已接管，调用方应让出快捷键。 */
export function requestEditorFind(): boolean {
	for (let i = registeredHandlers.length - 1; i >= 0; i -= 1) {
		if (registeredHandlers[i]()) return true;
	}
	return legacyHandler?.() ?? false;
}
