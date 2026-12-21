import type { AgentProfile } from "../../../shared/types";
import type { BotGroup } from "./botGroups";

/**
 * 兼容 PiBot `team.json`（`format: "pibot-team", version: 3`）的轻量导入/导出编解码器：
 * 只映射 PiDeck 当前支持的核心字段（名称、简介、人设、工作规范 norms、autoCheck、群组与成员分工）。
 */

export type LocalizedText = string | { zh?: string; en?: string };

export type PiBotTeamBot = {
	ref: string;
	name: LocalizedText;
	description?: LocalizedText;
	systemPrompt: LocalizedText;
	norms?: LocalizedText;
	autoCheck?: boolean;
};

export type PiBotTeamGroup = {
	name: LocalizedText;
	description?: LocalizedText;
	memberRefs: string[];
	coordinatorRef: string;
	maxAutoRounds?: number;
};

export type PiBotTeamDocument = {
	format: "pibot-team";
	version: 3;
	bots: PiBotTeamBot[];
	groups: PiBotTeamGroup[];
};

function pickLocalized(value: LocalizedText | undefined, locale: "zh" | "en" = "zh"): string {
	if (typeof value === "string") return value.trim();
	if (!value || typeof value !== "object") return "";
	return (locale === "zh" ? value.zh || value.en : value.en || value.zh)?.trim() ?? "";
}

function splitNormsText(text: string): string[] {
	return text
		.split(/\r?\n/)
		.map((line) => line.replace(/^\s*[-*•]\s+/, "").trim())
		.filter(Boolean);
}

export function exportBotGroupAsPiBotTeam(group: BotGroup, members: readonly AgentProfile[]): PiBotTeamDocument {
	const memberList = group.memberAgentIds.map((id) => members.find((a) => a.id === id)).filter((a): a is AgentProfile => Boolean(a));
	return {
		format: "pibot-team",
		version: 3,
		bots: memberList.map((agent) => ({
			ref: agent.id,
			name: { zh: agent.name, en: agent.name },
			description: { zh: agent.description, en: agent.description },
			systemPrompt: { zh: agent.systemPrompt, en: agent.systemPrompt },
			...(agent.norms?.length ? { norms: { zh: agent.norms.map((n) => `- ${n}`).join("\n") } } : {}),
			...(typeof agent.autoCheck === "boolean" ? { autoCheck: agent.autoCheck } : {}),
		})),
		groups: [
			{
				name: { zh: group.name, en: group.name },
				description: { zh: group.description, en: group.description },
				memberRefs: memberList.map((a) => a.id),
				coordinatorRef: memberList.some((a) => a.id === group.coordinatorAgentId) ? group.coordinatorAgentId : (memberList[0]?.id ?? ""),
				maxAutoRounds: group.maxAutoRounds,
			},
		],
	};
}

export function parsePiBotTeamJson(
	rawJson: string,
	locale: "zh" | "en" = "zh",
):
	| {
			ok: true;
			bots: Array<{ ref: string; name: string; description: string; systemPrompt: string; norms: string[]; autoCheck?: boolean }>;
			groups: Array<{ name: string; description: string; memberRefs: string[]; coordinatorRef: string; maxAutoRounds?: number }>;
	  }
	| { ok: false; error: string } {
	let parsed: unknown;
	try {
		parsed = JSON.parse(rawJson);
	} catch {
		return { ok: false, error: "INVALID_JSON" };
	}
	if (typeof parsed !== "object" || parsed === null) return { ok: false, error: "INVALID_DOCUMENT" };
	const doc = parsed as Record<string, unknown>;
	if (doc.format !== "pibot-team") return { ok: false, error: "UNSUPPORTED_FORMAT" };

	const rawBots = Array.isArray(doc.bots) ? doc.bots : [];
	const bots = rawBots
		.map((entry) => {
			if (typeof entry !== "object" || entry === null) return null;
			const item = entry as Record<string, unknown>;
			const ref = typeof item.ref === "string" ? item.ref.trim() : "";
			const name = pickLocalized(item.name as LocalizedText, locale);
			const systemPrompt = pickLocalized(item.systemPrompt as LocalizedText, locale);
			if (!ref || !name || !systemPrompt) return null;
			const rawNorms = pickLocalized(item.norms as LocalizedText | undefined, locale);
			return {
				ref,
				name,
				description: pickLocalized(item.description as LocalizedText | undefined, locale),
				systemPrompt,
				norms: rawNorms ? splitNormsText(rawNorms) : [],
				...(typeof item.autoCheck === "boolean" ? { autoCheck: item.autoCheck } : {}),
			};
		})
		.filter((item): item is NonNullable<typeof item> => item !== null);

	const rawGroups = Array.isArray(doc.groups) ? doc.groups : [];
	const groups = rawGroups
		.map((entry) => {
			if (typeof entry !== "object" || entry === null) return null;
			const item = entry as Record<string, unknown>;
			const name = pickLocalized(item.name as LocalizedText, locale);
			const memberRefs = Array.isArray(item.memberRefs) ? item.memberRefs.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
			if (!name || memberRefs.length < 2) return null;
			const coordinatorRef = typeof item.coordinatorRef === "string" && memberRefs.includes(item.coordinatorRef) ? item.coordinatorRef : memberRefs[0];
			return {
				name,
				description: pickLocalized(item.description as LocalizedText | undefined, locale),
				memberRefs,
				coordinatorRef,
				...(typeof item.maxAutoRounds === "number" ? { maxAutoRounds: item.maxAutoRounds } : {}),
			};
		})
		.filter((item): item is NonNullable<typeof item> => item !== null);

	return { ok: true, bots, groups };
}
