# Bot Groups Pod — 模块记忆胶囊（MODULE.md）

> **模块标识**：`bot-groups` · **最后源码核对**：2026-12-24 · **适用范围**：PiDeck 桌面端多智能体群聊编排与只读实验框架

## 1. 职责边界

- **负责**：群聊团队配置、执行计划 DAG 与依赖推进、`@成员名` 安全交接解析、止损与幂等守卫、计划步骤与会话/工作区绑定、团队导入导出编解码（`pibotTeamCodec`）、项目受控记忆区块更新预览，以及 Phase 1 的只读实验判定框架。
- **不负责**：通用智能体预设存储（`agentProfile.ts`）、底层 `durableJsonStore` 实现、Git 执行层（`src/main/git/**`）、跨会话运行时订阅源（`session-atoms.ts` / `session-state-atoms.ts`）、公共 IPC 契约（`src/shared/ipc.ts`）。

## 2. 路径领地（摘要，权威源见 `module-manifest.json`）

- **Owned**：`src/main/botGroups/**`、`src/main/ipc/botGroupsIpc.ts`、`src/renderer/src/atoms/bot-group-atoms.ts`、`src/renderer/src/components/botGroups/**`、`src/renderer/src/utils/{botGroups,botGroupOrchestrator,pibotTeamCodec,projectMemoryBlock,modulePodDelivery,modulePodRunner}.ts`、对应 `tests/` 用例。
- **Shared**：`src/main/index.ts`、`src/renderer/src/App.tsx`、`src/renderer/src/i18n/rendererCopy.*.ts`（改中文须重跑 `node scripts/genZhTwCopy.mjs`）。
- **Protected**：`src/shared/types/botGroups.ts`、`src/shared/ipcBotGroupsChannels.ts`、`src/shared/ipc.ts`、`src/preload/index.ts`（Phase 1 禁止修改）。
- **ReadOnly**：`src/shared/types/agentProfile.ts`、`src/main/persistence/durableJsonStore.ts`、`src/main/git/**`、`src/renderer/src/atoms/session-atoms.ts`、`src/renderer/src/atoms/session-state-atoms.ts`。

## 3. 核心不变量（禁止破坏）

