import type { ProjectFileAccessScope, ProjectFileTarget } from "../../../shared/types";

/**
 * 编辑器文件 Tab 的 VS Code 式预览/常驻策略（纯函数）。
 *
 * - preview：单击打开；至多一个预览 Tab，再点其它文件会替换它
 * - permanent：双击打开，或对预览 Tab 再双击晋升；不再被预览替换挤掉
 *
 * 与 sessionTabs 同语义；身份用 tabId（打开时由 hook 生成）。「同一文件」同时包含
 * path、tabKey 和项目授权：嵌套项目可指向同一宿主路径，但不能复用 Tab 后覆盖 scope，
 * 否则 FileDiffViewer 会重新加载并丢失旧 Tab 尚未落盘的编辑状态。
 */

export type EditorTabOpenMode = "preview" | "permanent";

export type EditorTabIdentity = {
	id: string;
	filePath: string;
	fileTarget?: ProjectFileTarget;
	tabKey?: string;
	fileAccessScope?: ProjectFileAccessScope;
};

function sameFile(a: EditorTabIdentity, b: EditorTabIdentity): boolean {
	const sameTarget = a.fileTarget || b.fileTarget ? a.fileTarget?.projectId === b.fileTarget?.projectId && a.fileTarget?.relativePath === b.fileTarget?.relativePath : a.filePath === b.filePath;
	return sameTarget && a.tabKey === b.tabKey && a.fileAccessScope?.projectId === b.fileAccessScope?.projectId;
}

/**
 * 预览打开：已有常驻同文件则只回传其 id（不改列表）；
 * 否则替换旧预览 Tab，登记新预览。
 */
export function openPreviewEditorTab<T extends EditorTabIdentity>(tabs: readonly T[], previewId: string | null, nextTab: T): { tabs: T[]; previewId: string | null; activeId: string } {
	const resident = tabs.find((tab) => sameFile(tab, nextTab) && tab.id !== previewId);
	if (resident) {
		return { tabs: [...tabs], previewId, activeId: resident.id };
	}
	const existingPreview = previewId ? tabs.find((tab) => tab.id === previewId) : undefined;
	if (existingPreview && sameFile(existingPreview, nextTab)) {
		return { tabs: [...tabs], previewId, activeId: existingPreview.id };
	}

	let next = tabs.filter((tab) => tab.id !== previewId);
	const already = next.find((tab) => sameFile(tab, nextTab));
	if (already) {
		return { tabs: next, previewId: already.id, activeId: already.id };
	}
	next = [...next, nextTab];
	return { tabs: next, previewId: nextTab.id, activeId: nextTab.id };
}

/**
 * 常驻打开：同文件已在列表则聚焦并取消其预览标记；
 * 否则追加，且若当前有其它预览保持不变。
 */
export function openPermanentEditorTab<T extends EditorTabIdentity>(tabs: readonly T[], previewId: string | null, nextTab: T): { tabs: T[]; previewId: string | null; activeId: string } {
	const existing = tabs.find((tab) => sameFile(tab, nextTab));
	if (existing) {
		return {
			tabs: [...tabs],
			previewId: previewId === existing.id ? null : previewId,
			activeId: existing.id,
		};
	}
	return {
		tabs: [...tabs, nextTab],
		previewId,
		activeId: nextTab.id,
	};
}

/** 双击预览 Tab → 常驻 */
export function promotePreviewEditorTab(previewId: string | null, tabId: string): string | null {
	return previewId === tabId ? null : previewId;
}

function splitPathSegments(filePath: string): string[] {
	return filePath.split(/[/\\]+/).filter(Boolean);
}

/**
 * 为编辑器 Tab 生成显示标签：
 * - 无同名冲突时只显示文件名（保持紧凑）；
 * - 多个不同路径的同名文件同时打开时，自动追加最短唯一父目录（VS Code 风格），
 *   例如 `05_BFD.md · CLI-Guide` / `05_BFD.md · ISCLI-Guide`。
 */
export function buildEditorTabLabels(tabs: readonly { id: string; filePath: string; label?: string; fileTarget?: Pick<ProjectFileTarget, "projectId" | "relativePath"> }[]): Map<string, string> {
	const result = new Map<string, string>();
	const groups = new Map<string, Array<{ id: string; baseName: string; dirSegments: string[]; projectId?: string }>>();

	for (const tab of tabs) {
		if (tab.label) {
			result.set(tab.id, tab.label);
			continue;
		}
		const segments = splitPathSegments(tab.filePath);
		const baseName = segments.at(-1) ?? tab.filePath;
		const key = baseName.toLowerCase();
		const bucket = groups.get(key) ?? [];
		bucket.push({
			id: tab.id,
			baseName,
			dirSegments: segments.slice(0, -1),
			projectId: tab.fileTarget?.projectId,
		});
		groups.set(key, bucket);
	}

	for (const bucket of groups.values()) {
		if (bucket.length === 1) {
			result.set(bucket[0].id, bucket[0].baseName);
			continue;
		}
		const maxDepth = bucket.reduce((max, item) => Math.max(max, item.dirSegments.length), 0);
		let chosenDepth = maxDepth;
		for (let depth = 1; depth <= maxDepth; depth += 1) {
			const seen = new Set<string>();
			let unique = true;
			for (const item of bucket) {
				const suffix = item.dirSegments.length === 0 ? "." : item.dirSegments.slice(-depth).join("/");
				const normalized = suffix.toLowerCase();
				if (seen.has(normalized)) {
					unique = false;
					break;
				}
				seen.add(normalized);
			}
			if (unique) {
				chosenDepth = depth;
				break;
			}
		}

		const suffixCounts = new Map<string, number>();
		const rawSuffixes = bucket.map((item) => {
			const suffix = item.dirSegments.length === 0 ? "." : item.dirSegments.slice(-Math.max(1, chosenDepth)).join("/");
			const key = suffix.toLowerCase();
			suffixCounts.set(key, (suffixCounts.get(key) ?? 0) + 1);
			return suffix;
		});

		for (let i = 0; i < bucket.length; i += 1) {
			const item = bucket[i];
			const suffix = rawSuffixes[i];
			const disambiguator = (suffixCounts.get(suffix.toLowerCase()) ?? 0) > 1 && item.projectId ? `${item.projectId}/${suffix}` : suffix;
			result.set(item.id, `${item.baseName} · ${disambiguator}`);
		}
	}

	return result;
}
