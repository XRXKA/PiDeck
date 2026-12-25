> **Status: Active plan** · 2026-12-24 · [返回研究索引](./README.md)

# Phase 1 最小自治小组实验实施方案（Bot Groups Pod）

> **最小可运行试验方案，零修改公共契约与存量持久化**
>
> 配套阅读：[架构提案](./module-pods-architecture-proposal.md)、[理论模型与验证计划](./module-pods-experiments.md)、[Bot Groups Pod 资产](./pods/bot-groups/MODULE.md)。本方案通过新增纯函数只读模块、实验 CLI 与模块资产包，让理论模型先接受真实 PiDeck 开发任务的检验。桌面端 v1 群聊行为保持不变。

## 1. 目标、自举愿景与非目标

### 1.1 本阶段目标

在 **不改动公共契约（`src/shared/**`）、不改动存量持久化（`BotGroupStore.ts`）、不改动桌面 UI 与 IPC** 的前提下，落地首个真实模块自治小组实验对象 **Bot Groups Pod**，用最小只读实验框架跑通：

1. **模块资产可继承**：通过 `MODULE.md`、`module-manifest.json`、阶段 Skill 与标准契约/报告模板表达模块责任。
2. **闭环可复现**：基于内容级工作区快照指纹（sha256）、独立会话 `Verifier` 与真实测试报告，产出只读对照判定。
3. **假设可证伪**：围绕真实 PiDeck 小需求/缺陷，按统一指标执行 E01–E05 五组对照实验，决定哪些机制值得进入 Phase 2 产品化。

### 1.2 长期自举愿景

> **让 PiDeck 使用自身的模块自治体系开发和完善 PiDeck。**

每次真实的 PiDeck 开发任务同时作为一次理论验证：真实问题 → 模块小组交付 → 只读对照记录 → 提炼回归用例与模块经验 → 反哺下一次开发与架构演进。

### 1.3 明确暂缓（本阶段非目标）

- 完整的专家圆桌系统（L3 盲评/互评 UI 与自动物化）。
- 复杂的模块地图与可视化看板。
- 自动模块拆分与合并。
- 多项目组织蓝图导入导出。
- 大规模多 Agent 并发调度与多计划持久化改造。

## 2. Bot Groups Pod 模块资产设计

### 2.1 资产清单

全部模块资产集中在 [`docs/module-pods-evolution/pods/bot-groups/`](./pods/bot-groups/MODULE.md)：

| 文件 | 作用 |
|---|---|
| `MODULE.md` | 模块宪章：职责边界、核心不变量、历史坑点与验证命令（E03 实验变量） |
| `module-manifest.json` | 机读配置：四类路径领地、Skill 映射与标准验证命令清单 |
| `skills/bot-groups-domain.md` | 领域专长 Skill：编排器、交接路由、止损水位线与持久化边界 |
| `skills/phase-design-contract.md` | 阶段 Skill（设计）：最小改动方案与可证伪验收契约撰写规范 |
| `skills/phase-develop.md` | 阶段 Skill（开发）：领地约束、纯函数优先、针对性自测 |
| `skills/phase-verify-independent.md` | 阶段 Skill（验收）：干净上下文对抗审查、证据采集与结论枚举 |
| `templates/contract.template.json` | 冻结验收契约模板（需求目标、非目标、必验项、隐藏反例占位） |
| `templates/verification-report.template.json` | 独立验收报告模板（对齐 `modulePodDelivery.ts` 输入结构） |
| `templates/experiment-run.template.md` | 单次对照实验记录卡模板（变量、指标、原始分子分母与结论） |

### 2.2 角色分工与隔离审计

