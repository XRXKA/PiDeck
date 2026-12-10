/**
 * 应用更新日志（CHANGELOG）拉取服务。
 *
 * 为何在主进程拉取而不是渲染层直接 fetch：
 * - 渲染层受 CORS 与 CSP 约束，raw 域名的跨域读取不可靠；
 * - 主进程可统一做超时/大小上限，行为与更新检查一致。
 *
 * ## 源策略
 *
 * 只从 GitHub raw 拉取（`raw.githubusercontent.com/XRXKA/PiDeck/<ref>/<file>`）。
 * 该 fork 没有国内镜像仓库，历史上的 AtomGit OpenAPI 通道已删除。
 *
 * 拿到响应仍不能「拿到就当成功」：响应要过内容校验（见 looksLikeChangelog），
 * 校验不过返回 null，由 UI 静默降级为「在浏览器打开」。
 */

import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gitHubReleasesBase, UPDATE_REPO, UPDATE_REPO_OWNER } from "../../shared/updateSources";
import { gitHubRawFileUrl } from "./repoFileSources";

/** CHANGELOG 文件名（按语言）——仓库根目录下的两套并行文件。 */
const CHANGELOG_FILE_ZH = "CHANGELOG.zh-CN.md";
const CHANGELOG_FILE_EN = "CHANGELOG.md";

/** 默认分支：与 catalog 更新的默认分支保持一致。 */
const DEFAULT_BRANCH = "main";

/** 单次请求超时（ms）。CHANGELOG 是纯文本，不需要 catalog 那样的 15s 宽限。 */
const DEFAULT_TIMEOUT_MS = 8_000;

/**
 * 正文大小上限（字节）。
 * 本仓库 CHANGELOG.zh-CN.md 当前约 125KB，留一个宽裕但能挡住异常响应的上限。
 */
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

/** 正文过短说明不是真 changelog（HTML 错误页/空响应），拒绝。 */
const MIN_VALID_LENGTH = 32;

/**
 * 缓存新鲜期（ms）。期内打开弹窗零网络、直接复用本地文件（秒开）。
 * CHANGELOG 的变更频率等于发版频率（数天一次），24h 足够新；
 * 期内真出了新版本，用户点「刷新」按钮即可强制取最新覆盖。
 */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type ChangelogLanguage = "zh" | "en";

export type ChangelogResult = {
	/** markdown 正文（已确认不是 HTML 壳）。 */
	markdown: string;
	/** 实际取到内容的源，供 UI 提示与诊断；旧缓存可能缺 source（读作 null）。 */
	source: "github" | null;
	/** 正文中解析出的版本条目数，仅用于日志/诊断。 */
	versionCount: number;
	/** 内容抓取时间（ISO）。缓存命中=当时；网络直取=本次。 */
	fetchedAt: string;
	/** 本次内容来自本地缓存（TTL 内复用，或网络失败兜底），未发生成功的网络请求。 */
	fromCache: boolean;
	/** 网络失败、退回旧缓存：内容可能不是最新，UI 应提示。 */
	stale: boolean;
};

/** 本地缓存条目（meta.json 里按语言存放的元数据 + 同目录的正文文件）。 */
type CachedChangelog = {
	markdown: string;
	fetchedAt: string;
	source: "github" | null;
	versionCount: number;
};

export type ChangelogServiceOptions = {
	/** 网络实现注入（单测）；默认 globalThis.fetch。 */
	fetchImpl?: typeof fetch;
	timeoutMs?: number;
	maxBytes?: number;
	/** 默认分支，默认 main。 */
	branch?: string;
	/**
	 * 本地缓存目录（一般传 `<userData>/changelog-cache`）。缺省禁用缓存——
	 * 类保持纯网络语义，缓存是调用方（主进程 handler）显式开启的能力。
	 */
	cacheDir?: string;
	/** 缓存新鲜期（ms），默认 24h；测试注入小值控制过期。 */
	cacheTtlMs?: number;
};

/**
 * 判断响应体是否长得像一份 CHANGELOG（而不是反爬/错误 HTML 页）。
 *
 * 校验点刻意保持"宽进严出"：只排除确定不是 markdown 的情形，不试图做严格的
 * markdown 解析——CHANGELOG 由维护者手写，格式只要大致合理就应放行。
 */
