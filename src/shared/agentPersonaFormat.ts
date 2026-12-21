/**
 * 将智能体的 systemPrompt、工作规范条目（norms[]）与自动检查偏好合并成单一运行时提示词（纯函数）。
 * 放在 shared/ 以便主进程（agentPersonaInstruction）与渲染层（useAppSessionCreation）共用同一份语义；
 * 未配置 norms / autoCheck 时严格退化为 systemPrompt.trim()，保证既有智能体字节级零变化。
 */
export type AgentPersonaSource = {
	systemPrompt: string;
	norms?: readonly string[];
	autoCheck?: boolean;
};

export function formatAgentPersonaPrompt(agent: AgentPersonaSource | undefined): string {
	if (!agent) return "";
	const parts: string[] = [];
	const base = agent.systemPrompt.trim();
	if (base) parts.push(base);
	const norms = (agent.norms ?? []).map((item) => item.trim()).filter(Boolean);
	if (norms.length > 0) {
		parts.push(`【工作规范】\n${norms.map((item) => `- ${item}`).join("\n")}`);
	}
	if (agent.autoCheck === true) {
		parts.push("【自动检查】\n修改代码后请主动执行与改动相关的检查命令并核对输出。");
	}
	return parts.join("\n\n");
}
