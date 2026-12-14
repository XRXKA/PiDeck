/**
 * Markdown 标题大纲提取纯函数（零 DOM/React 依赖，可直接单测）。
 */

export type MarkdownHeadingItem = {
	id: string;
	level: 1 | 2 | 3 | 4 | 5 | 6;
	text: string;
	index: number;
};

const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})/;
const ATX_HEADING_RE = /^\s{0,3}(#{1,6})(?:[ \t]+|$)(.*)$/;

/** 清理 ATX 标题文本中的行内 Markdown 语法与可选尾部 `#` 闭合符。 */
function cleanHeadingText(raw: string): string {
	// 按 CommonMark 去掉尾部可选闭合 #（需在空白之后）
	let text = raw.replace(/[ \t]+#+[ \t]*$/, "").trim();
	// 图片 ![alt](url) -> alt；链接 [label](url) -> label
	text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
	text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
	// 行内代码 `code` -> code
	text = text.replace(/`([^`]*)`/g, "$1");
	// 粗体 / 斜体 / 删除线
	text = text.replace(/(\*\*|__|~~)(.*?)\1/g, "$2");
	text = text.replace(/(\*|_)(.*?)\1/g, "$2");
	// 残留简单 HTML 标签
	text = text.replace(/<\/?[^>]+>/g, "");
	return text.replace(/\s+/g, " ").trim();
}

/**
 * 从 Markdown 原文中提取 ATX 标题列表，自动跳过围栏代码块（``` / ~~~）。
 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeadingItem[] {
	if (!markdown) return [];
	const lines = markdown.split(/\r?\n/);
	const headings: MarkdownHeadingItem[] = [];
	let fenceChar: "`" | "~" | null = null;
	let fenceLength = 0;

	for (const line of lines) {
		if (fenceChar !== null) {
			const trimmed = line.trim();
			if (trimmed.startsWith(fenceChar.repeat(fenceLength)) && new RegExp(`^\\${fenceChar}{${fenceLength},}\\s*$`).test(trimmed)) {
				fenceChar = null;
				fenceLength = 0;
			}
			continue;
		}

		const fenceMatch = FENCE_OPEN_RE.exec(line);
		if (fenceMatch) {
			const marker = fenceMatch[1];
			// 反引号围栏的信息字符串不允许再包含反引号
			if (marker[0] === "`" && line.slice(fenceMatch[0].length).includes("`")) {
				// 当作普通行继续
			} else {
				fenceChar = marker[0] as "`" | "~";
				fenceLength = marker.length;
				continue;
			}
		}

		const headingMatch = ATX_HEADING_RE.exec(line);
		if (!headingMatch) continue;
		const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
		const text = cleanHeadingText(headingMatch[2] ?? "");
		if (!text) continue;
		const index = headings.length;
		headings.push({
			id: `md-heading-${index}`,
			level,
			text,
			index,
		});
	}

	return headings;
}

/** 按最大标题级别过滤目录项（例如 maxLevel=1 时只保留 H1）。 */
export function filterHeadingsByMaxLevel(headings: readonly MarkdownHeadingItem[], maxLevel: number): MarkdownHeadingItem[] {
	if (maxLevel >= 6) return [...headings];
	return headings.filter((item) => item.level <= maxLevel);
}

/**
 * 根据正文当前激活的原始标题索引，定位在当前分级过滤下应当高亮的可见标题索引（原 item.index）。
 * 若当前正处于被收起的子标题（如 H2/H3）内，则向上回溯到最近的可见祖先/前置标题。
 */
export function findActiveVisibleHeadingIndex(headings: readonly MarkdownHeadingItem[], activeRawIndex: number, maxLevel: number): number | null {
	if (headings.length === 0) return null;
	const clamped = Math.max(0, Math.min(activeRawIndex, headings.length - 1));
	for (let i = clamped; i >= 0; i--) {
		if (headings[i].level <= maxLevel) {
			return headings[i].index;
		}
	}
	return null;
}
