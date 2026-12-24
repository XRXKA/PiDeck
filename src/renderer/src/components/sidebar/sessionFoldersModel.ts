/**
 * 项目内会话目录树装配模型（纯函数，可单测）。
 *
 * - 支持多级嵌套（parentId），带防环与最大深度保护；
 * - 失效会话引用（已删除 / 未加载）不展示、也不计入根列表隐藏集合（避免两边都消失）；
 * - 搜索时返回全量匹配节点，并忽略折叠态（用户搜名字总能找回目录内的会话）；
 * - 同一项目下每个会话最多归属一个目录。
 */
import { SESSION_FOLDER_MAX_DEPTH, type SessionFolder } from "../../../../shared/types/sessionFolders";
import { SESSION_TAB_DRAG_MIME } from "../../utils/sessionSplitEdge";

export type SessionFolderTreeNode = {
	folder: SessionFolder;
	depth: number;
	children: SessionFolderTreeNode[];
	/** 本目录直属且当前存活/可见的会话 id（按目录内记录顺序去重）。 */
	directSessionIds: string[];
	/** 含所有子孙目录在内的存活/可见会话总数。 */
	totalSessionCount: number;
	/** 含所有子孙目录在内的存活/可见会话 id（用于 pending Ask 汇总等）。 */
	subtreeSessionIds: string[];
};

export type SessionFolderOption = {
	id: string;
	name: string;
	depth: number;
	/** 完整路径展示（如 `后端 / 性能排查`）。 */
	pathLabel: string;
};

/** 构建某个项目下的嵌套目录树。 */
export function buildProjectFolderTree(
	folders: readonly SessionFolder[],
	projectId: string,
	availableSessionIds: ReadonlySet<string>,
	options?: {
		/** 搜索词非空时，仅保留自身或子孙命中搜索的目录分支。 */
		matchedSessionIds?: ReadonlySet<string>;
		/** 目录名搜索匹配（命中则整棵目录节点保留）。 */
		searchQuery?: string;
	},
): SessionFolderTreeNode[] {
	const projectFolders = folders.filter((folder) => folder.projectId === projectId);
	if (projectFolders.length === 0) return [];

	const byParent = new Map<string | null, SessionFolder[]>();
	for (const folder of projectFolders) {
		const list = byParent.get(folder.parentId) ?? [];
		list.push(folder);
		byParent.set(folder.parentId, list);
	}
	for (const list of byParent.values()) {
		list.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
	}

	const query = options?.searchQuery?.trim().toLowerCase() ?? "";
	const matchedSessionIds = options?.matchedSessionIds;
	const visited = new Set<string>();

	const buildNode = (folder: SessionFolder, depth: number): SessionFolderTreeNode | null => {
		if (visited.has(folder.id) || depth > SESSION_FOLDER_MAX_DEPTH) return null;
		visited.add(folder.id);

		const nameMatches = query.length > 0 && folder.name.toLowerCase().includes(query);
		const seenSessions = new Set<string>();
		const directSessionIds: string[] = [];
		for (const sessionId of folder.sessionIds) {
			if (seenSessions.has(sessionId) || !availableSessionIds.has(sessionId)) continue;
			if (query.length > 0 && !nameMatches && matchedSessionIds && !matchedSessionIds.has(sessionId)) continue;
			seenSessions.add(sessionId);
			directSessionIds.push(sessionId);
		}

		const childFolders = byParent.get(folder.id) ?? [];
		const children: SessionFolderTreeNode[] = [];
		for (const child of childFolders) {
			const built = buildNode(child, depth + 1);
			if (built) children.push(built);
		}

		if (query.length > 0 && !nameMatches && directSessionIds.length === 0 && children.length === 0) {
			return null;
		}

		const subtreeSet = new Set<string>(directSessionIds);
		for (const child of children) {
			for (const id of child.subtreeSessionIds) subtreeSet.add(id);
		}

		return {
			folder,
			depth,
			children,
			directSessionIds,
			totalSessionCount: subtreeSet.size,
			subtreeSessionIds: [...subtreeSet],
		};
	};

	const byId = new Set(projectFolders.map((folder) => folder.id));
	const roots: SessionFolder[] = [];
	for (const folder of projectFolders) {
		if (folder.parentId === null || !byId.has(folder.parentId)) roots.push(folder);
	}
	roots.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));

	const result: SessionFolderTreeNode[] = [];
	for (const root of roots) {
		const built = buildNode(root, 1);
		if (built) result.push(built);
	}
	return result;
}

/** 收集已被目录树展示的会话 id：只有真正挂在树里的会话才从项目根列表收起。 */
export function collectFolderedSessionIds(nodes: readonly SessionFolderTreeNode[]): ReadonlySet<string> {
	const ids = new Set<string>();
	const walk = (list: readonly SessionFolderTreeNode[]) => {
		for (const node of list) {
			for (const id of node.directSessionIds) ids.add(id);
			walk(node.children);
		}
	};
	walk(nodes);
	return ids;
}

