/**
 * PiDeck Tool Ergonomics Extension（借鉴自 oppi / Apache-2.0 的零副作用工具结果增强）
 *
 * 通过 `tool_result` 钩子无侵入增强 Pi 内置的 `bash` / `powershell` / `edit` / `write` 返回文本，
 * 不替换内置工具、不改写 system prompt、不影响流式更新、不破坏 `@` 路径或 Unicode 空格语义：
 *
 * - `bash` / `powershell`：
 *   1. 折叠 `\r` 进度条（每行仅保留最后一个 `\r` 后的非空内容，节省 token）；
 *   2. 截断策略从「仅留尾部」改为「1/3 头部 + 2/3 尾部」（按行边界切分）：
 *      若 Pi 已落盘 `details.fullOutputPath`（≤ 8 MiB），从完整输出重切，避免首错被吞；
 *      否则在折叠后超限时做中段截断，并附省略行数与检索提示。
 * - `edit`：在「Successfully replaced ...」后附带精简 diff（`details.diff`，上限 3000 字符），
 *   减少模型改完文件后立刻重读文件的浪费轮次。
 * - `write`：在「Successfully wrote to ...」后补充行数与字节数摘要。
 *
 * 用户可在「设置 → 扩展」随时停用或移除；可通过环境变量 `PIDECK_TOOL_MAX_OUTPUT_CHARS` 调整上限。
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_MAX_OUTPUT_CHARS = 20_000;
const MAX_FULL_OUTPUT_READ_BYTES = 8 * 1024 * 1024;
const EDIT_DIFF_MAX_CHARS = 3_000;

function readPositiveEnvInt(name: string, fallback: number): number {
	const value = Number(process.env[name]);
	return Number.isFinite(value) && value >= 1_000 ? Math.floor(value) : fallback;
}

function countLines(text: string): number {
	if (text === "") return 0;
	const parts = text.split("\n");
	return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

/** 每行只保留最后一个 `\r` 之后的非空片段（折叠下载/构建/测试进度条）。 */
export function collapseCarriageReturns(text: string): string {
	if (!text.includes("\r")) return text;
	return text
		.replace(/\r\n/g, "\n")
		.split("\n")
		.map((line) => {
			if (!line.includes("\r")) return line;
			const parts = line.split("\r");
			for (let i = parts.length - 1; i >= 0; i -= 1) {
				if (parts[i] !== "") return parts[i];
			}
			return "";
		})
		.join("\n");
}

/** 按行边界截断为 1/3 头部 + 2/3 尾部，避免仅留尾部导致首个报错被吞。 */
export function truncateMiddle(text: string, limit: number, fullPath?: string, toolName = "bash"): { text: string; truncated: boolean } {
	if (text.length <= limit) return { text, truncated: false };
	const headBudget = Math.floor(limit / 3);
	const tailBudget = limit - headBudget;

	let headEnd = text.lastIndexOf("\n", headBudget);
	if (headEnd < headBudget / 2) headEnd = headBudget;
	else headEnd += 1;

	const rawTailStart = text.length - tailBudget;
	let tailStart = text.indexOf("\n", rawTailStart);
	if (tailStart === -1 || tailStart - rawTailStart > tailBudget / 2) tailStart = rawTailStart;
	else tailStart += 1;

	const head = text.slice(0, headEnd);
	const tail = text.slice(tailStart);
	const totalLines = countLines(text);
	const firstOmitted = countLines(head) + (head.endsWith("\n") || head === "" ? 1 : 0);
	const lastOmitted = Math.max(firstOmitted, totalLines - countLines(tail));
	const omittedChars = Math.max(0, tailStart - headEnd);
	const searchHint =
		toolName === "powershell"
			? `Search with Select-String -Path '${fullPath}' -Pattern PATTERN, or read lines with Get-Content '${fullPath}' | Select-Object -Skip START -First COUNT.`
			: `Search with grep -n PATTERN ${fullPath}, or read a range with sed -n 'START,ENDp' ${fullPath}.`;
	const where = fullPath ? ` Full output (${totalLines} lines): ${fullPath}. ${searchHint}` : "";
	const marker = `${head.endsWith("\n") ? "" : "\n"}[... ${omittedChars} chars omitted (lines ${firstOmitted}-${lastOmitted} of ${totalLines}).${where} ...]\n`;
	return { text: head + marker + tail, truncated: true };
}

