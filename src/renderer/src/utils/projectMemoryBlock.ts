/**
 * 受管 AGENTS.md 项目记忆块工具（阶段 3 纯函数，无 IO）：
 * 只读写标记之间的受管区块，区块外的用户手写内容字节级保留；
 * 重复写入或中途重试均幂等收敛到同一结果。
 */

export const PROJECT_MEMORY_START = "<!-- pideck:project-memory:start -->";
export const PROJECT_MEMORY_END = "<!-- pideck:project-memory:end -->";

export type ProjectMemoryEntry = {
	title: string;
	detail: string;
};

/** 从 AGENTS.md 文本中读取受管区块内的条目（兼容 `- title: detail` / `- detail`）。 */
export function readManagedProjectMemory(content: string): ProjectMemoryEntry[] {
	const startIdx = content.indexOf(PROJECT_MEMORY_START);
	const endIdx = content.indexOf(PROJECT_MEMORY_END);
	if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) return [];
	const body = content.slice(startIdx + PROJECT_MEMORY_START.length, endIdx);
	const entries: ProjectMemoryEntry[] = [];
	for (const rawLine of body.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line.startsWith("- ")) continue;
		const text = line.slice(2).trim();
		if (!text) continue;
		const sep = text.indexOf("：");
		const colonSep = sep >= 0 ? sep : text.indexOf(": ");
		if (colonSep > 0) {
			const offset = sep >= 0 ? 1 : 2;
			entries.push({ title: text.slice(0, colonSep).trim(), detail: text.slice(colonSep + offset).trim() });
		} else {
			entries.push({ title: "", detail: text });
		}
	}
	return entries;
}

function formatEntryLine(entry: ProjectMemoryEntry): string {
	const title = entry.title.trim();
	const detail = entry.detail.trim().replace(/\r?\n/g, " ");
	return title ? `- ${title}：${detail}` : `- ${detail}`;
}

/**
 * 将条目幂等写入/更新到 AGENTS.md 受管区块：
 * - 按 `title || detail` 去重（新条目覆盖同键旧条目）；
 * - 若不存在受管区块，追加到文件末尾；
 * - 若已存在受管区块，仅替换标记区间，区块外内容完全保留。
 */
export function upsertManagedProjectMemory(content: string, incoming: readonly ProjectMemoryEntry[], heading = "## PiDeck 协作记忆"): string {
	const existing = readManagedProjectMemory(content);
	const merged: ProjectMemoryEntry[] = [];
	const indexByKey = new Map<string, number>();

	for (const item of [...existing, ...incoming]) {
		const title = item.title.trim();
		const detail = item.detail.trim();
		if (!detail) continue;
		const key = title || detail;
		const hit = indexByKey.get(key);
		if (hit !== undefined) {
			merged[hit] = { title, detail };
		} else {
			indexByKey.set(key, merged.length);
			merged.push({ title, detail });
		}
	}

	const eol = content.includes("\r\n") ? "\r\n" : "\n";
	const block = [PROJECT_MEMORY_START, heading, "", ...merged.map(formatEntryLine), PROJECT_MEMORY_END].join(eol);

	const startIdx = content.indexOf(PROJECT_MEMORY_START);
	const endIdx = content.indexOf(PROJECT_MEMORY_END);
	if (startIdx >= 0 && endIdx > startIdx) {
		return `${content.slice(0, startIdx)}${block}${content.slice(endIdx + PROJECT_MEMORY_END.length)}`;
	}
	if (!content.trim()) return `${block}${eol}`;
	const trimmedEnd = content.replace(/\s+$/, "");
	return `${trimmedEnd}${eol}${eol}${block}${eol}`;
}
