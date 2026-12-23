import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveWindowsCmdShimDetailed } from "../src/main/pi/piLocator/piWindowsShim.ts";

test("resolves official managed pi-launcher.js shim directly without cmd.exe fallback", () => {
	const dir = mkdtempSync(join(tmpdir(), "pideck-pi-shim-"));
	try {
		const shim = join(dir, "pi.cmd");
		const launcher = join(dir, "pi-launcher.js");
		writeFileSync(shim, '@ECHO off\r\nSETLOCAL\r\nSET "node=node"\r\n"%node%" "%~dp0pi-launcher.js" %*\r\n', "utf8");
		writeFileSync(launcher, "// stub\n", "utf8");

		const res = resolveWindowsCmdShimDetailed(shim);
		assert.deepEqual(res, { kind: "entry", entry: launcher, matchedBy: "prefix-relative" });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reports entry-missing when pi-launcher.js does not exist beside pi.cmd", () => {
	const dir = mkdtempSync(join(tmpdir(), "pideck-pi-shim-missing-"));
	try {
		const shim = join(dir, "pi.cmd");
		writeFileSync(shim, '@ECHO off\r\n"%node%" "%~dp0pi-launcher.js" %*\r\n', "utf8");

		const res = resolveWindowsCmdShimDetailed(shim);
		assert.equal(res.kind, "entry-missing");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("still rejects parent directory escape for pi-launcher.js", () => {
	const dir = mkdtempSync(join(tmpdir(), "pideck-pi-shim-escape-"));
	try {
		const shim = join(dir, "pi.cmd");
		writeFileSync(shim, '@ECHO off\r\n"%node%" "%~dp0..\\pi-launcher.js" %*\r\n', "utf8");

		const res = resolveWindowsCmdShimDetailed(shim);
		assert.notEqual(res.kind, "entry");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