/** 增强 shell 输出文本：折叠 `\r` 并应用 1/3 头 + 2/3 尾截断（优先读取 Pi 已落盘的完整输出）。 */
export function shapeShellResult(text: string, details: unknown, options?: { maxChars?: number; toolName?: string }): string {
	const maxChars = options?.maxChars ?? readPositiveEnvInt("PIDECK_TOOL_MAX_OUTPUT_CHARS", DEFAULT_MAX_OUTPUT_CHARS);
	const toolName = options?.toolName ?? "bash";
	const record = details && typeof details === "object" ? (details as Record<string, unknown>) : undefined;
	const fullOutputPath = typeof record?.fullOutputPath === "string" && record.fullOutputPath.trim() ? record.fullOutputPath.trim() : undefined;

	let source = text;
	if (fullOutputPath && existsSync(fullOutputPath)) {
		try {
			const stats = statSync(fullOutputPath);
			if (stats.isFile() && stats.size <= MAX_FULL_OUTPUT_READ_BYTES) {
				source = readFileSync(fullOutputPath, "utf8");
			}
		} catch {
			// 读盘失败时退回已有返回文本，不影响工具结果。
		}
	}

	const collapsed = collapseCarriageReturns(source);
	// 若从 fullOutputPath 重建且有原尾注（如 `[Command exited with code N]`），尽量保留末行状态提示。
	const shaped = truncateMiddle(collapsed, maxChars, fullOutputPath, toolName).text;
	if (source !== text && text.trim()) {
		const lastLine = text.trimEnd().split("\n").pop()?.trim() ?? "";
		if (lastLine.startsWith("Command exited with code ") && !shaped.includes(lastLine)) {
			return `${shaped}\n${lastLine}`;
		}
	}
	return shaped;
}

/** 在 edit 工具成功文案后附加精简 diff（上限 3000 字符），减少模型改后立刻重读。 */
export function formatEditResultWithDiff(text: string, details: unknown, maxDiffChars = EDIT_DIFF_MAX_CHARS): string {
	if (!text.startsWith("Successfully replaced ")) return text;
	if (text.includes("Changed lines (- old, + new):")) return text;
	const record = details && typeof details === "object" ? (details as Record<string, unknown>) : undefined;
	const diff = typeof record?.diff === "string" ? record.diff.trimEnd() : "";
	if (!diff) return text;
	const snippet = diff.length > maxDiffChars ? `${diff.slice(0, maxDiffChars)}\n[... diff truncated; read the file to see the rest]` : diff;
	return `${text}\nChanged lines (- old, + new):\n${snippet}`;
}

/** 在 write 工具成功文案后补充行数与字节数摘要。 */
export function formatWriteResultSummary(text: string, inputContent: unknown): string {
	if (!text.startsWith("Successfully wrote to ")) return text;
	if (typeof inputContent !== "string") return text;
	if (/\(\d+ lines?, \d+ bytes\)\.$/.test(text)) return text;
	const lines = countLines(inputContent);
	const bytes = Buffer.byteLength(inputContent, "utf8");
	return `${text.replace(/\.$/, "")} (${lines} line${lines === 1 ? "" : "s"}, ${bytes} bytes).`;
}

function mapFirstTextBlock(content: readonly unknown[] | undefined, transform: (text: string) => string): { changed: boolean; content: unknown[] } {
	if (!Array.isArray(content) || content.length === 0) return { changed: false, content: [] };
	let changed = false;
	let replaced = false;
	const next = content.map((block) => {
		if (replaced || !block || typeof block !== "object") return block;
		const item = block as Record<string, unknown>;
		if (item.type !== "text" || typeof item.text !== "string") return block;
		replaced = true;
		const updated = transform(item.text);
		if (updated !== item.text) {
			changed = true;
			return { ...item, text: updated };
		}
		return block;
	});
	return { changed, content: next };
}

export default function (pi: ExtensionAPI): void {
	pi.on("tool_result", (event) => {
		try {
			const toolName = event.toolName;
			if (event.isError && toolName !== "bash" && toolName !== "powershell") return;

			if (toolName === "bash" || toolName === "powershell") {
				const mapped = mapFirstTextBlock(event.content, (text) => shapeShellResult(text, event.details, { toolName }));
				return mapped.changed ? { content: mapped.content as typeof event.content } : undefined;
			}
			if (toolName === "edit") {
				const mapped = mapFirstTextBlock(event.content, (text) => formatEditResultWithDiff(text, event.details));
				return mapped.changed ? { content: mapped.content as typeof event.content } : undefined;
			}
			if (toolName === "write") {
				const input = event.input && typeof event.input === "object" ? (event.input as Record<string, unknown>) : undefined;
				const mapped = mapFirstTextBlock(event.content, (text) => formatWriteResultSummary(text, input?.content));
				return mapped.changed ? { content: mapped.content as typeof event.content } : undefined;
			}
		} catch {
			// fail-safe：输出整形失败绝不破坏工具调用本身。
		}
		return undefined;
	});
}
