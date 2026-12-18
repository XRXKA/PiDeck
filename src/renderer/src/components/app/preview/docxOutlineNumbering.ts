export type OutlineHeadingLike = {
	readonly depth: number;
	readonly heading: { readonly text: string };
};

const EXISTING_NUMBER_PREFIX_RE = /^\d+(?:\.\d+)*(?:[\s.、):：-]|$)/;

/** 计算大纲条目的层级编号数组（如 ["1", "2", "2.1", "2.1.1"]）。 */
export function computeOutlineNumbers(items: readonly { readonly depth: number }[]): string[] {
	const counters: number[] = [];
	return items.map((item) => {
		const depth = Math.max(0, Math.floor(item.depth));
		while (counters.length <= depth) counters.push(0);
		counters.length = depth + 1;
		counters[depth] += 1;
		return counters.join(".");
	});
}

/**
 * 为 Word 导航大纲补全层级标题号（如 1、2、2.1、2.1.1）。
 * 若标题原文已带数字编号前缀，则保留原文不重复拼接。
 */
export function buildNumberedOutlineLabels(items: readonly OutlineHeadingLike[]): string[] {
	const numbers = computeOutlineNumbers(items);
	return items.map((item, idx) => {
		const text = item.heading.text.trim();
		if (EXISTING_NUMBER_PREFIX_RE.test(text)) return text;
		return `${numbers[idx]} ${text}`;
	});
}
