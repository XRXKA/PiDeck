/**
 * 文件打开方式（内置应用 / 系统应用）的按类型路由与默认值。
 */

export type FileOpenTool = "builtin" | "system";
export type FileTabOpenMode = "permanent" | "preview";
export type DocxOpenMode = "readonly" | "edit";

export function normalizeFileOpenEnums(target: { fileOpenTool?: unknown; fileTabOpenMode?: unknown; docxOpenMode?: unknown }, fallback: { fileOpenTool: FileOpenTool; fileTabOpenMode: FileTabOpenMode; docxOpenMode: DocxOpenMode }): void {
	if (target.fileOpenTool !== "builtin" && target.fileOpenTool !== "system") target.fileOpenTool = fallback.fileOpenTool;
	if (target.fileTabOpenMode !== "permanent" && target.fileTabOpenMode !== "preview") target.fileTabOpenMode = fallback.fileTabOpenMode;
	if (target.docxOpenMode !== "readonly" && target.docxOpenMode !== "edit") target.docxOpenMode = fallback.docxOpenMode;
}

export function sanitizeFileOpenPatch(patch: Record<string, unknown>): void {
	if ("fileOpenTool" in patch && patch.fileOpenTool !== "builtin" && patch.fileOpenTool !== "system") delete patch.fileOpenTool;
	if ("fileTabOpenMode" in patch && patch.fileTabOpenMode !== "permanent" && patch.fileTabOpenMode !== "preview") delete patch.fileTabOpenMode;
	if ("docxOpenMode" in patch && patch.docxOpenMode !== "readonly" && patch.docxOpenMode !== "edit") delete patch.docxOpenMode;
}

export type FileOpenTypeCategory = "markdown" | "pdf" | "office" | "image" | "code" | "other";

export type FileOpenToolByType = Record<FileOpenTypeCategory, FileOpenTool>;

export const FILE_OPEN_TYPE_CATEGORIES: readonly FileOpenTypeCategory[] = ["markdown", "pdf", "office", "image", "code", "other"] as const;

export function createDefaultFileOpenToolByType(): FileOpenToolByType {
	return {
		markdown: "builtin",
		pdf: "builtin",
		office: "builtin",
		image: "builtin",
		code: "builtin",
		other: "builtin",
	};
}

const MARKDOWN_EXTS = new Set(["md", "mdx", "markdown"]);
const PDF_EXTS = new Set(["pdf"]);
const OFFICE_EXTS = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif", "mp3", "wav", "ogg", "m4a", "flac", "mp4", "webm", "mov", "mkv"]);
const CODE_EXTS = new Set([
	"ts",
	"tsx",
	"js",
	"jsx",
	"mjs",
	"cjs",
	"mts",
	"cts",
	"json",
	"jsonc",
	"yaml",
	"yml",
	"toml",
	"ini",
	"cfg",
	"conf",
	"env",
	"html",
	"htm",
	"css",
	"scss",
	"less",
	"xml",
	"csv",
	"tsv",
	"py",
	"go",
	"rs",
	"java",
	"kt",
	"c",
	"cpp",
	"cc",
	"h",
	"hpp",
	"cs",
	"rb",
	"php",
	"swift",
	"sh",
	"bash",
	"zsh",
	"ps1",
	"sql",
	"txt",
	"log",
]);

/** 根据文件路径/扩展名归类文件类型。 */
export function resolveFileOpenTypeCategory(filePath: string): FileOpenTypeCategory {
	const name = filePath.split(/[/\\]/).pop() ?? filePath;
	const dotIndex = name.lastIndexOf(".");
	const ext = dotIndex > 0 ? name.slice(dotIndex + 1).toLowerCase() : "";
	if (MARKDOWN_EXTS.has(ext)) return "markdown";
	if (PDF_EXTS.has(ext)) return "pdf";
	if (OFFICE_EXTS.has(ext)) return "office";
	if (IMAGE_EXTS.has(ext)) return "image";
	if (CODE_EXTS.has(ext)) return "code";
	return "other";
}

/** 解析指定文件应使用的打开方式。 */
export function resolveFileOpenTool(filePath: string, byType: Partial<Record<FileOpenTypeCategory, FileOpenTool>> | undefined, fallback: FileOpenTool = "builtin"): FileOpenTool {
	const category = resolveFileOpenTypeCategory(filePath);
	const configured = byType?.[category];
	return configured === "system" || configured === "builtin" ? configured : fallback;
}
