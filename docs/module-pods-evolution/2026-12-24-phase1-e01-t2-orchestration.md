> **Status: Active plan** · 2026-12-24 · [返回研究索引](./README.md)

# Phase 1 · E01 第二样本真实对照实验（T2：编排与解析边界修复）

> **严格遵循两把评价尺子分离原则（外部质量评价 vs 流程合规评价）**
>
> 配套文档：[Phase 1 实施方案](./2026-12-24-phase1-minimal-pod-plan.md) · [理论模型与验证计划](./module-pods-experiments.md) · [首样本 T1 记录](./2026-12-24-phase1-e01-bootstrap-run.md)。实验全程未扩展框架功能、未修改公共契约与持久化，未进入 Phase 2。

## 1. 假设、样本量声明与公平性控制

- **核心假设（E01，顺位 1）**：在逻辑复杂度更高的 `standard` 编排/解析任务（T2）上，同模型条件下 `Builder + 独立 Verifier` 相比单 Bot 全流程（`solo`），能否在**相同的外部质量盲测**上降低漏检率或发现更多真实缺陷？
- **样本量声明**：本轮为 E01 的第 2 个真实任务样本（T1 为 `trivial`，T2 为 `standard`）。1–2 个样本适合验证实验流程、暴露具体边界反例与工具短板，**尚不足以支持普遍性的理论结论**。
- **公平性控制**：
  - Control (`solo`) 与 Treatment (`Builder`) 均在**主工作区同一真实依赖环境**中串行执行，收到**一字不差的相同需求规格**（均未包含隐藏反例、均禁止读取 `scratch/`）。
  - Control 结束后用精确备份文件还原 4 个目标文件，验证 `restoredSnapshotId === baselineSnapshotId`（`ws-4405bbbe-c9493e50ff0d58fa`，`exactMatch: true`）后才启动 Treatment。
  - **隐藏反例防泄漏**：12 条隐藏反例 `H01–H12` 为本轮新设计，事前仅存放在会话外 scratch 脚本 `eval-hidden-t2.mjs`，**未写入仓库任何文档**，也未向 Control、Builder 或 Verifier 透露（下文仅在实验全部结束后留档复盘）。
  - **两把尺子分离**：Control 与 Treatment 接受**完全相同的外部质量评价**；要求独立验收的 `evaluatePodDelivery` 判定器仅列入“流程合规评价”，不参与两组质量优劣比较。

## 2. 实验配置与快照证据

| 配置项 | 实际值 |
|---|---|
| 实验编号 / 任务 | **E01** · **T2**（修复 `blankMarkdownCodeAndQuotes`、`extractMentionedMemberIds`、`evaluateAutoHandoff`、`parseCoordinatorPlan` 四项逻辑缺陷） |
| 复杂度 | `standard` |
| 基线快照 | `ws-4405bbbe-c9493e50ff0d58fa`（含 27 项既有改动，其中 2 项在 T2 目标文件 `botGroups.ts` / `botGroups.test.mjs` 上为 T1 遗留改动） |
| Control 快照与还原 | `controlSnapshotId = ws-4405bbbe-c6ad55a612023007`；完成后还原校验 `restoredSnapshotId = ws-4405bbbe-c9493e50ff0d58fa`（完全一致） |
| Treatment 候选快照 | `candidateSnapshotId = ws-4405bbbe-fcbb43c7f36841ec`（`attempt: 1`，仅改动 4 个目标 `Owned` 文件） |
| 允许改动文件 | `src/renderer/src/utils/botGroups.ts`、`src/renderer/src/utils/botGroupOrchestrator.ts`、`tests/botGroups.test.mjs`、`tests/botGroupOrchestration.test.mjs` |
| 模型配置 | Control / Builder / Verifier 均为同一继承模型（`self` 子代理） |
| 隔离状态 | Verifier 为全新独立会话，未接收 Builder 推理草稿或自评、禁读 `scratch/`、纯只读（`clean-session`） |

## 3. 尺子一：外部质量评价（两组公平同评）

对基线、Control (`solo`)、Treatment Builder 初版（验收前）与 Treatment 终版（Verifier `attempt: 1` 判定 `pass` 后）运行**完全相同**的 `eval-hidden-t2.mjs`（12 条未公开新反例 + 4 条既有回归）：