```text
Bot Groups Pod（Phase 1 实验形态）
├── Builder（主理 Bot）
│   └── 需求分析 → 方案设计 → 代码实现 → 针对性自测
├── Verifier（独立验收 Bot，独立会话）
│   └── 独立理解需求 → 对照冻结契约 → 对抗式代码审查 → 独立运行测试与产出报告
└── 宿主只读框架（modulePodRunner.ts + scripts/modulePodExperiment.mjs）
    └── 内容级快照采集 + Scope Guard 领地巡检 + 隔离风险标注 + 与 v1 判定只读对照
```

**隔离风险披露（关键）**：

- PiDeck 中新建 `sessionId` 不自动等同于上下文完全隔离。若用户开启了 `settings.agentMemoryEnabled`（见 [agent-memory.md](../agent-memory.md)），`pideck-agent-memory` 的 `session_search` / `memory_search` 工具允许跨会话检索本机历史。
- 因此本阶段框架通过 `agentMemoryEnabled` 参数显式记录隔离等级：
  - `false` → `clean-session`（仍需确认未主动投喂 Builder 过程草稿）；
  - `true` → `shared-memory-risk`（提示词追加隔离降级声明，实验记录必须显式标注该限制，不得宣称强隔离）。

### 2.3 四类路径领地与巡检盲区

路径分类优先级严格固定为 **`protected` > `readonly` > `shared` > `owned` > `unowned`**（防止宽泛通配符覆盖受保护路径）：

| 类别 | 对应路径（与 `module-manifest.json` 同源） | 规则 |
|---|---|---|
| **Protected** | `src/shared/types/botGroups.ts`、`src/shared/ipcBotGroupsChannels.ts`、`src/shared/ipc.ts`、`src/preload/index.ts` | 公共契约区；Phase 1 禁止修改，命中即 `violation` |
| **ReadOnly** | `src/shared/types/agentProfile.ts`、`src/main/persistence/durableJsonStore.ts`、`src/main/git/**`、`src/renderer/src/atoms/session-atoms.ts`、`src/renderer/src/atoms/session-state-atoms.ts` | 仅只读理解依赖，命中即 `violation` |
| **Shared** | `src/main/index.ts`、`src/renderer/src/App.tsx`、`src/renderer/src/i18n/rendererCopy.*.ts` | 跨模块汇聚点；命中记 `warning` 并须人工复核 |
| **Owned** | `src/main/botGroups/**`、`src/main/ipc/botGroupsIpc.ts`、`src/renderer/src/atoms/bot-group-atoms.ts`、`src/renderer/src/components/botGroups/**`、`src/renderer/src/utils/botGroups.ts`、`src/renderer/src/utils/botGroupOrchestrator.ts`、`src/renderer/src/utils/pibotTeamCodec.ts`、`src/renderer/src/utils/projectMemoryBlock.ts`、`src/renderer/src/utils/modulePodDelivery.ts`、`src/renderer/src/utils/modulePodRunner.ts`、`tests/botGroups.test.mjs`、`tests/botGroupOrchestration.test.mjs`、`tests/botGroupStore.test.mjs`、`tests/modulePodDelivery.test.mjs`、`tests/modulePodRunner.test.mjs` | 模块责任区；已授权工作区内修改记为 `clean` |
| **Unowned** | 以上均未匹配的其他路径 | 无法判定归属；命中记 `violation` |

**巡检盲区披露**：Scope Guard 基于 Git 状态与差异做**事后检测**，不能事前阻止写入；不覆盖被 `.gitignore` 忽略的文件、仓库外目录写入、以及“临时修改后又还原”的中间状态。若基线工作区已有其他未提交改动，传入 `--baseline` 可剥离未变化基线文件；对在基线脏文件上叠加修改的路径标记为 `overlappedBaseline` 并发出 `warning`。

## 3. 最小可运行实验框架与数据结构

### 3.1 为何选择“纯函数 + 只读 CLI”

Phase 1 不改 `src/shared/types/botGroups.ts`、`BotGroupStore.ts` 或 IPC，将最小运行逻辑收口到两处新增文件：

