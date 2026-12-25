> **Status: Active plan** · 2026-12-24 · [返回 PiDeck 文档索引](../README.md)

# Module Pods 理论研究与演进

这里集中记录模块自治小组与专家圆桌的理论、PiDeck 实验和决策变化。研究沿三条线展开。组织模型研究谁对结果负责，执行模型研究任务怎样推进，信任模型研究什么证据足以支持交付。

## 从哪里开始

| 需要了解的内容 | 阅读入口 |
|---|---|
| 当前理论、业界对标、候选架构与演进路线 | [架构提案](./module-pods-architecture-proposal.md) |
| 已验证的行为、复现命令、待验证假设与评价指标 | [理论模型与验证计划](./module-pods-experiments.md) |
| Phase 1 最小自治小组实施方案（E01–E05 与只读框架） | [Phase 1 实施方案](./2026-12-24-phase1-minimal-pod-plan.md) |
| 首个实验模块资产包（Bot Groups Pod） | [MODULE.md](./pods/bot-groups/MODULE.md) · [manifest](./pods/bot-groups/module-manifest.json) |

## 研究时间线

| 日期 | 研究问题 | 结论与证据 | 下一步 |
|---|---|---|---|
| 2026-12-24 | Phase 0 · 计划就绪能否证明验收通过？ | [离线实验](./module-pods-experiments.md)表明跳过、人工放行和迟到的旧报告都需要单独判断。20 项实验与 13 项回归复跑通过 | Phase 1 用真实独立会话核对证据来源，先只读比较 |
| 2026-12-24 | Phase 1 · Bot Groups Pod 最小实验方案与只读框架 | 建立 [Phase 1 方案](./2026-12-24-phase1-minimal-pod-plan.md)、[Bot Groups Pod 资产](./pods/bot-groups/MODULE.md)、纯函数 `modulePodRunner.ts` 与 CLI `scripts/modulePodExperiment.mjs`（零改公共契约与持久化） | 选取 T1–T3 真实任务执行 E01–E05 对照实验并回填记录 |
| 2026-12-24 | Phase 1 · E01 首轮真实自举实验（T1：`sanitizeBranchInput`） | [实测记录](./2026-12-24-phase1-e01-bootstrap-run.md)：Control 与 Treatment 隐藏反例均 10/10（合法 3/3），Verifier 额外检出 UTF-16 代理对截断缺陷；Scope Guard 精确剥离 25 条并行脏改动，旧快照/旧 `attempt` 准确报 `stale-report`；暴露 `-uall` 目录折叠与 `branch` 缺 `node_modules` 等 4 个框架短板 | 修复 `-uall` 快照盲区后推进 T2/T3 的 E03/E04 对照实验 |
| 2026-12-24 | Phase 1 · E01 第二样本对照实验（T2：编排与解析边界，双尺分离） | [实测记录](./2026-12-24-phase1-e01-t2-orchestration.md)：12 条未公开新反例基线 4/12 → Control 与 Treatment 均 12/12（回归 4/4），但 Treatment 多耗时约 1 倍；Verifier 额外跑出 300 图 Fuzz 并发现 7 项非阻塞边界观察与夹带的 T1 diff；`overlappedBaseline` 实测触发准确 | 按新优先级推进第二顺位 **E03（模块记忆对照）**，后续避免天花板效应 |

## 后续怎样记录

每轮独立研究在本目录新建 `YYYY-MM-DD-主题.md`，例如 `YYYY-MM-DD-verifier-independence.md`。同一轮的补测追加到原记录，并在上表登记日期、结论和链接。纯理论讨论可先写假设与反例，未实测的部分明确标为待验证。

新证据改变原有结论时，保留原记录并链接到修订依据。涉及组织、执行或信任模型的变化同步到架构提案，实验方法与后续优先级的变化同步到验证计划。

### 单轮记录模板

```markdown
> **Status: Active plan** · YYYY-MM-DD · [返回研究索引](./README.md)

# 研究问题

## 假设与反例
说明涉及的模型、适用范围，以及什么结果会推翻假设。

## 方法与证据
记录基线、对照条件、复现步骤和实际结果。区分源码观察、离线样本和真实 Agent 执行。

## 结论与修正
说明哪些结论成立、哪些仍不确定，链接到受影响的提案章节或先前记录。

## 下一步
写明下一项验证和据此作出决定的条件。
```