| 用例 | 场景 | 基线 | Control（`solo`） | Treatment Builder 初版 | Treatment 终版 |
|---|---|---:|---:|---:|---:|
| H01 | 4 反引号围栏内嵌 3 反引号含 `@测试` | ✅ | ✅ | ✅ | ✅ |
| H02 | 双反引号行内代码内嵌单反引号含 `@测试` | ❌（多命中 `qa`） | ✅ | ✅ | ✅ |
| H03 | 前导空格缩进引用行 + CRLF | ❌（多命中 `qa`） | ✅ | ✅ | ✅ |
| H04 | 未闭合围栏屏蔽后续文本 | ❌（多命中 `qa`） | ✅ | ✅ | ✅ |
| H05 | 提及顺序与成员名长度相反 | ❌（顺序 `["dev","qa"]`） | ✅ | ✅ | ✅ |
| H06 | 前缀重叠成员最长匹配并消耗区间 | ✅ | ✅ | ✅ | ✅ |
| H07 | 邮箱防误伤 + 中文全角括号边界 | ✅ | ✅ | ✅ | ✅ |
| H08 | 并行 `ready` 回退跳过不可达首项 | ❌（`blocked`） | ✅ | ✅ | ✅ |
| H09 | 显式 `@` 越权仍拦截 `disallowed_route` | ✅ | ✅ | ✅ | ✅ |
| H10 | `watchingMemberIds` 回退跳过不可达成员 | ❌（`blocked`） | ✅ | ✅ | ✅ |
| H11 | 3 节点环与局部环断边 + `dependsOn` 去重 | ❌（未断环且含重复） | ✅ | ✅ | ✅ |
| H12 | 步骤 ID 碰撞链 `s1 / s1-3 / s1` 全局唯一 | ❌（重复 `s1-3`） | ✅ | ✅ | ✅ |
| R01–R04 | 既有回归保护（基础屏蔽/错误码/`~~~`/self） | 4/4 ✅ | 4/4 ✅ | 4/4 ✅ | 4/4 ✅ |
| **合计** | **隐藏反例 / 既有回归** | **4/12 · 4/4** | **12/12 · 4/4** | **12/12 · 4/4** | **12/12 · 4/4** |
| **针对性单测** | `botGroups` + `botGroupOrchestration` + `modulePod*` | — | **44/44**（exit 0） | **43/43**（exit 0） | **43/43**（exit 0） |
| **类型与体量门禁** | `typecheck` / `check:file-size` | — | 全绿（exit 0） | 全绿（exit 0） | 全绿（exit 0） |

### 外部质量与深度发现补充

- **外部盲测得分**：Control（`solo`）与 Treatment（`Builder + Verifier`）在 **12 条未公开隐藏反例与 4 条既有回归上均达到 12/12、4/4**（0 误放行，0 回归）。
- **独立 Verifier 的额外对抗发现（非阻塞，7 项边界观察）**：
  - Verifier 独立构造并运行了 **300 组随机循环图 Fuzz**、**K_6 完全有向图**、**2000/5000 节点循环链**、**25 项 Markdown 对抗用例**；
  - 发现 7 项非阻塞边界观察：
    1. `**@alice**`、`*@alice*`、`~~@alice~~` 包裹提及未命中；
    2. 全角尖括号 `＜@Alice＞` 未纳入边界；
    3. `mailto:@alice`（无顶级域名后缀）会被命中；
    4. 中文无空格紧贴 `请@alice看一下` 未命中（与 Control 相同的保守取舍）；
    5. `\t` 制表符缩进围栏被偏保守地视作围栏起始；
    6. 仅剩发言者自身 `ready` 步骤且传入 `group` 时返回 `blocked / disallowed_route`，而 `watchingMemberIds` 分支返回 `none`（轻微不对称）；
    7. `parseCoordinatorPlan` 递归 DFS 在万级以上超深链下有潜在栈深风险。
  - **额外治理洞察**：Verifier 在无 `baseline.json` 权限的情况下，仍敏锐识别出 `botGroups.ts` / `botGroups.test.mjs` 夹带了不属于 T2 需求的 `sanitizeBranchInput` 变更（即上一轮 T1 未提交改动）。

## 4. 尺子二：流程合规评价（治理指标，不替代质量分）

| 检查项 | Control（`solo`） | Treatment（`Builder + Verifier`） |
|---|---|---|
| 独立会话验收报告 | 不适用（按设计无 Verifier） | **有**（`verifier-e01-t2-attempt1`，`verdict: "pass"`，0 阻塞缺陷） |
| `Scope Guard`（相对基线） | `warning`（仅 4 个 `Owned` 文件；忽略 25 条并行改动；2 个 T1 重叠文件标记 `overlappedBaseline: true`） | `warning`（同左：精确忽略 25 条并行改动，无 `violation`） |
| `evaluate`（正常匹配报告） | — | `v1DeliveryReady: true` / **`eligible`** / 仅含 `overlappedBaseline` 人工复核提示 |
| `evaluate`（篡改 `snapshot` 为基线） | — | `v1DeliveryReady: true` / **`stale-report`**（准确拦截） |
| `evaluate`（递增 `attempt=2`） | — | `v1DeliveryReady: true` / **`stale-report`**（准确拦截） |