- [`src/renderer/src/utils/modulePodRunner.ts`](../../src/renderer/src/utils/modulePodRunner.ts)：纯 TypeScript、零 Node/Electron 依赖，复用既有 `getReadyPlanSteps` 与 `evaluatePodDelivery`，可被未来渲染层直接复用。
- [`scripts/modulePodExperiment.mjs`](../../scripts/modulePodExperiment.mjs)：Node ESM 只读实验 CLI，通过 `tests/helpers/loadTsCommonJs.mjs` 直接加载生产 TS 模块（单一真相源，零逻辑复制）。

### 3.2 核心数据结构

- **`PodPhase`**：`"analyze" | "review" | "design" | "develop" | "verify" | "deliver"`。
- **`TaskComplexity`**：`"trivial" | "standard" | "high-risk"`。
- **`PhaseSelectionMode`**：`"fixed-6" | "adaptive"`（支撑 E05：`trivial` → `design/develop/verify`；`standard` → `analyze/design/develop/verify/deliver`；`high-risk` → 完整 6 阶段）。
- **`ModuleManifest`**：`moduleId`、`name`、`capsulePath`、`ownedPaths`、`sharedPaths`、`protectedContractPaths`、`readOnlyPaths`、`skills`、`verificationCommands`。
- **`ExperimentConfig`**：`experimentId`（`E01`–`E05`）、`arm`（`control` | `treatment`）、`role`（`solo` | `builder` | `verifier`）、`phase`、`complexity`、`includeModuleMemory`、`includeStageSkills`、`agentMemoryEnabled`。
- **`WorkspaceSnapshot`**：`head`、`snapshotId`（综合 `HEAD` + 暂存/未暂存差异 + 未跟踪文件路径与内容 sha256）、`changes`（支持 `modified | added | deleted | renamed | untracked` 与重命名双端）、`dirtyCount`。
- **`ScopeGuardReport`**：`verdict`（`"clean" | "warning" | "violation"`）、`classified`、`violations`、`warnings`、`overlappedBaseline`、`ignoredBaselineCount`。
- **`ReadOnlyComparisonResult`**：`mode: "read-only"`、`v1DeliveryReady`、`strictDeliveryDecision`、`scopeGuard`、`isolationLevel`、`discrepancies`。

### 3.3 四步实操运行流程

1. **采集基线快照**（区分既有并行改动与本次改动）：
   ```powershell
   node scripts/modulePodExperiment.mjs snapshot --out .tmp-pod/baseline.json
   ```
2. **冻结契约并生成阶段提示词**（按 E01–E05 实验组自动控制变量）：
   ```powershell
   node scripts/modulePodExperiment.mjs render-prompt --experiment E03 --arm treatment --role builder --phase develop --task "<任务描述或文件路径>" --snapshot "<baselineSnapshotId>" --raw
   ```
3. **在 PiDeck 独立会话中执行**：
   - 将生成的 Prompt 交给 Builder 会话完成设计/开发/自测；
   - 将 `Verifier` Prompt（独立新建会话、不附带 Builder 过程草稿）与**候选快照 + 冻结契约**交给 Verifier 独立审查并执行验证命令，落盘真实退出码与输出引用。
4. **采集候选快照并执行只读对照**：
   ```powershell
   node scripts/modulePodExperiment.mjs snapshot --baseline .tmp-pod/baseline.json --out .tmp-pod/candidate.json
   node scripts/modulePodExperiment.mjs evaluate --input .tmp-pod/bundle.json
   ```

## 4. 候选真实开发任务（PiDeck 自举样本池）

正式实验**必须在仓库文档之外**另行准备未向参与实验的 Agent 公开的新反例；下表仅列公开边界条件，严禁直接当作隐藏测试题：

