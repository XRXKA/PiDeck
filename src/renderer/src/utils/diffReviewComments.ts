import { atom } from "jotai";

/**
 * Diff 行级评审批注草稿（概念借鉴自 Pi Roam `plugins/vcs`）。
 *
 * - 纯渲染层草稿，不写盘、不新增 pi↔PiDeck 通道；
 * - 每条批注锚定 filePath + side ("old" | "new") + startLine..endLine + 引用文本 `quote`；
 * - 刷新 diff 后，若同一文件对应行段内容不再匹配 `quote`，界面自动标记 `outdated`；
 * - 点击「发送」时将全部草稿打包为一个 `<review-comments>` 块追加到当前会话 Composer。
 */

export const MAX_REVIEW_QUOTE_LINES = 50;
export const MAX_REVIEW_BODY_CHARS = 8_000;

export type DiffReviewSide = "old" | "new";

export type DiffReviewComment = {
	id: string;
	filePath: string;
	side: DiffReviewSide;
	startLine: number;
	endLine: number;
	quote: string;
	body: string;
	createdAt: number;
};

export const diffReviewCommentsAtom = atom<DiffReviewComment[]>([]);

export function extractLineQuote(content: string, startLine: number, endLine: number, maxLines = MAX_REVIEW_QUOTE_LINES): string {
	if (!content) return "";
	const lines = content.split(/\r?\n/);
	if (lines.length === 0) return "";
	const safeStart = Math.max(1, Math.min(lines.length, Math.floor(startLine)));
	const safeEnd = Math.max(safeStart, Math.min(lines.length, Math.floor(endLine)));
	const boundedEnd = Math.min(safeEnd, safeStart + Math.max(1, maxLines) - 1);
	return lines.slice(safeStart - 1, boundedEnd).join("\n");
}

function normalizeQuote(text: string): string {
	return text.replace(/\r\n/g, "\n").trimEnd();
}

export function isDiffReviewCommentOutdated(comment: DiffReviewComment, oldContent: string, newContent: string): boolean {
	if (!comment.quote) return false;
	const targetContent = comment.side === "old" ? oldContent : newContent;
	const currentQuote = extractLineQuote(targetContent, comment.startLine, comment.endLine);
	return normalizeQuote(currentQuote) !== normalizeQuote(comment.quote);
}

function escapeXmlAttr(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatReviewCommentsPrompt(comments: readonly DiffReviewComment[], outdatedIds?: ReadonlySet<string>): string {
	if (comments.length === 0) return "";
	const blocks = comments.map((comment) => {
		const lineRange = comment.endLine > comment.startLine ? `${comment.startLine}-${comment.endLine}` : `${comment.startLine}`;
		const outdatedAttr = outdatedIds?.has(comment.id) ? ' outdated="true"' : "";
		const header = `<comment file="${escapeXmlAttr(comment.filePath)}" side="${comment.side}" lines="${lineRange}"${outdatedAttr}>`;
		const parts = [header];
		if (comment.quote.trim()) {
			parts.push("```");
			parts.push(comment.quote.trimEnd());
			parts.push("```");
		}
		parts.push(comment.body.trim());
		parts.push("</comment>");
		return parts.join("\n");
	});
	return `<review-comments>\n${blocks.join("\n\n")}\n</review-comments>`;
}
