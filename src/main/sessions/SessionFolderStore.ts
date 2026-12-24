/**
 * 项目内会话目录存储：`<userData>/session-folders.json`（路径由装配层注入，便于测试）。
 *
 * 与 SessionGroupStore 同一套持久化骨架（串行写队列 + tmp/rename 原子写 + 坏文件重建）：
 * - 支持多级嵌套（parentId），严格拦截跨项目父子、自环、成环和超过最大深度；
 * - 同一项目内一个会话最多归属一个目录（moveSession 会先从同项目其他目录摘除）；
 * - 删除目录只把直属子目录上移到父级、直属会话回到项目根，永不删除会话文件或记录。
 */
import { randomUUID } from "node:crypto";
import { rename, writeFile } from "node:fs/promises";
import { SESSION_FOLDER_COUNT_LIMIT, SESSION_FOLDER_MAX_DEPTH, SESSION_FOLDER_META_MAX_CHARS, SESSION_FOLDER_NAME_MAX_CHARS, SESSION_FOLDER_SESSION_LIMIT, type CreateSessionFolderInput, type MoveSessionToFolderInput, type RenameSessionFolderInput, type SessionFolder } from "../../shared/types/sessionFolders";
import { readRepairableJsonFile } from "../persistence/durableJsonStore";

const STORE_VERSION = 1;

