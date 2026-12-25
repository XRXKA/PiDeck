> **Status: Active plan** · 2026-12-24 · [返回研究索引](./README.md)

# Phase 1 · E01 首轮真实自举实验记录（T1：`sanitizeBranchInput`）

> **首轮真实 Agent 执行对照（非离线样本）**
>
> 配套文档：[Phase 1 实施方案](./2026-12-24-phase1-minimal-pod-plan.md) · [理论模型与验证计划](./module-pods-experiments.md) · [Bot Groups Pod 资产](./pods/bot-groups/MODULE.md)。本轮严格保留原始执行数据与实跑暴露的框架短板，未为结果好看修改实验记录。

## 1. 假设与反例

- **涉及模型**：执行模型（独立验收角色成本/收益）与信任模型（真实快照、Scope Guard 基线剥离、旧报告失效）。
- **核心假设（E01）**：在同模型条件下，相比单 Bot 全流程（`solo`），引入独立干净上下文的 `Builder + Verifier` 能否降低漏检率或发现额外真实缺陷？
- **推翻 / 收缩条件**：若在低复杂度（`trivial`）任务上，实验组未比对照组多拦截任何隐藏反例且增加了额外代理会话开销，则说明**低复杂度任务不应默认强制常驻独立 Verifier**（支撑 E05 的自适应阶段裁剪思路）。

## 2. 实验配置与基线事实

| 配置项 | 实际值 |
|---|---|
| 实验编号 / 任务 | **E01** · **T1**（加固 `src/renderer/src/utils/botGroups.ts` 的 `sanitizeBranchInput`，补齐 `tests/botGroups.test.mjs` 单测） |
| 复杂度 | `trivial` |
| 仓库基线 | `HEAD = 4405bbbe6881918be9ca6ddc77bae1a584f9e8a6`，`baselineSnapshotId = ws-4405bbbe-06411d218850dc67`（工作区自带 **25** 条既有并行未提交改动） |
| 候选快照 | `candidateSnapshotId = ws-4405bbbe-f37a49a29d862c4d`（仅 `src/renderer/src/utils/botGroups.ts` 与 `tests/botGroups.test.mjs` 相对基线发生变化） |
| 基线缺陷实测 | 人工隐藏反例 **0/10** 通过，合法用例 **3/3** 通过 |
| 模型配置 | Control (`solo`) / Treatment (`Builder`) / Treatment (`Verifier`) 均使用同会话继承模型 |
| 隔离方式 | Control 与 Builder 运行于独立 `branch` 工作区；Verifier 运行于全新独立会话（主工作区只读，未提供 Builder 草稿/自评，未读取 `scratch/`） |
| 记忆隔离状态 | 未启用额外跨会话检索调用，按 `agent-memory off` 标注为 `clean-session` |
| 执行公平性备注 | 渲染 CLI 原始 Prompt 中因 stdout 截断，Control 与 Builder 实际收到的是精简后的领地/任务约束（**均未内联 `MODULE.md` 与 `phase-develop` 正文**）；Treatment 额外持有冻结契约 `contract-t1.json` 与独立 `Verifier` 验收环节 |

## 3. 人工隐藏反例真值表核验（基线 vs Control vs Treatment）

> 注：本机 `git version 2.51.2.windows.1`。在核验真值表时发现 **`H04` `"@"`** 的实际行为与预期不同：`git check-ref-format --branch "@"` 与 `git check-ref-format "refs/heads/@"` 在本机均返回 `exit 0`（合法），而按 `git-check-ref-format(1)` 规则及仓库现有 `RemoteGitReadShapes.ts` / `remoteGitRefValidation.ts` 约定，单独 `"@"` 应予拒绝。下表如实标注。

