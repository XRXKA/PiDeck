# Skill: 阶段 · 设计与验收契约（phase-design-contract）

## 目标
在动手改代码之前，产出最小改动方案与**可证伪、可绑定版本**的验收契约。

## 必须产出
1. **改动清单与领地确认**：逐个列出预计修改的文件路径，确认全部落在 `ownedPaths` 内；若必须触碰 `sharedPaths` / `protectedContractPaths` / `readOnlyPaths`，立即停下说明原因并升级评审。
2. **核心假设与反例**：至少列出 3 条边界/异常输入（空值、重复执行、非法字符、重名、旧状态/迟到回调、跨平台路径等）。
3. **最小改动原则**：优先在既有纯函数上做局部修复或提取小辅助函数，不顺手重构无关文件，不新增未要求的配置开关或公共契约字段。
4. **冻结验收契约（JSON）**：按 `templates/contract.template.json` 填写 `planId`、`revision`、`goal`、`nonGoals`、`requiredChecks` 与 `verificationCommands`，明确每项检查的客观通过判据。

## 禁止项
- 禁止用“代码看起来没问题”或“手动感觉正常”作为验收标准。
- 禁止在设计阶段省略失败/回退行为说明。
