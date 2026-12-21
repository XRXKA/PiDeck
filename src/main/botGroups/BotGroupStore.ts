/**
 * 多智能体群聊与执行计划的主进程持久化存储：<userData>/bot-groups.json。
 * 复用 durableJsonStore（tmp + fsync + backup + retry rename）与串行写队列，
 * 并在所有读盘/入参边界执行严格归一化与容量上限保护。
 */
import {
	BOT_GROUP_COUNT_LIMIT,
	BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS,
	BOT_GROUP_MAX_AUTO_ROUNDS,
	BOT_GROUP_MAX_HANDOFF_KEYS,
	BOT_GROUP_MAX_STEPS,
	BOT_GROUP_MIN_AUTO_ROUNDS,
	BOT_GROUP_MIN_MEMBERS,
	type BotGroup,
	type BotGroupHandoffMode,
	type BotGroupPlan,
	type BotGroupPlanStatus,
	type BotGroupPlanStep,
	type BotGroupStepStatus,
	type BotGroupsMigrateInput,
	type BotGroupsSnapshot,
} from "../../shared/types/botGroups";
import { readRepairableJsonFile, writeDurableJsonFile } from "../persistence/durableJsonStore";

const STORE_VERSION = 1;
const MAX_ID_CHARS = 200;
const MAX_TITLE_CHARS = 300;
const MAX_TEXT_CHARS = 1_000;

type PersistedBotGroupState = {
	version: number;
	migratedFromLocal: boolean;
	groups: BotGroup[];
	plans: Record<string, BotGroupPlan>;
};

const VALID_STEP_STATUSES = new Set<BotGroupStepStatus>(["pending", "running", "passed", "failed", "skipped"]);
const VALID_PLAN_STATUSES = new Set<BotGroupPlanStatus>(["draft", "running", "paused", "stopped", "completed"]);
const VALID_HANDOFF_MODES = new Set<BotGroupHandoffMode>(["coordinator-hub", "all-members", "allowlist"]);
const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampText(value: unknown, max: number): string {
	return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function clampRounds(value: unknown): number {
	const num = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS;
	return Math.min(BOT_GROUP_MAX_AUTO_ROUNDS, Math.max(BOT_GROUP_MIN_AUTO_ROUNDS, num));
}

function finiteNonNegative(value: unknown, fallback = 0): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function normalizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	const seen = new Set<string>();
	for (const entry of value) {
		const cleaned = clampText(entry, maxLen);
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		out.push(cleaned);
		if (out.length >= maxItems) break;
	}
	return out;
}

export function normalizeBotGroupRecord(raw: unknown, now = Date.now()): BotGroup | null {
	if (!isRecord(raw)) return null;
	const id = clampText(raw.id, MAX_ID_CHARS);
	const name = clampText(raw.name, MAX_TITLE_CHARS);
	if (!id || !name) return null;
	const memberAgentIds = normalizeStringArray(raw.memberAgentIds, 64, MAX_ID_CHARS);
	if (memberAgentIds.length < BOT_GROUP_MIN_MEMBERS) return null;
	const rawCoord = clampText(raw.coordinatorAgentId, MAX_ID_CHARS);
	const coordinatorAgentId = memberAgentIds.includes(rawCoord) ? rawCoord : memberAgentIds[0];
	const memberSet = new Set(memberAgentIds);
	const watchingMemberIds = normalizeStringArray(raw.watchingMemberIds, 64, MAX_ID_CHARS).filter((mid) => memberSet.has(mid));
	const handoffMode = typeof raw.handoffMode === "string" && VALID_HANDOFF_MODES.has(raw.handoffMode as BotGroupHandoffMode) ? (raw.handoffMode as BotGroupHandoffMode) : undefined;
	let handoffAllow: Record<string, string[]> | undefined;
	if (isRecord(raw.handoffAllow)) {
		const cleaned: Record<string, string[]> = {};
		for (const [senderId, targets] of Object.entries(raw.handoffAllow)) {
			if (PROTOTYPE_KEYS.has(senderId) || !memberSet.has(senderId)) continue;
			const validTargets = normalizeStringArray(targets, 64, MAX_ID_CHARS).filter((tid) => tid !== senderId && memberSet.has(tid));
			if (validTargets.length > 0) cleaned[senderId] = validTargets;
		}
		if (Object.keys(cleaned).length > 0) handoffAllow = cleaned;
	}
	return {
		id,
		name,
		description: clampText(raw.description, MAX_TEXT_CHARS),
		memberAgentIds,
		coordinatorAgentId,
		...(watchingMemberIds.length > 0 ? { watchingMemberIds } : {}),
		...(handoffMode ? { handoffMode } : {}),
		...(handoffAllow ? { handoffAllow } : {}),
		maxAutoRounds: clampRounds(raw.maxAutoRounds),
		createdAt: finiteNonNegative(raw.createdAt, now),
		updatedAt: finiteNonNegative(raw.updatedAt, now),
	};
}

