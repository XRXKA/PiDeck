import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

/**
 * 编辑器文件 Tab 预览/常驻纯策略（与 sessionTabs 同语义）。
 */

function loadEditorTabs() {
	return loadTsCommonJs("src/renderer/src/utils/editorTabs.ts");
}

const json = (value) => JSON.stringify(value);

function tab(id, filePath, tabKey, projectId) {
	const value = tabKey === undefined ? { id, filePath } : { id, filePath, tabKey };
	return projectId === undefined ? value : { ...value, fileAccessScope: { projectId } };
}

test("openPreviewEditorTab: 单击替换预览，不降级常驻 Tab", () => {
	const { openPreviewEditorTab } = loadEditorTabs();
	const first = openPreviewEditorTab([tab("a", "/a.ts")], null, tab("b", "/b.ts"));
	assert.equal(json(first.tabs.map((t) => t.id)), json(["a", "b"]));
	assert.equal(first.previewId, "b");
	assert.equal(first.activeId, "b");

	const replaced = openPreviewEditorTab(first.tabs, first.previewId, tab("c", "/c.ts"));
	assert.equal(json(replaced.tabs.map((t) => t.id)), json(["a", "c"]));
	assert.equal(replaced.previewId, "c");

	const resident = openPreviewEditorTab([tab("a", "/a.ts"), tab("c", "/c.ts")], "c", tab("new-a", "/a.ts"));
	assert.equal(json(resident.tabs.map((t) => t.id)), json(["a", "c"]));
	assert.equal(resident.previewId, "c");
	assert.equal(resident.activeId, "a");
});

test("openPermanentEditorTab: 双击升格预览为常驻", () => {
	const { openPermanentEditorTab } = loadEditorTabs();
	const next = openPermanentEditorTab([tab("a", "/a.ts"), tab("b", "/b.ts")], "b", tab("b", "/b.ts"));
	assert.equal(json(next.tabs.map((t) => t.id)), json(["a", "b"]));
	assert.equal(next.previewId, null);
	assert.equal(next.activeId, "b");
});

test("openPermanentEditorTab: 新文件追加且保留其它预览", () => {
	const { openPermanentEditorTab } = loadEditorTabs();
	const next = openPermanentEditorTab([tab("a", "/a.ts"), tab("p", "/p.ts")], "p", tab("b", "/b.ts"));
	assert.equal(json(next.tabs.map((t) => t.id)), json(["a", "p", "b"]));
	assert.equal(next.previewId, "p");
	assert.equal(next.activeId, "b");
});

test("promotePreviewEditorTab: 仅清匹配的预览 id", () => {
	const { promotePreviewEditorTab } = loadEditorTabs();
	assert.equal(promotePreviewEditorTab("b", "b"), null);
	assert.equal(promotePreviewEditorTab("b", "a"), "b");
	assert.equal(promotePreviewEditorTab(null, "a"), null);
});

test("openPreviewEditorTab: 同 path+tabKey 才视为同一文件", () => {
	const { openPreviewEditorTab } = loadEditorTabs();
	const next = openPreviewEditorTab([tab("a", "/a.ts", "k1")], null, tab("b", "/a.ts", "k2"));
	assert.equal(json(next.tabs.map((t) => t.id)), json(["a", "b"]));
	assert.equal(next.previewId, "b");
});

test("editor tab identity keeps project-scoped buffers separate", () => {
	const { openPermanentEditorTab } = loadEditorTabs();
	const differentProject = openPermanentEditorTab([tab("a", "/shared/file.ts", undefined, "project-a")], null, tab("b", "/shared/file.ts", undefined, "project-b"));
	assert.equal(json(differentProject.tabs.map((t) => t.id)), json(["a", "b"]), "the same host path under another project authorization must get its own buffer");

	const sameProject = openPermanentEditorTab([tab("a", "/shared/file.ts", undefined, "project-a")], null, tab("b", "/shared/file.ts", undefined, "project-a"));
	assert.equal(json(sameProject.tabs.map((t) => t.id)), json(["a"]));
	assert.equal(sameProject.activeId, "a");
});

test("editor tab target identity separates same relative paths across projects", () => {
	const { openPermanentEditorTab } = loadEditorTabs();
	const first = { ...tab("a", "src/main.ts"), fileTarget: { projectId: "project-a", relativePath: "src/main.ts" } };
	const otherProject = { ...tab("b", "src/main.ts"), fileTarget: { projectId: "project-b", relativePath: "src/main.ts" } };
	const result = openPermanentEditorTab([first], null, otherProject);
	assert.equal(json(result.tabs.map((entry) => entry.id)), json(["a", "b"]));
});

test("editor tab target identity ignores display path differences", () => {
	const { openPermanentEditorTab } = loadEditorTabs();
	const first = { ...tab("a", "src/main.ts"), fileTarget: { projectId: "project-a", relativePath: "src/main.ts" } };
	const reopened = { ...tab("b", "workspace/src/main.ts"), fileTarget: { projectId: "project-a", relativePath: "src/main.ts" } };
	const result = openPermanentEditorTab([first], null, reopened);
	assert.equal(json(result.tabs.map((entry) => entry.id)), json(["a"]));
	assert.equal(result.activeId, "a");
});

test("openPermanentEditorTab keeps same-name files from different paths open simultaneously", () => {
	const { openPermanentEditorTab } = loadEditorTabs();
	const first = { ...tab("a", "ISCLI3.0/CLI-Guide/05_BFD.md"), fileTarget: { projectId: "sonic", relativePath: "ISCLI3.0/CLI-Guide/05_BFD.md" } };
	const second = { ...tab("b", "ISCLI3.0/ISCLI-Guide/05_BFD.md"), fileTarget: { projectId: "sonic", relativePath: "ISCLI3.0/ISCLI-Guide/05_BFD.md" } };
	const result = openPermanentEditorTab([first], null, second);
	assert.equal(json(result.tabs.map((entry) => entry.id)), json(["a", "b"]));
	assert.equal(result.activeId, "b");
});

test("buildEditorTabLabels keeps unique filenames compact and disambiguates same-name tabs with shortest unique parent path", () => {
	const { buildEditorTabLabels } = loadEditorTabs();
	const labels = buildEditorTabLabels([
		{ id: "1", filePath: "ISCLI3.0/AIDC-CLI-Guide/05_BFD.md" },
		{ id: "2", filePath: "ISCLI3.0/AIDC-ISCLI-Guide/05_BFD.md" },
		{ id: "3", filePath: "README.md" },
		{ id: "4", filePath: "pkg-a/src/index.ts" },
		{ id: "5", filePath: "pkg-b/src/index.ts" },
	]);
	assert.equal(labels.get("1"), "05_BFD.md · AIDC-CLI-Guide");
	assert.equal(labels.get("2"), "05_BFD.md · AIDC-ISCLI-Guide");
	assert.equal(labels.get("3"), "README.md");
	assert.equal(labels.get("4"), "index.ts · pkg-a/src");
	assert.equal(labels.get("5"), "index.ts · pkg-b/src");
});

test("buildEditorTabLabels handles root vs nested same-name files and preserves explicit labels", () => {
	const { buildEditorTabLabels } = loadEditorTabs();
	const labels = buildEditorTabLabels([
		{ id: "1", filePath: "manual.docx" },
		{ id: "2", filePath: "archive/manual.docx" },
		{ id: "3", filePath: "a/manual.docx", label: "manual.docx (Diff)" },
	]);
	assert.equal(labels.get("1"), "manual.docx · .");
	assert.equal(labels.get("2"), "manual.docx · archive");
	assert.equal(labels.get("3"), "manual.docx (Diff)");
});