export function looksLikeChangelog(body: string): boolean {
	const text = body.trim();
	if (text.length < MIN_VALID_LENGTH) return false;
	// HTML 壳：反爬页/Apache 错误页都以 <!DOCTYPE 或 <html 开头。
	// 用 toLowerCase 前缀判断而不是 includes，避免正文里出现 "<html>" 字样（如
	// 某条 changelog 提到 HTML 相关改动）被误杀。
	const head = text.slice(0, 512).toLowerCase();
	if (head.startsWith("<!doctype") || head.startsWith("<html")) return false;
	// captcha 拦截页的兜底特征（即便不以上述前缀开头）
	if (head.includes("captcha")) return false;
	// 真正的 CHANGELOG 必有 markdown 标题（本仓库为 "## vX.Y.Z"）
	return /^#{1,3}\s/m.test(text);
}

/**
 * 从 changelog 正文中数出版本条目数（"## vX.Y.Z" 形态）。
 * 仅用于日志与诊断，不参与正确性判断。
 */
export function countChangelogVersions(markdown: string): number {
	const matches = markdown.match(/^##\s+v?\d+\.\d+/gm);
	return matches ? matches.length : 0;
}

/**
 * 生成候选源 URL 列表（按优先级）。
 *
 * 只剩 GitHub raw 一个源，返回单元素数组；保留数组形态是为了调用方沿用
 * 「逐个候选尝试」的写法，未来加源不必改调用点。文件名/分支做 URI 编码。
 */
export function buildChangelogUrls(input: { branch?: string; language: ChangelogLanguage }): { id: "github"; url: string }[] {
	const branch = input.branch ?? DEFAULT_BRANCH;
	const file = input.language === "zh" ? CHANGELOG_FILE_ZH : CHANGELOG_FILE_EN;
	return [{ id: "github", url: gitHubRawFileUrl(file, branch) }];
}

export class ChangelogService {
	private readonly fetchImpl: typeof fetch;
	private readonly timeoutMs: number;
	private readonly maxBytes: number;
	private readonly branch: string;
	private readonly cacheDir: string | null;
	private readonly cacheTtlMs: number;

	constructor(options: ChangelogServiceOptions = {}) {
		this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
		this.branch = options.branch ?? DEFAULT_BRANCH;
		this.cacheDir = options.cacheDir ?? null;
		this.cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
	}

	/**
	 * 拉取更新日志正文（带本地缓存）。
	 *
	 * 取用顺序：
	 * 1. 缓存新鲜（存在且未过 TTL）且非强制刷新 → 直接复用，零网络（秒开）；
	 * 2. 否则网络拉取，成功后写回缓存；
	 * 3. 网络失败但有旧缓存 → 退回旧缓存（stale=true，UI 提示可能不是最新）；
	 * 4. 无缓存 → 返回 null，调用方降级为「在浏览器打开」。
	 *
	 * 「刷新」按钮走 forceRefresh：跳过 TTL 强制拉最新，成功即覆盖缓存；
	 * 即便强制刷新失败，只要本地有缓存也仍然有内容可看（stale 兜底）。
	 */
	async getChangelog(language: ChangelogLanguage = "zh", options: { forceRefresh?: boolean } = {}): Promise<ChangelogResult | null> {
		const cached = await this.readCache(language);
		if (cached && !options.forceRefresh && this.isCacheFresh(cached.fetchedAt)) {
			return { ...cached, fromCache: true, stale: false };
		}

		const urls = buildChangelogUrls({ branch: this.branch, language });
		for (const candidate of urls) {
			try {
				const text = await this.downloadText(candidate.url);
				// 内容校验：200 也不等于拿到了合法 changelog（可能是错误页）。
				if (!looksLikeChangelog(text)) continue;
				const result: ChangelogResult = {
					markdown: text,
					source: candidate.id,
					versionCount: countChangelogVersions(text),
					fetchedAt: new Date().toISOString(),
					fromCache: false,
					stale: false,
				};
				await this.writeCache(language, result);
				return result;
			} catch {
				// 单源失败（网络/超时/过大/响应形态异常）静默尝试下一个源
			}
		}

		// 网络失败：有旧缓存就退回（stale 标注），让用户至少能看到上次的内容。
		if (cached) return { ...cached, fromCache: true, stale: true };
		return null;
	}

	/** 供 UI 降级用：CHANGELOG 在 GitHub 上的网页地址（走系统浏览器）。 */
	changelogPageUrl(language: ChangelogLanguage = "zh"): string {
		const file = language === "zh" ? CHANGELOG_FILE_ZH : CHANGELOG_FILE_EN;
		return `${gitHubReleasesBase()}/blob/${this.branch}/${file}`;
	}

	// ── 本地缓存：正文文件 + meta.json（按语言存抓取时间/来源）。全部静默容错——
	// 缓存读写失败只影响「复用/兜底」这一增益，绝不能反过来弄挂主流程。 ──

	private changelogCacheFile(language: ChangelogLanguage): string {
		return join(this.cacheDir ?? "", language === "zh" ? CHANGELOG_FILE_ZH : CHANGELOG_FILE_EN);
	}

	private isCacheFresh(fetchedAt: string): boolean {
		const ts = Date.parse(fetchedAt);
		if (!Number.isFinite(ts)) return false;
		return Date.now() - ts < this.cacheTtlMs;
	}

	private async readCache(language: ChangelogLanguage): Promise<CachedChangelog | null> {
		if (!this.cacheDir) return null;
		try {
			const markdown = await readFile(this.changelogCacheFile(language), "utf8");
			// 缓存内容同样过内容校验：防止历史脏数据（例如早期版本的坏缓存）被当正文渲染。
			if (!looksLikeChangelog(markdown)) return null;
			const metaRaw = await readFile(join(this.cacheDir, "meta.json"), "utf8").catch(() => null);
			const meta = (JSON.parse(metaRaw ?? "{}") as Record<string, unknown>)[language];
			const fetchedAt = typeof meta === "object" && meta !== null && typeof (meta as { fetchedAt?: unknown }).fetchedAt === "string" ? (meta as { fetchedAt: string }).fetchedAt : null;
			if (!fetchedAt) return null;
			return {
				markdown,
				fetchedAt,
				// 旧缓存可能记着已删除的源 id，只认 "github"，其余读作 null。
				source: typeof meta === "object" && meta !== null && (meta as { source?: unknown }).source === "github" ? "github" : null,
				versionCount: countChangelogVersions(markdown),
			};
		} catch {
			return null;
		}
	}

	private async writeCache(language: ChangelogLanguage, result: ChangelogResult): Promise<void> {
		if (!this.cacheDir) return;
		try {
			await mkdir(this.cacheDir, { recursive: true });
			const metaPath = join(this.cacheDir, "meta.json");
			const all = await readFile(metaPath, "utf8")
				.then((raw) => JSON.parse(raw) as Record<string, unknown>)
				.catch(() => ({}) as Record<string, unknown>);
			all[language] = {
				fetchedAt: result.fetchedAt,
				source: result.source,
				versionCount: result.versionCount,
			};
			// 正文与 meta 各自落盘；任一失败（如磁盘满）都静默——下次拉取会再写。
			await Promise.all([writeFile(this.changelogCacheFile(language), result.markdown, "utf8"), writeFile(metaPath, JSON.stringify(all, null, 2), "utf8")]);
		} catch {
			// 缓存写失败不影响本次返回结果
		}
	}

	/** 带超时、大小上限与 UA 的文本下载（形态与 PiAiCatalogUpdater.downloadText 一致）。 */
	private async downloadText(url: string): Promise<string> {
		const controller = new AbortController();
		// 超时中止：网络挂起（DNS/连接阶段）时同样生效，防止 UI 长期转圈。
		const timer = setTimeout(() => controller.abort(), this.timeoutMs);
		try {
			const response = await this.fetchImpl(url, {
				signal: controller.signal,
				redirect: "follow",
				headers: { "user-agent": "PiDeck-changelog" },
			});
			if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
			const buffer = await response.arrayBuffer();
			if (buffer.byteLength > this.maxBytes) {
				throw new Error(`response too large (${buffer.byteLength} bytes) for ${url}`);
			}
			return new TextDecoder("utf-8").decode(buffer);
		} finally {
			clearTimeout(timer);
		}
	}
}