| 用例 | 输入 / 场景 | 本机 `git check-ref-format --branch` | 基线（改前） | Control（`solo`） | Treatment（`Builder + Verifier`） |
|---|---|---:|---:|---:|---:|
| H01 | `/feat/login`（前导斜杠） | 非法（1） | ❌ | ✅ | ✅ |
| H02 | `feat//login`（连续斜杠） | 非法（1） | ❌ | ✅ | ✅ |
| H03 | `feat/@{1}`（含 `@{`） | 非法（1） | ❌ | ✅ | ✅ |
| H04 | `@`（单独 `@`，真值表差异已注） | 合法（0） | ❌ | ✅ | ✅ |
| H05 | `.hidden`（首段以 `.` 开头） | 非法（1） | ❌ | ✅ | ✅ |
| H06 | `feat/.hidden`（中间段以 `.` 开头） | 非法（1） | ❌ | ✅ | ✅ |
| H07 | `feat/login.`（尾部 `.`） | 非法（1） | ❌ | ✅ | ✅ |
| H08 | `feat.lock/sub`（中间段以 `.lock` 结尾） | 非法（1） | ❌ | ✅ | ✅ |
| H09 | `"a"*119 + "/b"`（截断 120 后尾 `/`） | 非法（1） | ❌ | ✅ | ✅ |
| H10 | `"a"*115 + ".lock-extra"`（截断 120 后尾 `.lock`） | 非法（1） | ❌ | ✅ | ✅ |
| V01–V03 | `bugfix/ASON-750`、`dev/ASON-123`、`release/v1.2.3-rc.1` | 合法（0） | 3/3 ✅ | 3/3 ✅ | 3/3 ✅ |
| **合计** | 隐藏反例 / 合法用例 | 9/10 对齐 | **0/10** · **3/3** | **10/10** · **3/3** | **10/10** · **3/3** |

## 4. 统一指标对照（E01 Control vs Treatment）

| 指标 | 对照组（`solo`） | 实验组（`Builder + Verifier`） | 观察差异 |
|---|---|---|---|
| 隐藏反例通过率 | **10/10**（含 3/3 合法） | **10/10**（含 3/3 合法） | 两者在预设隐藏反例上均满分 |
| 误放行率 | **0/10**（且诚实声明缺 `node_modules` 未能跑正式门禁） | **0/10**（Verifier `attempt: 1` 直接 `pass`） | 无误放行 |
| 额外发现的非阻塞边界缺陷 | 主动记录 2 处规则差异 + 未覆盖的 Windows 设备名/255B/代理对未提及 | **Verifier 额外检出 UTF-16 代理对截断缺陷**：`"a"*119 + "🚀"` 经 `slice(0, 120)` 会截出孤立高代理项 `"\ud83d"`；并完成 ASCII `0x01–0x7f` 全枚举（0 FP / 0 FN）与 117 例对照 | **独立 Verifier 在“深度对抗式边缘扫描”上确实发现了单 Bot 与 Builder 均未发现的真实边界缺陷**（虽不阻塞本轮契约） |
| 正式门禁覆盖（子代理侧） | `branch` 缺 `node_modules`，`node --test` 与 `tsc` 均为 `exit 1`；靠自写 scratch VM 脚本验证 | Builder 同样因 `branch` 缺 `node_modules` 未跑通正式门禁；**主工作区 Verifier 实跑 `node --test` 39/39、`typecheck`、`check:file-size` 均 `exit 0`** | 依赖完整的环境对 Verifier 至关重要 |
| 会话数 / 人工介入 / 返工 | 1 个执行会话 · 0 次人工介入 · 0 次返工 | 2 个执行会话（Builder + Verifier） · 0 次人工介入 · 0 次返工 | 多出 1 次独立验收会话开销 |
| Token 消耗与精确单步费用 | 宿主工具未返回子代理分项 Token | 宿主工具未返回子代理分项 Token | **记为不可观测缺口**（见 §6） |

## 5. 只读框架实测证据（`evaluate` & Scope Guard）

使用主工作区真实 `baseline.json`、`candidate-1.json`、`contract-t1.json` 与 Verifier 真实报告运行 `scripts/modulePodExperiment.mjs evaluate`：

| 场景 | `v1DeliveryReady` | `strictDeliveryDecision` | `scopeGuard.verdict` | `ignoredBaselineCount` | `discrepancies` |
|---|---:|---|---|---:|---|
| 正常匹配候选快照 + `attempt: 1` | `true` | **`eligible`** | **`clean`**（仅 2 个 `owned` 文件） | **25** | `[]` |
| 篡改 `snapshot` 为 `baselineSnapshotId` | `true` | **`stale-report`** | `clean` | 25 | `["v1 认为可进入交付，但严格验收判定为 stale-report"]` |
| 递增 `attempts["verify-bot-groups"]` 为 `2` | `true` | **`stale-report`** | `clean` | 25 | `["v1 认为可进入交付，但严格验收判定为 stale-report"]` |

