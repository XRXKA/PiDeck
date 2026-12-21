/**
 * 命令风险分级判定（借鉴 Reman `NOTES.md` §二，纯函数无 IO）：
 * - `disaster`：灾难级命令，即使处于免审批模式也必须直接拒绝；
 * - `protected`：改 git 钩子/配置、读令牌/密钥或改宿主运行时数据，每次单独确认，不可记忆放行；
 * - `normal`：常规命令，交由正常策略处理。
 */

export type CommandRiskLevel = "normal" | "protected" | "disaster";

export type CommandRiskAssessment = {
	level: CommandRiskLevel;
	reason?: string;
};

const DISASTER_PATTERNS: ReadonlyArray<{ re: RegExp; reason: string }> = [
	{ re: /\b(?:mkfs(?:\.[a-z0-9]+)?|wipefs|fdisk|parted|diskpart|format\s+[a-z]:)\b/i, reason: "disk-format" },
	{ re: /\bdd\b[^\n]*\bof=\/dev\/(?:sd|nvme|vd|hd|disk)/i, reason: "raw-disk-write" },
	{ re: /\b(?:shutdown|reboot|poweroff|halt)\b|systemctl\s+(?:poweroff|reboot|halt|hibernate)/i, reason: "system-power" },
	{ re: /:\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;\s*:/, reason: "fork-bomb" },
	{ re: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(?:\/|~|\$HOME)(?:\s|$)/i, reason: "root-delete" },
	{ re: /\bbcdedit\b|\bvssadmin\s+delete\s+shadows\b/i, reason: "boot-recovery-tamper" },
];

const PROTECTED_PATTERNS: ReadonlyArray<{ re: RegExp; reason: string }> = [
	{ re: /\.git[\\/](?:hooks|config)\b|git\s+config\s+(?:--global|--system|--local)?\s*core\.hookspath/i, reason: "git-hooks-or-config" },
	{ re: /(?:GITLAB|YOUTRACK|OPENAI|ANTHROPIC|API)[-_]?(?:API|READ)?[-_]?TOKEN|\.env(?:\b|\.)|id_rsa|id_ed25519|\.ssh[\\/]/i, reason: "secret-or-token" },
	{ re: /AppData[\\/]Roaming[\\/]PiDeck\b|bot-groups\.json|agent-profiles\.json/i, reason: "runtime-data-dir" },
];

export function classifyCommandRisk(command: string): CommandRiskAssessment {
	const text = command.trim();
	if (!text) return { level: "normal" };
	for (const rule of DISASTER_PATTERNS) {
		if (rule.re.test(text)) return { level: "disaster", reason: rule.reason };
	}
	for (const rule of PROTECTED_PATTERNS) {
		if (rule.re.test(text)) return { level: "protected", reason: rule.reason };
	}
	return { level: "normal" };
}