function normalizePlanStep(raw: unknown): BotGroupPlanStep | null {
	if (!isRecord(raw)) return null;
	const id = clampText(raw.id, MAX_ID_CHARS);
	const title = clampText(raw.title, MAX_TITLE_CHARS);
	const ownerAgentId = clampText(raw.ownerAgentId, MAX_ID_CHARS);
	if (!id || !title || !ownerAgentId) return null;
	const status: BotGroupStepStatus = typeof raw.status === "string" && VALID_STEP_STATUSES.has(raw.status as BotGroupStepStatus) ? (raw.status as BotGroupStepStatus) : "pending";
	const deliverables = normalizeStringArray(raw.deliverables, 20, MAX_TITLE_CHARS);
	const sessionId = clampText(raw.sessionId, MAX_ID_CHARS);
	const projectId = clampText(raw.projectId, MAX_ID_CHARS);
	const worktreeBranch = clampText(raw.worktreeBranch, MAX_ID_CHARS);
	const note = clampText(raw.note, MAX_TEXT_CHARS);
	return {
		id,
		title,
		ownerAgentId,
		dependsOn: normalizeStringArray(raw.dependsOn, BOT_GROUP_MAX_STEPS, MAX_ID_CHARS),
		...(raw.parallel === true ? { parallel: true } : {}),
		...(deliverables.length > 0 ? { deliverables } : {}),
		...(sessionId ? { sessionId } : {}),
		...(projectId ? { projectId } : {}),
		...(worktreeBranch ? { worktreeBranch } : {}),
		status,
		...(note ? { note } : {}),
	};
}

export function normalizeBotGroupPlanRecord(raw: unknown, now = Date.now()): BotGroupPlan | null {
	if (!isRecord(raw)) return null;
	const id = clampText(raw.id, MAX_ID_CHARS);
	const groupId = clampText(raw.groupId, MAX_ID_CHARS);
	if (!id || !groupId) return null;
	const rawSteps = Array.isArray(raw.steps) ? raw.steps : [];
	const steps: BotGroupPlanStep[] = [];
	const seen = new Set<string>();
	for (const entry of rawSteps) {
		const step = normalizePlanStep(entry);
		if (!step || seen.has(step.id)) continue;
		seen.add(step.id);
		steps.push(step);
		if (steps.length >= BOT_GROUP_MAX_STEPS) break;
	}
	const status: BotGroupPlanStatus = typeof raw.status === "string" && VALID_PLAN_STATUSES.has(raw.status as BotGroupPlanStatus) ? (raw.status as BotGroupPlanStatus) : "draft";
	return {
		id,
		groupId,
		title: clampText(raw.title, MAX_TITLE_CHARS) || "执行计划",
		status,
		steps,
		autoRoundCount: finiteNonNegative(raw.autoRoundCount, 0),
		maxAutoRounds: clampRounds(raw.maxAutoRounds),
		...(raw.autoHandoff === true ? { autoHandoff: true } : {}),
		...(raw.archived === true ? { archived: true } : {}),
		sequence: Math.max(1, finiteNonNegative(raw.sequence, 1)),
		stoppedThroughSequence: finiteNonNegative(raw.stoppedThroughSequence, 0),
		handedOffKeys: normalizeStringArray(raw.handedOffKeys, BOT_GROUP_MAX_HANDOFF_KEYS, MAX_TITLE_CHARS),
		updatedAt: finiteNonNegative(raw.updatedAt, now),
	};
}

function normalizeState(raw: unknown, now = Date.now()): PersistedBotGroupState {
	const empty: PersistedBotGroupState = { version: STORE_VERSION, migratedFromLocal: false, groups: [], plans: {} };
	if (!isRecord(raw)) return empty;
	const groups: BotGroup[] = [];
	const seenGroups = new Set<string>();
	if (Array.isArray(raw.groups)) {
		for (const item of raw.groups) {
			const group = normalizeBotGroupRecord(item, now);
			if (!group || seenGroups.has(group.id)) continue;
			seenGroups.add(group.id);
			groups.push(group);
			if (groups.length >= BOT_GROUP_COUNT_LIMIT) break;
		}
	}
	const plans: Record<string, BotGroupPlan> = {};
	if (isRecord(raw.plans)) {
		for (const [key, value] of Object.entries(raw.plans)) {
			if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
			const plan = normalizeBotGroupPlanRecord(value, now);
			if (!plan) continue;
			plans[plan.groupId] = plan;
		}
	}
	return { version: STORE_VERSION, migratedFromLocal: raw.migratedFromLocal === true, groups, plans };
}

