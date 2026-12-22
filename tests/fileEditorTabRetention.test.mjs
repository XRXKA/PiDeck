import assert from "node:assert/strict";
import test from "node:test";
import { createTsSandbox } from "./helpers/createTsSandbox.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

function editorHarness() {
	const host = quickMessageHookHost();
	const load = createTsSandbox({
		stubs: {
			react: host.react,
			jotai: { useSetAtom: () => () => {}, useAtomValue: () => "builtin" },
			"../atoms/app-ui-atoms": { activeEditorFileAtom: {}, gitDiffOpenToolAtom: {} },
		},
	});
	const { useFileEditor } = load("src/renderer/src/hooks/useFileEditor.ts");
	const render = () => host.render(() => useFileEditor({ contentOpenMode: "split", activeProjectId: "p" }));
	const open = (path) => {
		render().openEditorTab(path, "view");
		return render().activeTabId;
	};
	return { render, open };
}

test("opening and dismissing Git Diff retains both dirty and clean document tabs", () => {
	const { open, render } = editorHarness();
	const dirtyId = open("edited.txt");
	render().markEditorTabDirty(dirtyId, true);
	const cleanId = open("clean.txt");
	render().showGitDiff({ projectId: "p", target: { projectId: "p", relativePath: "diff.txt" }, filePath: "diff.txt", originalContent: "a", modifiedContent: "b", label: "diff.txt (Changes)" });
	assert.ok(render().editorTabs.some((tab) => tab.id === dirtyId));
	assert.ok(render().editorTabs.some((tab) => tab.id === cleanId));
	assert.equal(render().gitDrawerDiff.filePath, "diff.txt");
	assert.equal(render().editorTabs.length, 3);
	const diffTabId = render().activeTabId;
	// 切换回文档 tab 不关闭 Git Diff tab
	render().selectEditorTab(cleanId);
	assert.equal(render().activeTabId, cleanId);
	assert.equal(render().gitDrawerDiff, null);
	assert.ok(render().editorTabs.some((tab) => tab.id === diffTabId));
	// 再切回 Git Diff tab 并关闭它，只关当前 diff tab，文档 tab 全部保留
	render().selectEditorTab(diffTabId);
	assert.equal(render().gitDrawerDiff.filePath, "diff.txt");
	render().closeGitDiff();
	assert.equal(render().gitDrawerDiff, null);
	assert.equal(render().isEditorTabDirty(dirtyId), true);
	assert.equal(render().editorTabs.length, 2);
	assert.ok(render().editorTabs.some((tab) => tab.id === dirtyId));
	assert.ok(render().editorTabs.some((tab) => tab.id === cleanId));
});

test("tab eviction skips unsaved editors and allows temporary overflow when every candidate is dirty", () => {
	const { open, render } = editorHarness();
	const ids = [];
	for (let i = 0; i < 5; i++) {
		const id = open(`draft-${i}.txt`);
		render().markEditorTabDirty(id, true);
		ids.push(id);
	}
	const clean = open("sixth.txt");
	assert.equal(render().editorTabs.length, 6);
	render().markEditorTabDirty(ids[1], false);
	open("seventh.txt");
	const retained = Array.from(render().editorTabs, (tab) => tab.id);
	assert.equal(retained.length, 5);
	for (const id of [ids[0], ...ids.slice(2)]) assert.ok(retained.includes(id));
	assert.ok(!retained.includes(ids[1]) && !retained.includes(clean));
});

test("same file view, workspace diff, and commit diff coexist as independent tabs", () => {
	const { render } = editorHarness();
	render().viewFilePath({ projectId: "p", relativePath: "README.md" }, "permanent");
	const docTabId = render().activeTabId;
	render().showGitDiff({
		projectId: "p",
		target: { projectId: "p", relativePath: "README.md" },
		filePath: "README.md",
		originalContent: "v1",
		modifiedContent: "v2",
		label: "README.md (Changes)",
	});
	const wsDiffTabId = render().activeTabId;
	render().showGitDiff({
		projectId: "p",
		target: { projectId: "p", relativePath: "README.md" },
		filePath: "README.md",
		originalContent: "v0",
		modifiedContent: "v1",
		label: "README.md (abc1234)",
		isCommitDiff: true,
	});
	const commitDiffTabId = render().activeTabId;
	assert.equal(render().editorTabs.length, 3);
	assert.equal(new Set([docTabId, wsDiffTabId, commitDiffTabId]).size, 3);
	assert.equal(render().editorTabs.find((tab) => tab.id === wsDiffTabId).allowSave, true);
	assert.equal(render().editorTabs.find((tab) => tab.id === commitDiffTabId).allowSave, false);
	// 打开新文档也不关闭已有 Git Diff tab
	render().viewFilePath({ projectId: "p", relativePath: "other.md" }, "permanent");
	assert.equal(render().editorTabs.length, 4);
	assert.ok(render().editorTabs.some((tab) => tab.id === wsDiffTabId));
	assert.ok(render().editorTabs.some((tab) => tab.id === commitDiffTabId));
});