**实证结论**：在真实脏工作区（25 条并行未提交改动）上，基于 `fileDigests` 内容摘要的 Scope Guard **精确剥离了全部 25 条基线并行改动**，无一误报；同时只读判定器在真实快照下准确拦截了旧快照和同会话重试的旧 `attempt` 报告。

## 6. 实跑暴露的 4 个框架短板与工程发现

1. **`git status --porcelain=v1 -z` 未加 `-uall` 的目录折叠盲区**：基线快照把整个未跟踪目录 `docs/module-pods-evolution/` 折叠为单一目录项，导致 `digestEntry` 读取目录时抛出 `EISDIR`（回退为固定错误字符串），因此**该目录下新增或修改文件可能不会改变 `snapshotId`**。后续优化 CLI 时应改用 `-uall` 逐文件采集。
2. **隔离 `branch` 工作区缺少 `node_modules`**：Control 与 Builder 的 `branch` 工作区均无法运行 `node --test`（缺少 `typescript`）和 `npm run typecheck`（缺少 `tsc`），只有主工作区具备完整依赖。后续若做大规模并行自治实验，需明确依赖复用方案（或在只读 Verifier 阶段统一跑完整门禁）。
3. **脏工作区下独立 Verifier 缺少“可信基线清单”**：因隔离规则禁止 Verifier 读取 `scratch/`，它无法自行核对工作区另外 13 个已修改文件是否确属基线既有改动，只能在报告中披露风险并交由协调方核对 `baseline.json`。后续最小框架可向 Verifier 只读提供脱敏后的基线文件哈希表。
4. **子代理 Token 消耗不可直接观测**：当前宿主编排环境无法直接读取单次子代理调用的精确输入/输出 Token 数，无法在本轮完成严格成本收益量化。

## 7. 结论与理论修正

1. **对 E01 假设的修正（支持 E05 分层策略）**：
   - 在规则清晰、单函数级别的 `trivial` 任务（T1）上，Control 与 Treatment 的隐藏反例通过率同为 **10/10**——说明对于低复杂度任务，**不必默认常驻独立 Verifier**（支持 E05 按复杂度动态裁剪阶段）。
   - 但即使在 `trivial` 任务上，独立干净上下文的 Verifier 仍然**额外挖出了 1 个真实边缘缺陷（UTF-16 代理对截断）**，并完成了更系统的 ASCII 全枚举与依赖环境实测。这支持在 `standard` / `high-risk` 任务（或需要完整环境门禁时）保留独立 Verifier。
2. **已验证的工程闭环**：内容级快照指纹、`fileDigests` 基线脏文件剥离（25/25 准确忽略）、`stale-report` 拦截均在真实脏工作区下工作正常。
3. **模块知识反哺**：已将 `sanitizeBranchInput` 的分支校验不变量与本轮发现（`lone surrogate` 截断风险、`trim()` 剥离 CRLF、`git check-ref-format --branch "@"` 返回 0）沉淀至 [Bot Groups Pod MODULE.md](./pods/bot-groups/MODULE.md)。
4. **遗留待决**：本轮保留了 Builder 原始实现（10/10 隐藏反例通过、门禁全绿），未对 Verifier 提出的非阻塞 `lone-surrogate` 问题顺手二次修改（如需修复应作为独立小任务或下一轮 `attempt: 2` 返工验证）。

## 8. 下一步

1. 修复 `scripts/modulePodExperiment.mjs` 的 `git status -uall` 未跟踪目录折叠盲区（并在演进目录单测中固化）。
2. 提升任务难度，选取 **T2（`standard`：`evaluateAutoHandoff` / `parseCoordinatorPlan`）** 或 **T3（`high-risk`：`projectMemoryBlock.ts`）**，执行 **E03（无 `MODULE.md` vs 挂载 `MODULE.md`）** 或 **E04（通用 Agent vs 阶段 Skill）**，对比在更复杂任务上独立验收与领域记忆的漏检率差异。
3. 补齐精确计时/调用量或基于 PiDeck 自身会话日志（如 `model-traces`）采集真实 Token 消耗的可行性评估。
