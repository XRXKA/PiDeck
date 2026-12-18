import type { FileTreeNode } from "../../../shared/types";

export function normalizeRepoRelativePath(value: string): string {
	return value.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function isSameOrDescendant(path: string, parent: string): boolean {
	if (!parent) return true;
	return path === parent || path.startsWith(`${parent}/`);
}

function isStrictAncestor(path: string, target: string): boolean {
	if (!target) return false;
	if (!path) return true;
	return target.startsWith(`${path}/`);
}

/**
 * 按当前可见仓库 / Worktree 过滤文件树：
 * - 保持完整的树形结构，仅裁剪被隐藏或不匹配当前筛选的仓库分支；
 * - 若可见仓库位于深层子目录（如 `.worktrees/repo/ISSUE-1`），保留沿途祖先目录节点。
 */
export function filterFileTreeByRepos(nodes: readonly FileTreeNode[], visibleRepoPaths: readonly string[], hiddenRepoPaths: readonly string[]): FileTreeNode[] {
	const visible = visibleRepoPaths.map(normalizeRepoRelativePath);
	const hidden = hiddenRepoPaths.map(normalizeRepoRelativePath);
	const hasRootVisible = visible.includes("");
	const hiddenSet = new Set(hidden);

	const filterList = (items: readonly FileTreeNode[]): FileTreeNode[] => {
		const out: FileTreeNode[] = [];
		for (const node of items) {
			const rel = normalizeRepoRelativePath(node.relativePath);
			if (hiddenSet.has(rel)) continue;

			const directlyVisible = visible.some((repoPath) => repoPath !== "" && isSameOrDescendant(rel, repoPath));
			const ancestorOfVisible = node.type === "directory" && visible.some((repoPath) => repoPath !== "" && isStrictAncestor(rel, repoPath));
			const keptByRoot = hasRootVisible && !hidden.some((h) => h !== "" && isSameOrDescendant(rel, h));

			if (!directlyVisible && !ancestorOfVisible && !keptByRoot) {
				continue;
			}

			if (node.type === "directory" && node.children) {
				const filteredChildren = filterList(node.children);
				out.push(filteredChildren === node.children ? node : { ...node, children: filteredChildren });
			} else {
				out.push(node);
			}
		}
		return out;
	};

	return filterList(nodes);
}

const WINDOWS_ABS_RE = /^[A-Za-z]:\//;
const PROJECT_FILE_KEY_RE = /^project:[^\u0000]+\u0000([\s\S]*)$/;

/**
 * 将当前激活编辑器文件路径转换为项目内的父目录相对路径（"" 表示项目根目录）。
 * 项目外文件或无法归属到当前项目时返回 null。
 */
export function resolveActiveFileRelativeDir(activeFilePath: string | null, projectRoot?: string): string | null {
	if (!activeFilePath) return null;
	const keyMatch = PROJECT_FILE_KEY_RE.exec(activeFilePath);
	const rawPath = keyMatch ? keyMatch[1] : activeFilePath;
	const normalizedFile = rawPath.replace(/\\/g, "/");
	const isAbs = normalizedFile.startsWith("/") || WINDOWS_ABS_RE.test(normalizedFile);

	let rel: string;
	if (projectRoot) {
		const normalizedRoot = projectRoot.replace(/\\/g, "/").replace(/\/+$/, "");
		if (isAbs) {
			const caseInsensitive = WINDOWS_ABS_RE.test(normalizedRoot) || WINDOWS_ABS_RE.test(normalizedFile);
			const prefix = `${normalizedRoot}/`;
			const matches = caseInsensitive ? normalizedFile.toLowerCase().startsWith(prefix.toLowerCase()) : normalizedFile.startsWith(prefix);
			if (!matches) return null;
			rel = normalizedFile.slice(prefix.length);
		} else {
			rel = normalizedFile.replace(/^\/+/, "");
		}
	} else {
		if (isAbs) return null;
		rel = normalizedFile.replace(/^\/+/, "");
	}

	if (!rel) return null;
	const lastSlash = rel.lastIndexOf("/");
	return lastSlash >= 0 ? rel.slice(0, lastSlash) : "";
}
