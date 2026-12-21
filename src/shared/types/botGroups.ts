/**
 * 多智能体群聊协作（Bot Groups）的跨进程纯契约。
 * 主进程 BotGroupStore（<userData>/bot-groups.json）与渲染层 UI / 状态机共用。
 */

export const BOT_GROUP_DEFAULT_MAX_AUTO_ROUNDS = 20;
export const BOT_GROUP_MIN_AUTO_ROUNDS = 1;
export const BOT_GROUP_MAX_AUTO_ROUNDS = 30;
export const BOT_GROUP_MIN_MEMBERS = 2;
export const BOT_GROUP_COUNT_LIMIT = 200;
export const BOT_GROUP_MAX_STEPS = 64;
export const BOT_GROUP_MAX_HANDOFF_KEYS = 512;

export type BotGroup = {
	id: string;
	name: string;
	description: string;
	/** 参与协作的智能体 id（至少 2 个）。 */
	memberAgentIds: string[];
	/** 统筹智能体 id（必须属于 memberAgentIds）。 */
	coordinatorAgentId: string;
	/** Bot 之间自动交接的轮次上限（1–30）。 */
	maxAutoRounds: number;
	createdAt: number;
	updatedAt: number;
};

export type BotGroupStepStatus = "pending" | "running" | "passed" | "failed" | "skipped";

export type BotGroupStepResolution = "retry" | "narrow" | "skip" | "reassign" | "approve";

export type BotGroupPlanStep = {
	id: string;
	title: string;
	ownerAgentId: string;
	dependsOn: string[];
	parallel?: boolean;
	deliverables?: string[];
	/** 派发该步骤后绑定的真实会话 id（支持点击回跳）。 */
	sessionId?: string;
	/** 绑定的会话所属项目 id（跨项目回跳）。 */
	projectId?: string;
	/** 建议或已创建的隔离 worktree 分支名。 */
	worktreeBranch?: string;
	status: BotGroupStepStatus;
	note?: string;
};

export type BotGroupPlanStatus = "draft" | "running" | "paused" | "stopped" | "completed";

export type BotGroupPlan = {
	id: string;
	groupId: string;
	title: string;
	status: BotGroupPlanStatus;
	steps: BotGroupPlanStep[];
	autoRoundCount: number;
	maxAutoRounds: number;
	/** 是否在步骤完成且检测到 @成员名 时自动派发（关闭时弹出确认条，默认关闭）。 */
	autoHandoff?: boolean;
	/** 单调递增请求序号 */
	sequence: number;
	/** 止损水位线：≤ 该序号的所有交接/回调全部作废 */
	stoppedThroughSequence: number;
	/** 幂等集合：已完成的交接 key（`${sequence}:${speakerId}:${targetId}`） */
	handedOffKeys: string[];
	updatedAt: number;
};

export type BotGroupsSnapshot = {
	groups: BotGroup[];
	plans: Record<string, BotGroupPlan>;
	migratedFromLocal: boolean;
};

export type BotGroupsMigrateInput = {
	groups: BotGroup[];
	plans: Record<string, BotGroupPlan>;
};
