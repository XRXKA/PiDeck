# Skill: Bot Groups 领域规则（bot-groups-domain）

## 适用场景
处理 PiDeck `Bot Groups` 编排器、交接路由、计划卡、记忆预览与只读自治实验相关任务时加载。

## 核心规则
1. **代码与引用屏蔽**：任何从回复文本提取 `@成员名` 的逻辑必须复用 `blankMarkdownCodeAndQuotes`，不得对原始 Markdown 直接正则匹配。
2. **止损与幂等**：修改交接/推进逻辑时必须保留 `stoppedThroughSequence` 止损水位线、`handedOffKeys` 幂等防重和 `canDelegateTask`（`depth === 0`、单轮上限 3）守卫。
3. **路由白名单**：新增自动或确认交接路径必须经 `canHandoffBetween` 校验，默认拓扑保持 `coordinator-hub`。
4. **独立克隆仓库**：涉及 Worktree 创建的逻辑必须先检查 `usesStandaloneClonePolicy`，避免破坏 `ext-docs` / `ason-cli` 的独立本地克隆约定。
5. **调度 ≠ 验收**：不得将 v1 的 `skip`、无报告 `approve` 或临时 `passed` 写入严格验收报告，也不得绕过逐步骤 `attempt` 与快照版本核对。
6. **存储安全与上限**：若涉及 `BotGroupStore.ts`（Phase 1 禁止改动），必须沿用原型键过滤、长度裁剪与集合上限保护。

## 常见误区
- 不要用 `npm run typecheck | tail` 之类管道吞掉退出码。
- 不要在 `useBotGroupAutoHandoff` 中直接订阅全局 `sessionMessagesCacheAtom` / `sessionRuntimeByIdAtom`。
- 不要为了通过测试而修改 `src/shared/**` 或削弱既有断言。
