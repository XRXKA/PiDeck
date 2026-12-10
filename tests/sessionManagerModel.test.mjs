import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import vm from "node:vm";

function transpile(filePath) {
	return ts.transpileModule(readFileSync(filePath, "utf8"), {
		compilerOptions: {
			module: ts.ModuleKind.CommonJS,
			target: ts.ScriptTarget.ES2022,
		},
	}).outputText;
}

function loadModule() {
	const sandbox = {
		exports: {},
		require: (specifier) => {
			// 本模块只有类型导入，编译后应无运行时 require；出现即测试装载失败。
			throw new Error(`Unexpected import: ${specifier}`);
		},
	};
	vm.runInNewContext(transpile("src/renderer/src/sessionManagerModel.ts"), sandbox, {
		filename: "sessionManagerModel.ts",
	});
	return sandbox.exports;
}

function summary(overrides) {
	return {
		id: overrides.id ?? overrides.filePath ?? "s1",
		filePath: overrides.filePath ?? "",
		name: overrides.name ?? "t",
		preview: "",
		updatedAt: overrides.updatedAt ?? 1,
		messageCount: 1,
		source: overrides.source ?? "pi",
		...overrides,
	};
}

function project(id, path, worktreeParentId) {
	return { id, name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path, path, ...(worktreeParentId ? { worktreeParentId } : {}) };
}

const { isManagerSessionSummary, sessionManagerRowKey, mergeManagerArchived, managerArchivedRowKey, worktreeFamilyProjects, familyRootProject, sessionWorkspaceLabel, canonicalWorkspacePath } = loadModule();

test("isManagerSessionSummary: 有会话文件才收录；草稿不收录", () => {
	assert.equal(isManagerSessionSummary(summary({ filePath: "a.jsonl", backend: "pi" })), true);
	assert.equal(isManagerSessionSummary(summary({ filePath: "", backend: "pi" })), false);
});

test("sessionManagerRowKey: 用稳定记录 id，空 filePath 的行不冲突", () => {
	assert.equal(sessionManagerRowKey(summary({ id: "uuid-1", filePath: "" })), "uuid-1");
	assert.equal(sessionManagerRowKey(summary({ id: "uuid-2", filePath: "b.jsonl" })), "uuid-2");
});

test("mergeManagerArchived: 归档 pi 会话按时间倒序", () => {
	const merged = mergeManagerArchived([
		{ summary: summary({ id: "p1", filePath: "a.jsonl", updatedAt: 100 }), originalPath: "C:\\proj\\a.jsonl" },
		{ summary: summary({ id: "p2", filePath: "b.jsonl", updatedAt: 200 }), originalPath: "C:\\proj\\b.jsonl" },
	]);
	// VM 上下文的数组原型与测试 realm 不同，不能 deepEqual；按字符串断言
	assert.equal(merged.map((row) => row.kind).join(","), "pi,pi");
	assert.equal(merged.map((row) => row.item.summary.id).join(","), "p2,p1");
	assert.equal(merged[1].item.originalPath, "C:\\proj\\a.jsonl");
});

test("mergeManagerArchived: 空列表返回空数组", () => {
	assert.equal(mergeManagerArchived([], []).length, 0);
});

// ── worktree 家族与工作区标签 ──────────────────────────────────────────────

test("worktreeFamilyProjects: 根项目 = 自己 + 全部子工作区", () => {
	const projects = [project("root", "C:/work/repo"), project("wt-a", "C:/work/repo-wt-a", "root"), project("wt-b", "C:/work/repo-wt-b", "root"), project("other", "D:/other")];
	const family = worktreeFamilyProjects(projects, "root");
	assert.equal(family.map((p) => p.id).join(","), "root,wt-a,wt-b");
	assert.equal(familyRootProject(family).id, "root");
});

test("worktreeFamilyProjects: 从 worktree 子项目打开同样聚合整个家族", () => {
	const projects = [project("root", "C:/work/repo"), project("wt-a", "C:/work/repo-wt-a", "root"), project("wt-b", "C:/work/repo-wt-b", "root")];
	const family = worktreeFamilyProjects(projects, "wt-b");
	assert.equal(family.map((p) => p.id).join(","), "root,wt-a,wt-b");
});

test("worktreeFamilyProjects: 无 worktree 的项目只含自己；未知 id 返回空", () => {
	assert.equal(worktreeFamilyProjects([project("p1", "C:/work/a")], "p1").length, 1);
	assert.equal(worktreeFamilyProjects([project("p1", "C:/work/a")], "missing").length, 0);
});

test("sessionWorkspaceLabel: 主工作区不标记，worktree 显示目录名", () => {
	const family = [project("root", "C:/work/repo"), project("wt-a", "C:/work/repo-wt-a", "root")];
	assert.equal(sessionWorkspaceLabel("root", family), undefined);
	assert.equal(sessionWorkspaceLabel("wt-a", family), "repo-wt-a");
	assert.equal(sessionWorkspaceLabel("unknown", family), undefined);
	assert.equal(sessionWorkspaceLabel(undefined, family), undefined);
});

test("canonicalWorkspacePath: 统一分隔符；native 大小写不敏感，WSL 敏感", () => {
	assert.equal(canonicalWorkspacePath("C:\\Work\\A\\", false), "c:/work/a");
	assert.equal(canonicalWorkspacePath("c:/work/a", false), "c:/work/a");
	assert.equal(canonicalWorkspacePath("/home/Work/A/", true), "/home/Work/A");
	assert.equal(canonicalWorkspacePath("/home/Work/A", true), "/home/Work/A");
});

// ── 归档按家族过滤 ─────────────────────────────────────────────────────────

test("managerArchivedRowKey: pi 行用会话记录 id", () => {
	const piRow = { kind: "pi", item: { summary: summary({ id: "rec-uuid", filePath: "a.jsonl" }) } };
	assert.equal(managerArchivedRowKey(piRow), "rec-uuid");
});
