> **Status: Active plan** · YYYY-MM-DD · [返回研究索引](../README.md)

# 实验记录：E0X · 任务编号（control vs treatment）

## 1. 实验配置

- **实验编号**：E01 / E02 / E03 / E04 / E05
- **任务与复杂度**：T?（`trivial` / `standard` / `high-risk`）
- **基线快照**：`<baseline-snapshot-id>`
- **模型配置**：Builder = `<model>`；Verifier = `<model>`
- **隔离状态**：`agentMemoryEnabled` = `false` / `true`（`clean-session` / `shared-memory-risk`）
- **执行顺序**：control → treatment（或交替）

## 2. 统一指标对照

| 指标 | 对照组（control） | 实验组（treatment） | 差异说明 |
|---|---|---|---|
| 外部验收结果（含隐藏反例） | 通过 / 不通过（m/n） | 通过 / 不通过（m/n） | |
| 误放行率 | | | |
| 缺陷发现率 | 发现/总数 | 发现/总数 | |
| Token 消耗（in / out） | | | |
| 执行时间（端到端 / 模型） | | | |
| 人工介入次数 | | | |
| 返工次数 | | | |

## 3. 只读对照输出摘要

- **候选快照**：`<candidate-snapshot-id>`
- **`v1DeliveryReady`**：`true` / `false`
- **`strictDeliveryDecision`**：`eligible` / `...`
- **`scopeGuard.verdict`**：`clean` / `warning` / `violation`
- **差异（`discrepancies`）**：

## 4. 结论与修正

- 哪些观察支持假设，哪些构成反例？
- 是否触发否定/收缩条件？
- 是否需要更新 `MODULE.md`、Skill 或 Phase 2 评审清单？