/** 项目根列表是否隐藏某会话：已在目录内且无搜索词时收起。 */
export function shouldHideFolderedSession(sessionId: string | undefined, folderedSessionIds: ReadonlySet<string> | undefined, search: string): boolean {
	if (!sessionId || !folderedSessionIds?.has(sessionId)) return false;
	return search.trim().length === 0;
}

/** 查询某会话在指定项目中当前所属目录 id（无则返回 null）。 */
export function findSessionFolderId(folders: readonly SessionFolder[], projectId: string, sessionId: string): string | null {
	for (const folder of folders) {
		if (folder.projectId === projectId && folder.sessionIds.includes(sessionId)) return folder.id;
	}
	return null;
}

/** 拍平某个项目下的所有目录为缩进选项（供「移动到目录」菜单使用）。 */
export function flattenFolderOptions(folders: readonly SessionFolder[], projectId: string): SessionFolderOption[] {
	const projectFolders = folders.filter((folder) => folder.projectId === projectId);
	if (projectFolders.length === 0) return [];
	const byParent = new Map<string | null, SessionFolder[]>();
	const byId = new Set(projectFolders.map((f) => f.id));
	for (const folder of projectFolders) {
		const key = folder.parentId !== null && byId.has(folder.parentId) ? folder.parentId : null;
		const list = byParent.get(key) ?? [];
		list.push(folder);
		byParent.set(key, list);
	}
	for (const list of byParent.values()) {
		list.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
	}
	const result: SessionFolderOption[] = [];
	const visited = new Set<string>();
	const walk = (parentId: string | null, depth: number, prefix: string) => {
		if (depth > SESSION_FOLDER_MAX_DEPTH) return;
		for (const folder of byParent.get(parentId) ?? []) {
			if (visited.has(folder.id)) continue;
			visited.add(folder.id);
			const pathLabel = prefix ? `${prefix} / ${folder.name}` : folder.name;
			result.push({ id: folder.id, name: folder.name, depth, pathLabel });
			walk(folder.id, depth + 1, pathLabel);
		}
	};
	walk(null, 1, "");
	return result;
}

/** 获取指定目录的当前深度（1 起算）。 */
export function getFolderDepth(folders: readonly SessionFolder[], folderId: string): number {
	const byId = new Map(folders.map((folder) => [folder.id, folder]));
	let depth = 0;
	let cursor: string | null = folderId;
	const visited = new Set<string>();
	while (cursor !== null) {
		if (visited.has(cursor)) return SESSION_FOLDER_MAX_DEPTH + 1;
		visited.add(cursor);
		const folder = byId.get(cursor);
		if (!folder) break;
		depth += 1;
		cursor = folder.parentId;
	}
	return depth;
}

/** 判断拖拽事件是否携带会话 Tab/侧栏行的自定义 MIME（dragover 阶段无法读 getData）。 */
export function isSessionDragEvent(dataTransfer: Pick<DataTransfer, "types"> | null | undefined): boolean {
	if (!dataTransfer?.types) return false;
	return Array.from(dataTransfer.types).includes(SESSION_TAB_DRAG_MIME);
}

/** 从 drop 事件提取并校验会话 id，拒绝跨项目或非法拖拽数据。 */
export function resolveDroppedSessionId(dataTransfer: Pick<DataTransfer, "getData"> | null | undefined, validSessionIds: ReadonlySet<string>): string | null {
	if (!dataTransfer) return null;
	const raw = dataTransfer.getData(SESSION_TAB_DRAG_MIME) || dataTransfer.getData("text/plain");
	const sessionId = raw.trim();
	if (!sessionId || !validSessionIds.has(sessionId)) return null;
	return sessionId;
}

/** 构建某个项目下草稿会话的排序序位表（供目录内草稿与根列表同序排列）。 */
export function buildDraftRankMap<T extends { id: string }>(drafts: readonly T[], compare: (a: T, b: T) => number): { byId: Map<string, T>; rankById: Map<string, number> } {
	const byId = new Map<string, T>();
	const rankById = new Map<string, number>();
	[...drafts].sort(compare).forEach((draft, index) => {
		byId.set(draft.id, draft);
		rankById.set(draft.id, index);
	});
	return { byId, rankById };
}

/**
 * 按侧栏当前排序序位重排目录内会话 id：
 * 草稿优先（与项目根列表一致），其余按 `rankById`（来自 getProjectAgentSessionDisplay）升序。
 */
export function orderFolderSessionIds(sessionIds: readonly string[], rankById: ReadonlyMap<string, number>, draftRankById?: ReadonlyMap<string, number>): string[] {
	if (sessionIds.length <= 1) return [...sessionIds];
	return [...sessionIds].sort((a, b) => {
		const aDraft = draftRankById?.get(a);
		const bDraft = draftRankById?.get(b);
		if (aDraft !== undefined && bDraft !== undefined) return aDraft - bDraft;
		if (aDraft !== undefined) return -1;
		if (bDraft !== undefined) return 1;
		const aRank = rankById.get(a) ?? Number.MAX_SAFE_INTEGER;
		const bRank = rankById.get(b) ?? Number.MAX_SAFE_INTEGER;
		return aRank - bRank;
	});
}
