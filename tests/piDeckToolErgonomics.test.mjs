import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { BUILT_IN_EXTENSIONS } = loadTsCommonJs("src/main/extensions/builtInExtensions.ts");
const ext = loadTsCommonJs("resources/extensions/pi-deck-tool-ergonomics.ts");
const { collapseCarriageReturns, truncateMiddle, shapeShellResult, formatEditResultWithDiff, formatWriteResultSummary } = ext;

test("tool-ergonomics extension is registered in BUILT_IN_EXTENSIONS", () => {
	assert.ok(BUILT_IN_EXTENSIONS.includes("pi-deck-tool-ergonomics.ts"));
});

test("collapseCarriageReturns keeps only the final terminal frame per line", () => {
	const input = "downloading 10%\rdownloading 50%\rdownloading 100%\ndone\r\nplain\r";
	assert.equal(collapseCarriageReturns(input), "downloading 100%\ndone\nplain");
});

test("truncateMiddle preserves 1/3 head and 2/3 tail with line hints", () => {
	const lines = Array.from({ length: 120 }, (_, i) => `line-${String(i + 1).padStart(3, "0")} payload`).join("\n") + "\n";
	const result = truncateMiddle(lines, 600, "/tmp/out.log", "bash");
	assert.equal(result.truncated, true);
	assert.ok(result.text.startsWith("line-001 payload\n"), "first error / head line must stay visible");
	assert.ok(result.text.includes("line-120 payload"), "final line must stay visible");
	assert.ok(result.text.includes("/tmp/out.log"), "full output path must be surfaced");
	assert.ok(result.text.includes("chars omitted"), "marker must describe omission");

	const ps = truncateMiddle(lines, 600, "C:\\tmp\\out.log", "powershell");
	assert.ok(ps.text.includes("Select-String"), "powershell hint should use PowerShell cmdlets");
});

test("shapeShellResult rebuilds head+tail from fullOutputPath and keeps exit code trailer", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pideck-tool-ergo-"));
	try {
		const logPath = join(dir, "full.log");
		const fullContent = ["FIRST_ERROR: missing token", ...Array.from({ length: 300 }, (_, i) => `progress ${i}\rstep ${i}`), "FINAL_ERROR: suite failed"].join("\n");
		await writeFile(logPath, fullContent, "utf8");
		const shaped = shapeShellResult("...tail only...\nCommand exited with code 1", { fullOutputPath: logPath }, { maxChars: 1200, toolName: "bash" });
		assert.ok(shaped.includes("FIRST_ERROR: missing token"), "head error from full log must be restored");
		assert.ok(shaped.includes("FINAL_ERROR: suite failed"), "tail error must remain");
		assert.ok(!shaped.includes("progress 10\rstep 10"), "carriage-return frames must be collapsed");
		assert.ok(shaped.includes("Command exited with code 1"), "exit code footer must remain");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("formatEditResultWithDiff appends bounded diff and formatWriteResultSummary adds size metadata", () => {
	const diff = "- old line\n+ new line\n";
	assert.equal(formatEditResultWithDiff("Successfully replaced 1 block(s) in a.ts.", { diff }), "Successfully replaced 1 block(s) in a.ts.\nChanged lines (- old, + new):\n- old line\n+ new line");

	const hugeDiff = "x".repeat(500);
	const truncated = formatEditResultWithDiff("Successfully replaced 1 block(s) in b.ts.", { diff: hugeDiff }, 100);
	assert.ok(truncated.includes("diff truncated"));

	assert.equal(formatWriteResultSummary("Successfully wrote to src/a.ts", "hello\nworld\n"), "Successfully wrote to src/a.ts (2 lines, 12 bytes).");
	assert.equal(formatWriteResultSummary("Successfully wrote to src/a.ts", "one"), "Successfully wrote to src/a.ts (1 line, 3 bytes).");
});

test("extension tool_result handler shapes bash/edit/write safely without touching other tools", () => {
	const handlers = new Map();
	ext.default({
		on: (event, fn) => {
			handlers.set(event, fn);
		},
	});
	const onResult = handlers.get("tool_result");
	assert.equal(typeof onResult, "function");

	const editOut = onResult({
		toolName: "edit",
		isError: false,
		content: [{ type: "text", text: "Successfully replaced 1 block(s) in x.ts." }],
		details: { diff: "- a\n+ b" },
	});
	assert.ok(editOut.content[0].text.includes("- a\n+ b"));

	const writeOut = onResult({
		toolName: "write",
		isError: false,
		input: { content: "abc\ndef\n" },
		content: [{ type: "text", text: "Successfully wrote to x.ts" }],
	});
	assert.ok(writeOut.content[0].text.includes("(2 lines, 8 bytes)."));

	const bashOut = onResult({
		toolName: "bash",
		isError: true,
		content: [{ type: "text", text: "10%\r100%\ndone" }],
		details: undefined,
	});
	assert.equal(bashOut.content[0].text, "100%\ndone");

	assert.equal(
		onResult({
			toolName: "read",
			isError: false,
			content: [{ type: "text", text: "hello" }],
		}),
		undefined,
	);
});