type PersistedSessionFolderState = {
	version: number;
	folders: SessionFolder[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeId(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed ? trimmed.slice(0, SESSION_FOLDER_META_MAX_CHARS) : null;
}

function normalizeName(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed ? trimmed.slice(0, SESSION_FOLDER_NAME_MAX_CHARS) : null;
}

function normalizeSessionIds(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const result: string[] = [];
	for (const candidate of value) {
		const id = normalizeId(candidate);
		if (!id || seen.has(id)) continue;
		seen.add(id);
		result.push(id);
		if (result.length >= SESSION_FOLDER_SESSION_LIMIT) break;
	}
	return result;
}

function cloneFolder(folder: SessionFolder): SessionFolder {
	return { ...folder, sessionIds: [...folder.sessionIds] };
}

function computeDepth(folderById: ReadonlyMap<string, SessionFolder>, parentId: string | null, projectId: string): number {
	let depth = 1;
	let cursor = parentId;
	const visited = new Set<string>();
	while (cursor !== null) {
		if (visited.has(cursor)) return Number.POSITIVE_INFINITY;
		visited.add(cursor);
		const parent = folderById.get(cursor);
		if (!parent || parent.projectId !== projectId) break;
		depth += 1;
		cursor = parent.parentId;
	}
	return depth;
}

function normalizeState(raw: unknown): PersistedSessionFolderState {
	const empty: PersistedSessionFolderState = { version: STORE_VERSION, folders: [] };
	if (!isRecord(raw) || !Array.isArray(raw.folders)) return empty;
	const seenIds = new Set<string>();
	const folders: SessionFolder[] = [];
	for (const item of raw.folders) {
		if (!isRecord(item)) continue;
		const id = normalizeId(item.id);
		const projectId = normalizeId(item.projectId);
		const name = normalizeName(item.name);
		if (!id || !projectId || !name || seenIds.has(id)) continue;
		seenIds.add(id);
		const parentId = item.parentId === null || item.parentId === undefined ? null : normalizeId(item.parentId);
		const createdAt = typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : Date.now();
		folders.push({
			id,
			projectId,
			parentId: parentId === id ? null : parentId,
			name,
			createdAt,
			sessionIds: normalizeSessionIds(item.sessionIds),
		});
		if (folders.length >= SESSION_FOLDER_COUNT_LIMIT) break;
	}

	// 断链与成环修复：父目录不存在/跨项目/成环/超深 → 提回项目根，保证内存树永远是合法森林。
	const byId = new Map(folders.map((folder) => [folder.id, folder]));
	for (const folder of folders) {
		if (folder.parentId === null) continue;
		const parent = byId.get(folder.parentId);
		if (!parent || parent.projectId !== folder.projectId || computeDepth(byId, folder.parentId, folder.projectId) > SESSION_FOLDER_MAX_DEPTH) {
			folder.parentId = null;
		}
	}

	// 同项目会话唯一归属：保留先出现的目录归属，去掉后续重复引用。
	const assignedByProject = new Map<string, Set<string>>();
	for (const folder of folders) {
		let assigned = assignedByProject.get(folder.projectId);
		if (!assigned) {
			assigned = new Set<string>();
			assignedByProject.set(folder.projectId, assigned);
		}
		folder.sessionIds = folder.sessionIds.filter((sessionId) => {
			if (assigned.has(sessionId)) return false;
			assigned.add(sessionId);
			return true;
		});
	}

	return { version: STORE_VERSION, folders };
}

export class SessionFolderStore {
	private state: PersistedSessionFolderState = { version: STORE_VERSION, folders: [] };
	private writeChain: Promise<void> = Promise.resolve();
	private readonly listeners = new Set<() => void>();

	constructor(private readonly filePath: string) {}

	onChanged(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emitChanged(): void {
		for (const listener of this.listeners) listener();
	}

	async load(): Promise<void> {
		const raw = await readRepairableJsonFile(this.filePath);
		this.state = normalizeState(raw);
		// 避免渲染进程启动时先调 list() 拿到空数组，加载完补一次广播触发同步。
		if (this.state.folders.length > 0) this.emitChanged();
	}

	list(): SessionFolder[] {
		return this.state.folders.map(cloneFolder);
	}

	private persist(next: PersistedSessionFolderState): Promise<void> {
		const task = this.writeChain.then(async () => {
			const tmpPath = `${this.filePath}.tmp`;
			await writeFile(tmpPath, JSON.stringify(next, null, 2), "utf8");
			await rename(tmpPath, this.filePath);
			this.state = next;
			this.emitChanged();
		});
		this.writeChain = task.catch(() => undefined);
		return task;
	}

	async create(input: CreateSessionFolderInput): Promise<SessionFolder[]> {
		const projectId = normalizeId(input.projectId);
		const name = normalizeName(input.name);
		if (!projectId || !name) throw new Error("invalid-session-folder");
		const parentId = input.parentId === null || input.parentId === undefined ? null : normalizeId(input.parentId);
		const moveSessionId = input.sessionId !== undefined ? normalizeId(input.sessionId) : null;

		const folders = this.state.folders.map(cloneFolder);
		if (folders.length >= SESSION_FOLDER_COUNT_LIMIT) throw new Error("session-folder-limit");

		const byId = new Map(folders.map((folder) => [folder.id, folder]));
		if (parentId !== null) {
			const parent = byId.get(parentId);
			if (!parent || parent.projectId !== projectId) throw new Error("session-folder-parent-not-found");
			if (computeDepth(byId, parentId, projectId) > SESSION_FOLDER_MAX_DEPTH) throw new Error("session-folder-max-depth");
		}

		if (moveSessionId) {
			for (const folder of folders) {
				if (folder.projectId === projectId) folder.sessionIds = folder.sessionIds.filter((id) => id !== moveSessionId);
			}
		}

		folders.push({
			id: randomUUID(),
			projectId,
			parentId,
			name,
			createdAt: Date.now(),
			sessionIds: moveSessionId ? [moveSessionId] : [],
		});

		await this.persist({ version: STORE_VERSION, folders });
		return this.list();
	}

	async rename(input: RenameSessionFolderInput): Promise<SessionFolder[]> {
		const folderId = normalizeId(input.folderId);
		const name = normalizeName(input.name);
		if (!folderId || !name) throw new Error("invalid-session-folder");

		const folders = this.state.folders.map(cloneFolder);
		const target = folders.find((folder) => folder.id === folderId);
		if (!target) throw new Error("session-folder-not-found");
		target.name = name;

		await this.persist({ version: STORE_VERSION, folders });
		return this.list();
	}

	async delete(folderIdInput: string): Promise<SessionFolder[]> {
		const folderId = normalizeId(folderIdInput);
		if (!folderId) throw new Error("invalid-session-folder");

		const target = this.state.folders.find((folder) => folder.id === folderId);
		if (!target) return this.list();

		// 非破坏式删除：直属子目录上移到被删目录的 parentId，直属会话自动回到项目根目录。
		const folders = this.state.folders.filter((folder) => folder.id !== folderId).map((folder) => (folder.parentId === folderId ? { ...cloneFolder(folder), parentId: target.parentId } : cloneFolder(folder)));

		await this.persist({ version: STORE_VERSION, folders });
		return this.list();
	}

	async moveSession(input: MoveSessionToFolderInput): Promise<SessionFolder[]> {
		const projectId = normalizeId(input.projectId);
		const sessionId = normalizeId(input.sessionId);
		if (!projectId || !sessionId) throw new Error("invalid-session-folder");
		const folderId = input.folderId === null ? null : normalizeId(input.folderId);

		const folders = this.state.folders.map(cloneFolder);
		const target = folderId === null ? null : (folders.find((folder) => folder.id === folderId && folder.projectId === projectId) ?? null);
		if (folderId !== null && !target) throw new Error("session-folder-not-found");

		for (const folder of folders) {
			if (folder.projectId === projectId) folder.sessionIds = folder.sessionIds.filter((id) => id !== sessionId);
		}
		if (target) {
			if (target.sessionIds.length >= SESSION_FOLDER_SESSION_LIMIT) throw new Error("session-folder-session-limit");
			target.sessionIds.push(sessionId);
		}

		await this.persist({ version: STORE_VERSION, folders });
		return this.list();
	}

	/**
	 * fork/编辑重发产生新会话 id 时继承原会话所在目录。
	 * - replaceSource=true（尾部重发/编辑，旧会话被打 supersededBy 隐藏）：原地替换旧 id；
	 * - replaceSource=false（分支保留，新旧并存）：保留旧 id 并在其后插入新 id。
	 * 原会话不在任何目录时直接返回 false（不写盘、不广播）。
	 */
	async inheritSession(input: { sourceSessionId: string; targetSessionId: string; replaceSource: boolean }): Promise<boolean> {
		const sourceId = normalizeId(input.sourceSessionId);
		const targetId = normalizeId(input.targetSessionId);
		if (!sourceId || !targetId || sourceId === targetId) return false;

		const folders = this.state.folders.map(cloneFolder);
		const sourceFolder = folders.find((folder) => folder.sessionIds.includes(sourceId));
		if (!sourceFolder) return false;

		for (const folder of folders) {
			if (folder.projectId === sourceFolder.projectId) {
				folder.sessionIds = folder.sessionIds.filter((id) => id !== targetId);
			}
		}

		const idx = sourceFolder.sessionIds.indexOf(sourceId);
		if (idx < 0) return false;
		if (input.replaceSource) {
			sourceFolder.sessionIds[idx] = targetId;
		} else {
			if (sourceFolder.sessionIds.length >= SESSION_FOLDER_SESSION_LIMIT) return false;
			sourceFolder.sessionIds.splice(idx + 1, 0, targetId);
		}

		await this.persist({ version: STORE_VERSION, folders });
		return true;
	}
}

let activeSessionFolderStore: SessionFolderStore | null = null;

/** 绑定进程级目录存储（由 agentsStack 装配时调用一次），供 fork 命令层迁移目录归属。 */
export function bindActiveSessionFolderStore(store: SessionFolderStore | null): void {
	activeSessionFolderStore = store;
}

export async function inheritActiveSessionFolderOnFork(input: { sourceSessionId: string; targetSessionId: string; replaceSource: boolean }): Promise<boolean> {
	if (!activeSessionFolderStore) return false;
	return activeSessionFolderStore.inheritSession(input);
}