1. **`@成员名` 提取防误唤醒（2026-12-24 E01-T2 更新）**：`blankMarkdownCodeAndQuotes` 按行状态机屏蔽变长反引号/波浪线围栏（含未闭合围栏）、多反引号行内代码及缩进/嵌套引用块并保持等长占位；`extractMentionedMemberIds` 按回复中实际出现顺序去重返回，同位置最长前缀优先并消耗区间（含发言者自身），避免邮箱/URL/非独立提及误命中。
2. **交接路由回退与止损/幂等**：显式 `@成员` 仍按首位严格执行 `canHandoffBetween`（禁止即 `blocked / disallowed_route`）；无显式提及回退 `ready` 或 `watchingMemberIds` 时跳过被禁止候选寻找首个允许目标。计划级 `stoppedThroughSequence` 与 `handedOffKeys` 语义不变。
3. **计划解析 DAG 化与 ID 唯一（2026-12-24 E01-T2 更新）**：`parseCoordinatorPlan` 对 `dependsOn` 去重，预收集显式 ID 防自动补号撞名，并通过三色 DFS 断开循环依赖后向边保证输出为无环 DAG（`error` 联合类型不变）。
3. **非递归委派上限**：仅顶层 `depth === 0` 允许委派，单轮最多 `MAX_DELEGATIONS_PER_TURN`（默认 `3`）个子任务。
4. **交接拓扑白名单**：`canHandoffBetween` 默认 `coordinator-hub`（仅统筹与成员互通），`all-members` 与 `allowlist` 必须显式配置。
5. **独立克隆仓库保护**：命中 `usesStandaloneClonePolicy`（`ext-docs` / `ason-cli`）的仓库禁止直接调用 `git.worktreeCreate`。
6. **调度状态与验收事实解耦**：v1 的 `skip`、无报告人工 `approve` 以及 `useBotGroupAutoHandoff` 中临时推进的 `passed` 仅代表调度语义，**不得**被严格验收判定器直接视作独立验收通过；同会话步骤内重试必须靠逐步骤 `attempt` 失效旧报告。
7. **流式性能隔离**：`useBotGroupAutoHandoff` 不得直接订阅全局 `sessionMessagesCacheAtom` / `sessionRuntimeByIdAtom`，仅通过 `selectAtom` 派生运行态布尔签名。
8. **分支名校验（2026-12-24 E01 实测更新）**：`sanitizeBranchInput(raw, fallback)` 必须保持原签名，并在截断前后双次校验 `trimmed` 与 `slice(0, 120)`，拒绝空白/控制字符/`~^:?*[\`、`..`、`@{`、单独 `@`、前导 `-`、前导/尾随/连续 `/`、任意段前导或尾随 `.`、任意段尾随 `.lock` 以及常见伪引用（`HEAD` / `FETCH_HEAD` / `ORIG_HEAD` / `MERGE_HEAD` / `CHERRY_PICK_HEAD` / `REVERT_HEAD` / `BISECT_HEAD`）。

## 4. 已知踩坑点与环境限制

- **`BotGroupStore` 单键限制**：当前持久化以 `groupId` 为键存储 `plans[groupId]`（每组仅保存一份活跃计划）；在 Phase 2 完成迁移评审前，不得假设单个小组可并发保存多份独立计划。
- **Windows 沙箱 `rename` 偶发 `-4094`**：`tests/botGroupStore.test.mjs` 在 Windows 沙箱临时目录重命名时曾复现 `UNKNOWN (errno -4094)`，而在沙箱外 1/1 通过；遇到该报错先核查是否沙箱环境限制，勿盲改 `durableJsonStore` 实现。
- **Verifier 跨会话记忆泄漏风险**：开启 `settings.agentMemoryEnabled` 时，`pideck-agent-memory` 允许检索跨会话历史；此时新建 `sessionId` 不能宣称强上下文隔离，必须在实验记录中标为 `shared-memory-risk`。
- **存储归一化边界**：`BotGroupStore.ts` 对原型键（`__proto__` / `constructor` / `prototype`）、长度、集合上限（如 `BOT_GROUP_COUNT_LIMIT`、`BOT_GROUP_MAX_STEPS`、`BOT_GROUP_MAX_HANDOFF_KEYS`）均做显式防线，新增字段时必须保持同等防御。
- **E01 实测暴露的已知细节（2026-12-24）**：
  - `sanitizeBranchInput` 当前 `slice(0, 120)` 在第 119 索引遇非 BMP emoji（如 `🚀`）时会截出孤立高代理项 `\ud83d`，且 `raw.trim()` 会先剥离首尾 `\r\n`；本机 `git check-ref-format --branch "@"` 返回 `exit 0`，但本模块按仓库 `remoteGitRefValidation.ts` / `RemoteGitReadShapes.ts` 约定主动拒绝单独 `"@"`。
  - `scripts/modulePodExperiment.mjs` 的 `git status --porcelain=v1 -z` 未传 `-uall`，会把未跟踪目录折叠为单条目录项并回退 `EISDIR` 摘要，未修复前不得依赖它跟踪未跟踪目录内的二次改动。
  - **E01-T2 非阻塞边界观察（2026-12-24）**：`**@a**` / `*@a*` / `~~@a~~`、`＜@a＞`、无 TLD 的 `mailto:@a`、无分隔中文 `请@a看一下` 当前不作为独立提及规则覆盖；`parseCoordinatorPlan` 的递归 DFS 在万级以上超深链下有理论栈深风险；`loadTsCommonJs` 在 VM realm 下返回数组，测试断言跨 realm 数组时优先用 `Array.from` 或 `JSON.stringify`。

## 5. 针对性验证命令

```powershell
node --test tests/botGroups.test.mjs tests/botGroupOrchestration.test.mjs tests/botGroupStore.test.mjs tests/modulePodDelivery.test.mjs tests/modulePodRunner.test.mjs
npm run typecheck
npm run check:file-size
```
