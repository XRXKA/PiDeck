import assert from "node:assert/strict";
import test from "node:test";
import { filterFileTreeByRepos, resolveActiveFileRelativeDir } from "../src/renderer/src/utils/fileTreeRepoFilter.ts";

const sampleTree = [
	{
		name: "ason-cli",
		path: "D:/repo/ason-cli",
		relativePath: "ason-cli",
		type: "directory",
		children: [{ name: "main.c", path: "D:/repo/ason-cli/main.c", relativePath: "ason-cli/main.c", type: "file" }],
	},
	{
		name: "ext-docs",
		path: "D:/repo/ext-docs",
		relativePath: "ext-docs",
		type: "directory",
		children: [{ name: "guide.md", path: "D:/repo/ext-docs/guide.md", relativePath: "ext-docs/guide.md", type: "file" }],
	},
	{
		name: ".worktrees",
		path: "D:/repo/.worktrees",
		relativePath: ".worktrees",
		type: "directory",
		children: [
			{
				name: "ason-cli",
				path: "D:/repo/.worktrees/ason-cli",
				relativePath: ".worktrees/ason-cli",
				type: "directory",
				children: [
					{
						name: "ASON-965",
						path: "D:/repo/.worktrees/ason-cli/ASON-965",
						relativePath: ".worktrees/ason-cli/ASON-965",
						type: "directory",
						children: [
							{
								name: "fix.c",
								path: "D:/repo/.worktrees/ason-cli/ASON-965/fix.c",
								relativePath: ".worktrees/ason-cli/ASON-965/fix.c",
								type: "file",
							},
						],
					},
				],
			},
		],
	},
];

test("filterFileTreeByRepos keeps ancestor chain to nested worktree and hides other repos", () => {
	const filtered = filterFileTreeByRepos(sampleTree, [".worktrees/ason-cli/ASON-965"], ["ason-cli", "ext-docs"]);
	assert.equal(filtered.length, 1);
	assert.equal(filtered[0].name, ".worktrees");
	assert.equal(filtered[0].children?.[0].children?.[0].name, "ASON-965");
	assert.equal(filtered[0].children?.[0].children?.[0].children?.[0].name, "fix.c");
});

test("filterFileTreeByRepos keeps root files when root repo is visible while pruning hidden nested repo", () => {
	const filtered = filterFileTreeByRepos(sampleTree, ["", "ason-cli"], [".worktrees/ason-cli/ASON-965", "ext-docs"]);
	assert.deepEqual(
		filtered.map((n) => n.name),
		["ason-cli", ".worktrees"],
	);
	assert.equal(filtered[1].children?.[0].children?.length, 0);
});

test("resolveActiveFileRelativeDir resolves Windows and relative paths inside project root", () => {
	assert.equal(resolveActiveFileRelativeDir("D:\\repo\\ason-cli\\src\\app.c", "D:\\repo"), "ason-cli/src");
	assert.equal(resolveActiveFileRelativeDir("d:/repo/README.md", "D:\\repo\\"), "");
	assert.equal(resolveActiveFileRelativeDir("src/index.ts", "D:\\repo"), "src");
	assert.equal(resolveActiveFileRelativeDir("C:\\other\\file.txt", "D:\\repo"), null);
	assert.equal(resolveActiveFileRelativeDir("project:proj-1\u0000ISCLI3.0/CLI-Guide/05_BFD.md", "D:\\repo"), "ISCLI3.0/CLI-Guide");
	assert.equal(resolveActiveFileRelativeDir("project:proj-1\u0000README.md", "D:\\repo"), "");
});