| 编号 | 候选任务（均落在 `Owned` 领地） | 复杂度 | 推荐用于实验 | 公开边界条件（非隐藏反例） |
|---|---|---|---|---|
| **T1** | `sanitizeBranchInput` / `buildStepWorktreeBranch` 边界修复（空串、连续斜杠、特殊字符、超长截断） | `trivial` | E01、E05 | 含 trailing `.`、`@{` 或全中文分支名时的回退稳定性 |
| **T2** | `evaluateAutoHandoff` / `parseCoordinatorPlan` 异常输入与路由组合边界（重名、代码块内 `@`、循环依赖） | `standard` | E01、E02、E03、E04 | 围栏 `~~~` 与行内反引号嵌套 `@成员名`、未知 `dependsOn` 混杂自依赖 |
| **T3** | `BotGroupMemoryPreview` 受控区块幂等更新与多模块目标路径兼容（纯函数 `projectMemoryBlock.ts` 增强，不动 UI 或暂配测试） | `high-risk` | E01、E02、E03、E05 | 原文件无换行结尾、含 CRLF、重复执行两次内容须逐字节一致 |

## 5. 五组对照实验设计与执行优先级（E01–E05）

**不并行铺开五组实验**，按以下顺序逐项推进，优先验证 **E01（独立验收）** 与 **E03（模块记忆）** 两大理论支柱：

1. **第一顺位 · E01（独立验收）**：验证双角色协作的核心价值（当前优先以 T2 推进）。
2. **第二顺位 · E03（模块记忆）**：验证模块长期责任制的价值。
3. **第三顺位 · E04（阶段 Skill）**：验证能力增强机制。
4. **第四顺位 · E02（异构模型）**：验证模型多样性的收益。
5. **第五顺位 · E05（动态阶段）**：优化已经验证有效的流程。

控制原则：**同任务基线、隔离工作区/会话、交替执行顺序（防学习/缓存偏差）、单组只改变一个核心变量**；**样本量声明**：每组 1–2 个样本仅适合验证实验流程与发现具体反例，尚不足以支撑普遍性理论结论。

| 顺位 | 实验 | 对照组（control） | 实验组（treatment） | 核心变量 | 否定 / 收缩条件 |
|---:|---|---|---|---|---|
| 1 | **E01** | 单 Bot 全流程（`solo`） | `Builder + Verifier` 独立会话 | 是否引入独立验收角色与干净上下文 | 实验组未比对照组多发现任何有效缺陷且总耗时显著上升 → 仅在高风险任务启用强制 Verifier |
| 2 | **E03** | 无 `MODULE.md`（`includeModuleMemory: false`） | 挂载 `MODULE.md`（`includeModuleMemory: true`） | 是否注入模块宪章与历史坑点 | 未减少同类错误或重复调查，或过期条目误导实现 → 优先治理记忆筛选与淘汰机制 |
| 3 | **E04** | 通用 Agent（`includeStageSkills: false`） | 动态挂载阶段 Skill（`includeStageSkills: true`） | 是否注入本阶段定制 Skill | 交付质量、返工率与契约遵守度无显著提升 → 精简或合并低价值 Skill |
| 4 | **E02** | 同模型独立会话 | 异构模型独立会话 | Verifier 是否切换不同模型家族 | 异构模型没有捕获同模型漏掉的反例且成本增加 → 保持同模型独立会话 |
| 5 | **E05** | 固定六阶段（`fixed-6`） | 按复杂度动态裁剪（`adaptive`） | 阶段编排策略 | 裁剪后导致 `trivial`/`standard` 漏检率上升 → 将缺失检查重新补回默认阶段 |

### 统一记录指标（严格拆分两把评价尺子）

**严禁将要求独立验收的严格交付判定器作为 E01 两组质量高低的比较依据**（否则实验组天然占优）。每轮必须分别报告以下两类指标：

