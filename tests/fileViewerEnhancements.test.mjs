import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { FILE_VIEWER_ZOOM_MAX, FILE_VIEWER_ZOOM_MIN, FILE_VIEWER_ZOOM_STEP, stepViewerZoom } from "../src/renderer/src/components/app/preview/fileViewerZoom.ts";
import { createDefaultFileOpenToolByType, resolveFileOpenTool, resolveFileOpenTypeCategory } from "../src/shared/fileOpenTool.ts";

test("file viewer zoom bounds and stepViewerZoom clamp within 70%-200%", () => {
	assert.equal(FILE_VIEWER_ZOOM_MIN, 70);
	assert.equal(FILE_VIEWER_ZOOM_MAX, 200);
	assert.equal(FILE_VIEWER_ZOOM_STEP, 10);
	assert.equal(stepViewerZoom(100, 1), 110);
	assert.equal(stepViewerZoom(100, -1), 90);
	assert.equal(stepViewerZoom(70, -1), 70);
	assert.equal(stepViewerZoom(200, 1), 200);
});

test("default settings maximize workspace content and configure per-type file open tools", () => {
	const { createDefaultAppSettings } = loadTsCommonJs("src/shared/types/settings.ts");
	const defaults = createDefaultAppSettings();
	assert.equal(defaults.workspaceContentOpenMode, "maximize");
	assert.equal(defaults.fileOpenTool, "builtin");
	assert.deepEqual({ ...defaults.fileOpenToolByType }, createDefaultFileOpenToolByType());
});

test("resolveFileOpenTool routes independently per file type category", () => {
	const byType = {
		...createDefaultFileOpenToolByType(),
		markdown: "system",
		pdf: "system",
	};
	assert.equal(resolveFileOpenTypeCategory("docs/README.md"), "markdown");
	assert.equal(resolveFileOpenTypeCategory("manual.pdf"), "pdf");
	assert.equal(resolveFileOpenTypeCategory("src/app.ts"), "code");
	assert.equal(resolveFileOpenTypeCategory("photo.png"), "image");
	assert.equal(resolveFileOpenTypeCategory("report.docx"), "office");
	assert.equal(resolveFileOpenTypeCategory("archive.bin"), "other");

	assert.equal(resolveFileOpenTool("docs/README.md", byType), "system");
	assert.equal(resolveFileOpenTool("manual.pdf", byType), "system");
	assert.equal(resolveFileOpenTool("src/app.ts", byType), "builtin");
	assert.equal(resolveFileOpenTool("photo.png", byType), "builtin");
});
