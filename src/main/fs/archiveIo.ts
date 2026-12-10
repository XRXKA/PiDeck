/**
 * 归档下载 / 解压的真实实现（纯 IO 适配层，可注入替身，测试不碰网络与 tar）。
 *
 * 约定：
 * - 下载走 Electron `net`（尊重应用代理设置，与 app update 同源），不走 node fetch；
 * - 解压优先走系统自带 tar（Windows/macOS/Linux 均有，原生实现快约 5 倍），
 *   npm `tar`（纯 JS、无原生模块）作为兜底，安全语义一致。
 */
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { clearTimeout, setTimeout } from "node:timers";
import { net } from "electron";
import * as tar from "tar";

/** 下载器：`onProgress(receivedBytes, totalBytes|undefined)`，支持取消与 Range 续传。 */
export type ArchiveDownloader = (url: string, destPath: string, onProgress?: (received: number, total?: number) => void, signal?: AbortSignal, options?: { resumeFromBytes?: number }) => Promise<void>;

/** 解压器：把 tarball 解到 destDir（destDir 由调用方创建并保证为空）。 */
export type ArchiveExtractor = (archivePath: string, destDir: string) => Promise<void>;

/** 计算文件 sha256（小写 hex）。 */
export async function sha256OfFile(filePath: string): Promise<string> {
	const hash = createHash("sha256");
	const stream = createReadStream(filePath);
	for await (const chunk of stream) hash.update(chunk as Buffer);
	return hash.digest("hex");
}

/**
 * 归档内条目 → 落盘路径的安全判定（tar slip 防护）。
 * 只接受相对路径、不接受 `..` 段，且解析后必须仍在 destDir 内。
 */
export function isSafeArchiveEntry(destDir: string, entryPath: string): boolean {
	const normalized = entryPath.replace(/\\/g, "/");
	if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return false;
	if (normalized.split("/").includes("..")) return false;
	const target = resolve(destDir, normalized);
	const rel = relative(destDir, target);
	return rel === "" || (!rel.startsWith("..") && !resolve(destDir, rel).startsWith(".."));
}

/** 重定向跟随上限：GitHub Release 资产会 302 到对象存储，正常 1~2 跳。 */
const MAX_REDIRECTS = 5;
/** 大归档可能要下几分钟，但卡死的连接不能永久阻塞。 */
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;