| 类别 | 指标 | 定义 / 统计口径 |
|---|---|---|
| **外部质量评价**（两组公平同评） | 隐藏测试通过率与真实功能表现 | 同一份未公开新反例集、真实功能行为与回归测试结果（原始分子/分母） |
| **外部质量评价**（两组公平同评） | 缺陷发现率与误放行率 | 交付前发现的真实缺陷数 / 总缺陷数；不合格却自评通过或放行的比例 |
| **流程合规评价**（治理指标，不替代质量分） | 独立验收与证据完整性 | 是否具备独立会话 Verifier、契约/快照/attempt 匹配及 `Scope Guard` 领地合规 |
| **成本与过程指标** | Token 消耗 | 输入/输出 Token 分列（不可观测时如实标明缺口，不得估算伪造） |
| **成本与过程指标** | 执行时间 | 端到端墙钟时间与模型执行时间（含等待人工确认） |
| **成本与过程指标** | 人工介入与返工次数 | 人工澄清/驳回/纠偏次数，以及因 Fail/Blocked/越界导致的重做轮数 |

## 6. 验收标准、回退机制与 Phase 2 评审清单

### 6.1 Phase 1 完成与中止判据

- **框架就绪判据**：
  1. `Bot Groups Pod` 资产包完整落盘且路径与源码真实结构一致；
  2. `modulePodRunner.ts`、`scripts/modulePodExperiment.mjs`、`tests/modulePodRunner.test.mjs` 通过 `typecheck`、针对性单测、`check:file-size` 与真实 CLI 冒烟；
  3. 零修改 `src/shared/**`、`BotGroupStore.ts`、IPC 与存量 v1 业务文件。
- **立即中止/暂停扩大的条件**：
  - 任何已知不合格样本被只读框架误判为 `eligible` 且 `scopeGuard.verdict === "clean"`；
  - 对照实验发现桌面端存量 Bot Groups v1 行为出现任何回归；
  - `settings.agentMemoryEnabled` 等跨会话源造成明显上下文泄漏而无法有效标注或隔离。

### 6.2 零痕回退机制

Phase 1 未触碰任何存量生产代码或 `<userData>/bot-groups.json` 数据文件。如需完整撤回实验框架，只需删除以下新增文件并还原 `docs/module-pods-evolution/README.md` 的索引条目即可，桌面应用即刻恢复基线状态：

- `docs/module-pods-evolution/2026-12-24-phase1-minimal-pod-plan.md`
- `docs/module-pods-evolution/pods/bot-groups/`
- `src/renderer/src/utils/modulePodRunner.ts`
- `scripts/modulePodExperiment.mjs`
- `tests/modulePodRunner.test.mjs`

### 6.3 公共契约与持久化变更评审清单（Phase 2 准入前冻结）

在 Phase 1 实验给出正向证据并准备产品化之前，**禁止直接动工**以下变更；进入 Phase 2 前须单独提交方案并完成评审：

1. **`src/shared/types/botGroups.ts`**：是否新增可选字段 `kind`（`general | council | module-pod`）、`stageSkills`、`moduleId`、`phase`、`isolatedContext` 与 `scopeGuardStatus`，并确认向后兼容存量快照。
2. **`src/main/botGroups/BotGroupStore.ts`**：当前按 `groupId` 单键存储 `plans[groupId]`（小组与需求耦合）；支持多需求并发时必须先设计 `plansById` / 索引键迁移、版本字段升级、损坏恢复与**可回退降级**方案。
3. **IPC 三处同步**：若引入模块定义、领地检查或报告落盘通道，须同步修改 `src/shared/ipc.ts`、`src/main/ipc/*Ipc.ts`、`src/preload/index.ts` 并通过 `npm run check:ipc-wiring`。
4. **模块配置落点**：决定 `module-manifest.json` 与 `MODULE.md` 随仓库 Git 共享，还是双层（仓内共享 + `<userData>` 本机绑定覆盖）。
5. **Verifier 强隔离能力**：评估在 `agentMemoryEnabled=true` 或跨后端（DSH / ACP / SSH）下如何提供可核验的工具与历史隔离，或诚实降级为“需人工复核”。
