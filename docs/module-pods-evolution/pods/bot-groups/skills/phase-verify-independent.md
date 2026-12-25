# Skill: 阶段 · 独立对抗式验收（phase-verify-independent）

## 目标
在**独立干净上下文**下，仅凭原始需求、冻结契约、候选快照与实际执行结果给出可信判定。

## 隔离红线
- **不依赖 Builder 的过程草稿、自我评价或“已自测通过”陈述**。
- **不修改业务代码**（默认只读审查 + 执行验证命令 + 补充只读反例测试命令验证）。
- 若环境开启了 `settings.agentMemoryEnabled`，须在报告中显式标注 `isolationLevel: "shared-memory-risk"`，并尽量避免调用跨会话历史检索（`session_search` / `memory_search`）。

## 验收步骤
1. **独立重述需求**：用 2–3 句话复述原始目标与绝对不能破坏的不变量。
2. **逐项对照冻结契约**：检查每个 `requiredChecks` 项是否有真实代码逻辑与边界保护支撑。
3. **对抗式代码审查**：重点查找——空串/边界值、重复执行非幂等、迟到旧回调/重试覆盖、越界路径修改、吞异常假绿、弱化测试断言。
4. **独立执行命令**：亲自运行 `verificationCommands`（至少包含针对性单测、`npm run typecheck`、`npm run check:file-size`），核实退出码与输出。
5. **输出结构化报告**：按 `templates/verification-report.template.json` 输出唯一明确结论：
   - `pass`：全部必验项均在当前 `snapshot` 与 `attempt` 下取得通过证据且无未解决风险；
   - `fail`：发现与契约矛盾的缺陷或测试失败；
   - `blocked`：环境、依赖或权限缺失导致无法执行必需检查；
   - `inconclusive`：已执行但证据仍不足以明确判定。

## 禁止项
- 禁止把“跳过”或“环境不可用”写成 `pass`。
- 禁止省略 `evidenceRef`（必须指向实际命令输出、测试结果或具体代码行）。
