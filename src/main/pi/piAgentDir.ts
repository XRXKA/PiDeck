import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
// 带 .ts 扩展名：cloudSync 等模块由 Node type stripping 直跑（无 bundler 解析扩展名）。
import { PROBE_AGENT_DIR_ENV } from "./probeDraftConfig.ts";

/**
 * pi 的 agent 目录覆盖变量（pi `getAgentDir()` 优先读它，否则用 `~/.pi/agent`）。
 *
 * 为什么 PiDeck 必须跟着它走：pi 子进程继承 PiDeck 的进程环境，用户级设置
 * （Windows 用户环境变量、shell profile、`--agent-dir`）会把 pi 的 profile 挪到
 * 别处（例如 `D:\PI`）。PiDeck 若继续写死 `~/.pi/agent`，设置里列出的技能 /
 * 扩展 / 提示词 / 会话就与 pi 实际读写的那套不是同一个目录——用户会看到
 * 「技能管理里有 PI agent，但 PiDeck 设置里一个都没有」。
 */
export const PI_AGENT_DIR_ENV = PROBE_AGENT_DIR_ENV;

function normalizeForCompare(path: string): string {
	const trimmed = path.trim().replace(/[\\/]+$/, "");
	const absolute = isAbsolute(trimmed) ? resolve(trimmed) : trimmed;
	return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

/** 是否本机默认 profile 的 home：只有它才采纳环境变量覆盖。 */
function isLocalHome(home: string): boolean {
	return normalizeForCompare(home) === normalizeForCompare(homedir());
}

/** pi 对变量值做 `~` 展开（pi 侧同样是 expandTildePath）。 */
function expandTilde(value: string): string {
	if (value === "~") return homedir();
	if (value.startsWith("~/") || value.startsWith("~\\")) return join(homedir(), value.slice(2));
	return value;
}

/** 读环境变量覆盖；未设置或空白返回 null。 */
export function readPiAgentDirOverride(): string | null {
	const raw = process.env[PI_AGENT_DIR_ENV]?.trim();
	if (!raw) return null;
	return expandTilde(raw).replace(/[\\/]+$/, "") || null;
}

/**
 * 解析 pi 的 agent 目录：默认 `<home>/.pi/agent`，本机默认 profile 采纳
 * `PI_CODING_AGENT_DIR` 覆盖。
 *
 * 显式注入的 home（单测临时目录、WSL 的 UNC home）保持隔离，绝不采纳该变量：
 * - 开发机上恰好设了变量时，用例的读写不能跑到真实用户 profile 里；
 * - WSL 的 pi 在发行版内部启动，看不到 Windows 侧的用户环境变量，它的 profile
 *   永远是 `<WSL HOME>/.pi/agent`（宿主侧即 UNC home）。
 */
export function resolvePiAgentDir(home?: string): string {
	const base = home ?? homedir();
	const override = readPiAgentDirOverride();
	if (override && isLocalHome(base)) return override;
	return join(base, ".pi", "agent");
}
