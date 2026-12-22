#!/usr/bin/env node
/**
 * 跨层依赖与原生模块导入边界门禁（纯本地、<0.5s）。
 *
 * 锁定 AGENTS.md 与 docs/architecture.md 的硬边界：
 * 1. shared/ 不得反向依赖 main/、preload/、renderer/、electron 或 Node 内置模块；
 * 2. main/ 不得 import renderer/（需要复用的纯逻辑必须下沉到 shared/）；
 * 3. renderer/src/ 不得 import main/、preload/、electron 或 Node 内置模块；
 * 4. src/ 禁止顶层静态运行时 import koffi / node-pty（仅允许 import type）。
 *
 * 用法：node scripts/check-layer-boundaries.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "src");
const NODE_BUILTINS = new Set(["fs", "path", "child_process", "os", "crypto", "http", "https", "net", "tls", "dgram", "dns", "zlib", "stream", "util", "events", "buffer", "url", "querystring", "worker_threads", "readline", "tty"]);
const NATIVE_MODULES = new Set(["koffi", "node-pty"]);

const IMPORT_RE = /\b(?:import|export)\s+(?:(type)\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;

function walk(dir, out = []) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			walk(full, out);
		} else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
			out.push(full);
		}
	}
	return out;
}

/** 去掉块注释与行注释，保留换行以维持准确行号。 */
function stripComments(source) {
	return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

function lineOf(text, index) {
	let line = 1;
	for (let i = 0; i < index; i++) {
		if (text.charCodeAt(i) === 10) line++;
	}
	return line;
}

function isNodeBuiltin(spec) {
	return spec.startsWith("node:") || NODE_BUILTINS.has(spec);
}

const files = walk(SRC_DIR);
const violations = [];

for (const file of files) {
	const rel = relative(ROOT, file).replace(/\\/g, "/");
	const raw = readFileSync(file, "utf8");
	const code = stripComments(raw);
	const isShared = rel.startsWith("src/shared/");
	const isMain = rel.startsWith("src/main/");
	const isRenderer = rel.startsWith("src/renderer/src/");

	IMPORT_RE.lastIndex = 0;
	for (let match = IMPORT_RE.exec(code); match !== null; match = IMPORT_RE.exec(code)) {
		const isTypeOnly = match[1] === "type";
		const spec = match[2];
		const line = lineOf(code, match.index);
		const loc = `${rel}:${line}`;

		// 规则 4：禁止静态运行时 import 原生模块
		if (!isTypeOnly && NATIVE_MODULES.has(spec)) {
			violations.push(`${loc} 禁止顶层静态运行时 import 原生模块 "${spec}"（请用 createRequire 惰性加载）`);
		}

		// 规则 1：shared/ 纯契约层
		if (isShared) {
			if (/^(?:\.\.\/)+(?:main|preload|renderer)\//.test(spec) || spec.startsWith("@renderer/")) {
				violations.push(`${loc} shared/ 不得反向依赖运行时层 "${spec}"`);
			} else if (spec === "electron" || isNodeBuiltin(spec)) {
				violations.push(`${loc} shared/ 不得依赖 "${spec}"`);
			}
		}

		// 规则 2：main/ 不得 import renderer/
		if (isMain) {
			if (/^(?:\.\.\/)+renderer\//.test(spec) || spec.startsWith("@renderer/")) {
				violations.push(`${loc} main/ 不得 import renderer/ 模块 "${spec}"（请将纯逻辑下沉到 shared/）`);
			}
		}

		// 规则 3：renderer/src/ 不得 import main/、preload/、electron 或 Node 内置模块
		if (isRenderer) {
			if (!isTypeOnly && /^(?:\.\.\/)+(?:main|preload)\//.test(spec)) {
				violations.push(`${loc} renderer/ 不得运行时 import "${spec}"`);
			} else if (!isTypeOnly && (spec === "electron" || isNodeBuiltin(spec))) {
				violations.push(`${loc} renderer/ 不得依赖 "${spec}"`);
			}
		}
	}
}

if (violations.length > 0) {
	console.error(`[check-layer-boundaries] 发现 ${violations.length} 处边界违反：`);
	for (const v of violations) console.error(`  ${v}`);
	process.exit(1);
}

console.log(`[check-layer-boundaries] ok：已扫描 ${files.length} 个源文件，零边界违反`);