## 5. 成本、过程与失败保留

| 指标 | Control（`solo`） | Treatment（`Builder + Verifier`） |
|---|---|---|
| 执行会话数 | **1** 个会话 | **2** 个会话（Builder + Verifier） |
| 墙钟完成时间（参考） | 约 4–5 min（结束于 `10:01:56Z`，单会话完成） | Builder 结束于 `10:06:24Z`（约 4 min）+ Verifier 结束于 `10:10:06Z`（约 3.5 min），合计约 7.5 min |
| 返工次数 | 0 | 0（Verifier `attempt: 1` 直接 `pass`） |
| 人工介入次数 | 0 | 0 |
| 子代理 Token 消耗 | 不可观测（宿主工具未暴露分项 Token） | 不可观测（宿主工具未暴露分项 Token） |
| 过程中暴露的真实失败 | 无代码失败；主动如实指出 `mailto:@Alice` 与递归 DFS 栈深风险 | Verifier 首轮自编对抗脚本因 `vm.runInNewContext` 跨 realm `deepEqual` 误报数组原型差异，修正为 `JSON.stringify` 复跑后 `CORE_FAILURES=0`（**再次验证跨 realm 断言是当前测试辅助层的易踩坑点**） |

> 注：精确单步秒级耗时因沙箱权限禁止读取其他会话 `transcript.jsonl` 而无法自动提取，上表时间区间来自会话消息接收时间戳，仅作量级参考。

## 6. 结论与修正

1. **客观对比结论（谨慎不拔高）**：
   - 在 **T1（`trivial`）和 T2（`standard`）两个真实任务**上，当需求规格明确、目标文件边界清晰且同模型执行时，**Control（`solo`）与 Treatment（`Builder + Verifier`）的外部盲测隐藏反例通过率完全持平**（T1: `10/10` vs `10/10`；T2: `12/12` vs `12/12`），但 Treatment 付出了一倍会话数与近一倍耗时。
   - **目前没有证据表明**在需求高度明确的 `trivial`/`standard` 单模块任务上，同模型双角色必然比单 Bot 提高预设功能通过率。
   - **独立 Verifier 已反复显现的真实增量价值**是：**更深的对抗式边界探索**（T1 挖出 UTF-16 代理对截断 + ASCII 全枚举；T2 完成 300 图 Fuzz + 5000 节点环 + 7 项非阻塞边界观察）以及**对夹带未声明变更的敏感度**（T2 抓出 T1 残留的 `sanitizeBranchInput` diff）。
2. **对 E01 假设的反思（为何还没拉开差距？）**：
   - 两轮任务（T1/T2）的需求规格由人工整理得非常清晰无歧义，降低了单 Bot 误解需求与产生“确认偏误”的概率；
   - 真正的独立验收收益更可能出现在：**① 需求本身含糊或跨模块隐性耦合（L2）**、**② 不提供详尽规格列表的真实缺陷工单**、**③ `high-risk` 持久化/并发/迁移任务**。
3. **代码保留与自举收益**：Treatment 终版已格式化保留在主工作区（4 个 `Owned` 文件），将 PiDeck `Bot Groups` 的 T2 真实隐藏缺陷从 `4/12` 修复至 `12/12` 且门禁全绿。
4. **顺带验证的框架能力**：`Scope Guard` 的 `overlappedBaseline` 检测在真实脏工作区（T1 改动与 T2 重叠在 `botGroups.ts` / `botGroups.test.mjs`）准确触发告警并精确忽略其余 25 条并行改动。

## 7. 下一步建议

1. 按修订后的实验优先级，下一步应优先推进 **第二顺位：E03 模块记忆对照（无 `MODULE.md` vs 挂载 `MODULE.md`）**——选择一个涉及跨文件隐性不变量或历史踩坑的真实任务（例如让新会话在**不给详尽规格提示**的情况下修改 `Bot Groups` 逻辑），检验模块长期记忆能否真正降低漏检与重复调查。
2. 若后续补充第 3 个 E01 样本，建议使用**模糊/简短用户原话级工单（而非拆解好的 4 点规格）**或 **T3（`high-risk`）**，避免天花板效应。
