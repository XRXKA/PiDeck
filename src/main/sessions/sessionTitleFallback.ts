/**
 * 会话标题回退：还没有正式标题时，用首条真人提示做确定性回退。
 *
 * 规则：取首条提示的前 5 个词，再受 40 字节上限约束（UTF-8 字节截断且不劈开码点）。
 * 纯函数，无 IO，供 ACP 等后端的标题兜底使用。
 */

export const TITLE_FALLBACK_MAX_WORDS = 5;
export const TITLE_FALLBACK_MAX_BYTES = 40;

/** 去掉控制符/方向符并压成单行空白。 */
export function cleanTitleText(input: string): string {
	return input
		.replace(/(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu, "")
		.replace(/(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu, "")
		.replace(/\u001B[@-_]/gu, "")
		.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu, "")
		.replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu, "")
		.replace(/\s+/gu, " ")
		.trim();
}

/** UTF-8 字节截断且不劈开码点。 */
export function truncateTitleUtf8(input: string, maxBytes: number): string {
	if (Buffer.byteLength(input, "utf8") <= maxBytes) return input;
	let used = 0;
	let output = "";
	for (const character of input) {
		const bytes = Buffer.byteLength(character, "utf8");
		if (used + bytes > maxBytes) break;
		output += character;
		used += bytes;
	}
	return output;
}

/** 确定性回退：首条提示的前 N 词，再受字节上限约束。 */
export function fallbackSessionTitle(input: string): string {
	const words = cleanTitleText(input).split(" ").filter(Boolean).slice(0, TITLE_FALLBACK_MAX_WORDS).join(" ");
	return truncateTitleUtf8(words, TITLE_FALLBACK_MAX_BYTES).trimEnd();
}
