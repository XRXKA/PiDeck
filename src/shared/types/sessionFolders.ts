/**
 * 项目内会话目录（多级嵌套文件夹）的共享契约。
 *
 * 目录是 PiDeck 自己的本地整理数据（`<userData>/session-folders.json`），**不写入 pi 会话文件、
 * 不改 pi 协议、不依赖宿主插件**。同一项目下每个会话最多归属一个目录；删除目录只把子目录上移
 * 一级、直属会话回到项目根，永不删除会话本身。失效引用由渲染层按 catalog 过滤。
 */

/** 目录名称最大字符数。 */
export const SESSION_FOLDER_NAME_MAX_CHARS = 80;
/** 跨所有项目的目录总数上限。 */
export const SESSION_FOLDER_COUNT_LIMIT = 500;
/** 目录最大嵌套层级（1 = 项目直属目录，8 = 最多 8 层）。 */
export const SESSION_FOLDER_MAX_DEPTH = 8;
/** 单个目录内会话引用上限。 */
export const SESSION_FOLDER_SESSION_LIMIT = 20_000;
/** id / projectId / sessionId 等元信息长度上限。 */
export const SESSION_FOLDER_META_MAX_CHARS = 200;

export type SessionFolder = {
	id: string;
	projectId: string;
	/** 父目录 id；null 表示位于项目根目录。 */
	parentId: string | null;
	name: string;
	createdAt: number;
	/** 归属本目录的会话 id 引用（去重；同一项目内一个会话最多出现在一个目录中）。 */
	sessionIds: string[];
};

export type CreateSessionFolderInput = {
	projectId: string;
	parentId?: string | null;
	name: string;
	/** 可选：创建后立刻移入本目录的会话 id。 */
	sessionId?: string;
};

export type RenameSessionFolderInput = {
	folderId: string;
	name: string;
};

export type MoveSessionToFolderInput = {
	projectId: string;
	sessionId: string;
	/** 目标目录 id；null 表示移出目录、回到项目根目录。 */
	folderId: string | null;
};