function resolveSystemTar(): string | null {
	if (process.platform === "win32") {
		const windowsTar = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\tar.exe`;
		return existsSync(windowsTar) ? windowsTar : null;
	}
	if (process.platform === "darwin") {
		// macOS 一直自带 /usr/bin/tar（bsdtar）。
		return existsSync("/usr/bin/tar") ? "/usr/bin/tar" : null;
	}
	// Linux：GUI 启动的 PATH 不保证完整，直接探测常见位置（/bin 多为 /usr/bin 的符号链接）。
	for (const candidate of ["/usr/bin/tar", "/bin/tar"]) {
		if (existsSync(candidate)) return candidate;
	}
	return null;
}
const execFileAsync = promisify(execFile);

/**
 * 解压 tar/tar.gz 到目标目录。
 * 只接受安全条目（拒绝绝对路径与 `..` 逃逸），越界的条目直接丢弃——tar slip 会让
 * 归档写穿数据目录，宁可装不上也不能装出洞。
 *
 * 性能：几万个小文件的归档，纯 JS 的 npm tar 解压约 80s；系统自带 tar
 * （Windows System32\tar.exe / macOS /usr/bin\tar / Linux /usr/bin\tar）原生实现实测
 * ~16s（快约 5 倍）。三个平台都优先走系统 tar 两遍式（先 `-tf` 列出全部条目做安全校验，
 * 任一条目越界就整体回退 npm tar 逐条过滤，保持与旧实现相同的安全语义），系统 tar
 * 不可用或执行失败也回退 npm tar。
 */
export function createTarExtractor(log?: (scope: string, message: string, detail?: unknown) => void, reject?: (path: string) => boolean): ArchiveExtractor {
	return async (archivePath, destDir) => {
		mkdirSync(destDir, { recursive: true });
		const systemTar = resolveSystemTar();
		if (systemTar) {
			try {
				await extractWithSystemTar(systemTar, archivePath, destDir, log, reject);
				return;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				log?.("archive", "system tar extraction failed, falling back to npm tar", {
					tar: systemTar,
					error: message,
				});
			}
		}
		await tar.x({
			file: archivePath,
			cwd: destDir,
			filter: (path: string) => {
				if (reject?.(path)) return false;
				if (!isSafeArchiveEntry(destDir, path)) {
					log?.("archive", "rejected unsafe archive entry", { path });
					return false;
				}
				return true;
			},
		});
	};
}

/** 系统 tar 两遍式解压：先全量列条目做安全校验（任一越界即抛错回退），再解压。
 *  `-tf` / `-xf archive -C dir` 在 bsdtar（Windows、macOS）与 GNU tar（Linux）上语义一致。
 */
async function extractWithSystemTar(tarBin: string, archivePath: string, destDir: string, log: ((scope: string, message: string, detail?: unknown) => void) | undefined, reject: ((path: string) => boolean) | undefined): Promise<void> {
	// -tf 只是流式读归档头部目录（4.4 万条目实测 ~1s），不解落磁盘。
	const { stdout } = await execFileAsync(tarBin, ["-tf", archivePath], {
		windowsHide: true,
		maxBuffer: 1 << 26,
	});
	for (const entry of stdout.split(/\r?\n/)) {
		if (!entry) continue;
		if (reject?.(entry) || !isSafeArchiveEntry(destDir, entry)) {
			log?.("archive", "rejected unsafe archive entry", { path: entry });
			throw new Error(`unsafe archive entry: ${entry}`);
		}
	}
	await execFileAsync(tarBin, ["-xf", archivePath, "-C", destDir], {
		windowsHide: true,
	});
}

/**
 * 用 Electron net 下载到文件（跟随重定向、支持取消、进度与 Range 续传）。
 * 与 app update 不同源的地方：归档较大（数十 MB），这里按 chunk 落盘
 * 而不是整份进内存，避免峰值内存翻倍。
 *
 * 续传（`options.resumeFromBytes`）：几百 MB 的模型/运行时一旦断线就重下，体验不可接受。
 * 调用方把已落盘的字节数传进来，这里带 `Range` 请求剩余部分并追加写；
 * 服务端不理 Range（回 200 全量）时按全量重写，语义仍然正确——最终校验由调用方负责。
 */
export function createNetDownloader(log?: (scope: string, message: string, detail?: unknown) => void): ArchiveDownloader {
	return async (url, destPath, onProgress, signal, options) => {
		// file:// / 本地路径：直接复制，不走 net（Electron net 不发 file 请求）。
		const localPath = localPathFromUrl(url);
		if (localPath) {
			if (!existsSync(localPath)) throw new Error("local archive not found");
			mkdirSync(dirname(destPath), { recursive: true });
			copyFileSync(localPath, destPath);
			onProgress?.(statSync(destPath).size, statSync(destPath).size);
			return;
		}
		mkdirSync(dirname(destPath), { recursive: true });
		// 断点不存在（文件被清掉/还没写过）就按 0 处理，别让 Range 头写出 `bytes=0-` 之外的怪值。
		let offset = Math.max(0, options?.resumeFromBytes ?? 0);
		if (offset > 0 && !existsSync(destPath)) offset = 0;
		let currentUrl = url;
		for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
			if (signal?.aborted) throw new Error("download aborted");
			const response = await requestOnce(currentUrl, destPath, onProgress, signal, log, offset);
			if (response.kind === "done") return;
			if (response.kind === "restart") {
				// 服务端说这个起点无效（416：远端比我们手里的文件小，或干脆不支持分段）
				// ——半截文件不可信，从 0 重来。
				offset = 0;
				continue;
			}
			currentUrl = response.location;
		}
		throw new Error("too many redirects");
	};
}

/**
 * 把 `file://` URL 或裸绝对路径转成本地文件路径；http(s) 返回 undefined。
 *
 * 用途：内网/离线分发与本地验证。Electron 的 `net` 不发 file:// 请求，所以索引
 * 与 tarball 都允许指到本地文件——这样在 runtime 还没上传到 Release 之前，
 * 整条安装链路（选版本 → 校验 → 解压 → 落位）也能端到端跑通。
 */
function localPathFromUrl(url: string): string | undefined {
	if (url.startsWith("file://")) {
		try {
			return fileURLToPath(url);
		} catch {
			return undefined;
		}
	}
	// 裸绝对路径：Windows 盘符路径或 POSIX 根路径。
	if (/^[a-zA-Z]:[\\/]/.test(url) || url.startsWith("/")) return url;
	return undefined;
}

type RequestOutcome = { kind: "done" } | { kind: "redirect"; location: string } | { kind: "restart" };

/**
 * 排空不打算消费的响应体（重定向 / 错误响应）。
 * 不读完会让底层连接一直挂着，重定向链一长就堆积 socket。
 */
function discardResponse(response: Electron.IncomingMessage): void {
	response.on("error", () => {
		/* A discarded response may still report a late transport error. */
	});
	response.on("data", () => {
		/* 丢弃 */
	});
}

function requestOnce(url: string, destPath: string, onProgress: ((received: number, total?: number) => void) | undefined, signal: AbortSignal | undefined, log: ((scope: string, message: string, detail?: unknown) => void) | undefined, resumeFrom: number): Promise<RequestOutcome> {
	return new Promise<RequestOutcome>((resolvePromise, rejectPromise) => {
		// Electron follows redirects by default. Manual mode keeps each hop inside our cleanup/deadline.
		const request = net.request({ url, redirect: "manual" });
		const transferController = new AbortController();
		let transfer: Promise<void> | undefined;
		let settled = false;
		let timeout: ReturnType<typeof setTimeout> | undefined;
		const cleanup = () => {
			if (timeout !== undefined) clearTimeout(timeout);
			signal?.removeEventListener("abort", onAbort);
		};
		const fail = (error: Error) => {
			if (settled) return;
			settled = true;
			cleanup();
			transferController.abort();
			request.abort();
			// Wait for the file pipeline to close before the caller can remove/retry the partial file.
			if (transfer)
				void transfer.then(
					() => rejectPromise(error),
					() => rejectPromise(error),
				);
			else rejectPromise(error);
		};
		const settle = (outcome: RequestOutcome) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolvePromise(outcome);
			if (outcome.kind !== "done") request.abort();
		};
		const refreshTimeout = () => {
			if (settled) return;
			if (timeout !== undefined) clearTimeout(timeout);
			timeout = setTimeout(() => fail(new Error(`download timed out after ${DOWNLOAD_IDLE_TIMEOUT_MS / 1_000} seconds without progress`)), DOWNLOAD_IDLE_TIMEOUT_MS);
		};
		const onAbort = () => fail(new Error("download aborted"));

		if (resumeFrom > 0) request.setHeader("Range", `bytes=${resumeFrom}-`);
		request.on("redirect", (_status, _method, location) => settle({ kind: "redirect", location }));
		request.on("response", (response) => {
			response.on("aborted", () => fail(new Error("download aborted by remote")));
			response.on("error", (error) => fail(error));
			if (settled) {
				discardResponse(response);
				return;
			}
			refreshTimeout();
			const status = response.statusCode;
			if (status >= 300 && status < 400) {
				const location = response.headers.location;
				const target = Array.isArray(location) ? location[0] : location;
				if (!target) {
					fail(new Error(`redirect without location (${status})`));
					return;
				}
				try {
					settle({ kind: "redirect", location: new URL(target, url).toString() });
				} catch {
					fail(new Error("invalid download redirect"));
				}
				return;
			}
			// 416：请求起点超出远端资源长度。手里的半截文件不可信，交回外层从 0 重来。
			if (status === 416) {
				log?.("archive", "range not satisfiable, restarting from zero", { resumeFrom });
				settle({ kind: "restart" });
				return;
			}
			if (status < 200 || status >= 300) {
				fail(new Error(`download failed with status ${status}`));
				return;
			}
			// Only 206 appends; a server ignoring Range with 200 must replace the partial file.
			const resuming = resumeFrom > 0 && status === 206;
			const totalHeader = response.headers["content-length"];
			const contentLength = Array.isArray(totalHeader) ? Number.parseInt(totalHeader[0] ?? "", 10) : Number.parseInt(String(totalHeader ?? ""), 10);
			const rangeTotal = resuming ? parseContentRangeTotal(response.headers["content-range"]) : undefined;
			const totalBytes = Number.isFinite(contentLength) ? (resuming ? (rangeTotal ?? resumeFrom + contentLength) : contentLength) : undefined;
			let received = resuming ? resumeFrom : 0;
			response.on("data", (chunk: Buffer) => {
				if (settled) return;
				refreshTimeout();
				received += chunk.length;
				onProgress?.(received, totalBytes);
			});
			const writeStream = createWriteStream(destPath, { flags: resuming ? "a" : "w" });
			transfer = pipeline(response as unknown as NodeJS.ReadableStream, writeStream, { signal: transferController.signal });
			void transfer.then(
				() => settle({ kind: "done" }),
				(error: unknown) => fail(error instanceof Error ? error : new Error(String(error))),
			);
		});

		request.on("error", (error) => fail(error));
		request.on("abort", onAbort);
		signal?.addEventListener("abort", onAbort, { once: true });
		refreshTimeout();
		if (signal?.aborted) onAbort();
		else request.end();
	});
}

/** 从 `Content-Range: bytes 512-1023/1024` 里取资源总长；解析失败返回 undefined。 */
function parseContentRangeTotal(header: string | string[] | undefined): number | undefined {
	const raw = Array.isArray(header) ? header[0] : header;
	const matched = /\/\s*(\d+)\s*$/.exec(raw ?? "");
	if (!matched) return undefined;
	const total = Number.parseInt(matched[1] ?? "", 10);
	return Number.isFinite(total) ? total : undefined;
}