function cloneSnapshot(state: PersistedBotGroupState): BotGroupsSnapshot {
	return structuredClone({ groups: state.groups, plans: state.plans, migratedFromLocal: state.migratedFromLocal });
}

export class BotGroupStore {
	private state: PersistedBotGroupState = { version: STORE_VERSION, migratedFromLocal: false, groups: [], plans: {} };
	private saveQueue: Promise<void> = Promise.resolve();
	private loadPromise: Promise<BotGroupsSnapshot> | null = null;
	private readonly listeners = new Set<() => void>();

	constructor(private readonly filePath: string) {}

	onChanged(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async load(): Promise<BotGroupsSnapshot> {
		if (!this.loadPromise) {
			this.loadPromise = (async () => {
				const raw = await readRepairableJsonFile(this.filePath);
				this.state = normalizeState(raw);
				return cloneSnapshot(this.state);
			})();
		}
		return this.loadPromise;
	}

	async ensureLoaded(): Promise<BotGroupsSnapshot> {
		return this.load();
	}

	getSnapshot(): BotGroupsSnapshot {
		return cloneSnapshot(this.state);
	}

	async saveGroup(input: unknown): Promise<BotGroupsSnapshot> {
		const group = normalizeBotGroupRecord(input);
		if (!group) throw new Error("invalid-bot-group");
		await this.mutate(() => {
			const idx = this.state.groups.findIndex((g) => g.id === group.id);
			if (idx >= 0) {
				this.state.groups[idx] = group;
			} else if (this.state.groups.length >= BOT_GROUP_COUNT_LIMIT) {
				throw new Error("bot-groups-full");
			} else {
				this.state.groups.unshift(group);
			}
		});
		return cloneSnapshot(this.state);
	}

	async deleteGroup(groupId: string): Promise<BotGroupsSnapshot> {
		const id = clampText(groupId, MAX_ID_CHARS);
		if (!id) throw new Error("invalid-bot-group-id");
		await this.mutate(() => {
			this.state.groups = this.state.groups.filter((g) => g.id !== id);
			delete this.state.plans[id];
		});
		return cloneSnapshot(this.state);
	}

	async savePlan(input: unknown): Promise<BotGroupsSnapshot> {
		const plan = normalizeBotGroupPlanRecord(input);
		if (!plan) throw new Error("invalid-bot-group-plan");
		await this.mutate(() => {
			this.state.plans[plan.groupId] = plan;
		});
		return cloneSnapshot(this.state);
	}

	async deletePlan(groupId: string): Promise<BotGroupsSnapshot> {
		const id = clampText(groupId, MAX_ID_CHARS);
		if (!id) throw new Error("invalid-bot-group-id");
		await this.mutate(() => {
			delete this.state.plans[id];
		});
		return cloneSnapshot(this.state);
	}

	/** 从旧版 localStorage 一次性幂等迁移：已迁移过则直接返回当前快照不覆盖。 */
	async migrate(input: BotGroupsMigrateInput): Promise<BotGroupsSnapshot> {
		await this.ensureLoaded();
		if (this.state.migratedFromLocal) return cloneSnapshot(this.state);
		const incoming = normalizeState({ version: STORE_VERSION, migratedFromLocal: true, groups: input.groups, plans: input.plans });
		await this.mutate(() => {
			if (this.state.groups.length === 0 && incoming.groups.length > 0) {
				this.state.groups = incoming.groups;
			}
			for (const [groupId, plan] of Object.entries(incoming.plans)) {
				if (!this.state.plans[groupId]) this.state.plans[groupId] = plan;
			}
			this.state.migratedFromLocal = true;
		});
		return cloneSnapshot(this.state);
	}

	private async mutate(apply: () => void): Promise<void> {
		await this.ensureLoaded();
		const run = this.saveQueue.then(async () => {
			const previous = structuredClone(this.state);
			apply();
			try {
				await writeDurableJsonFile(this.filePath, JSON.stringify(this.state, null, 2), { backupPath: `${this.filePath}.bak`, backupFailurePolicy: "continue" });
			} catch (error) {
				this.state = previous;
				throw error;
			}
			for (const listener of this.listeners) listener();
		});
		this.saveQueue = run.catch(() => undefined);
		await run;
	}
}
