> Status: Batch A completed & verified (2026-12-25) · B/C 按证据选做未启动

# PiDeck 常驻会话切换性能修改方案

**建议先交付一处生产代码修改和对应的行为测试。** 在 `SessionRuntimeInjector` 内稳定每个会话的文件打开回调，让焦点变化不再使其他会话的历史 Markdown 重新渲染。同一窗口的对照实验中，6 个常驻标签的切换中位数从 132.0 ms 降到 49.4 ms，P95 从 154.2 ms 降到 57.8 ms。先用当前源码重建并复现，再决定是否扩大范围。

| 批次 | 交付内容 | 启动条件 | 完成判据 |
|---|---|---|---|
| A · 必做 | 可重复的 Electron 行为测试、切换基准、栏级回调修复 | 当前基线 | 已完成且内容不变的后台段落保持原节点，文件路由正确，2/6 标签对照通过 |
| B · 按证据选做 | 缩小共享服务更新范围、合并 Git 和大纲请求 | A 后仍有可归因的后台更新、重复请求或交互延迟 | 每项单独比较，有可重复收益且状态及时更新 |
| C · 独立评估 | 超过 6 个视图时的恢复与虚拟列表测量 | 7/12 标签未命中路径仍慢，或时间线同步布局占用明显 | 降低恢复耗时，保留阅读锚点、输入状态和内存边界 |

第一批保持现有架构、6 个视图上限、消息缓存策略、DOM 排序、分屏和动画逻辑。沿用 Jotai、现有 IPC 与后端协议，不增加设置、依赖、持久化字段或新的 pi 通道。整个方案不需要改写真实会话文件。

## 1. 已有证据与适用范围

分析时工作区基线为 `main@4405bbbe6`，包含既有未提交修改。原始测试使用 Windows 本机 2026-12-24 的 `out/` 产物，主渲染入口 `index-BmVtd_0k.js`，SHA-256 为 `C0924EFE4AD7531BD395D0D306D717CBAD4D34CC55887C857F2FF28AC3445102`。部分源码更新晚于该产物。下表是诊断记录，正式验收需从同一源码基线分别构建修复前后版本。

### 1.1 两种不同的卡顿

同一临时项目中，每个会话 40 轮，每条回复 24 段合成正文。使用 mock pi、隔离配置、离屏窗口、常驻标签，通过标签元素的 `click()` 依次轮换。下表计时结束于首次在动画帧回调中读到已激活面板的指定正文。它不包含鼠标按下到点击事件的时间，也不能代表显示器实际呈现时刻。

| 原始构建 | 有效次数 | 原面板节点复用 | 中位数 | P95 | 再等一帧的中位数，均从点击起算 |
|---|---:|---:|---:|---:|---:|
| 2 个标签交替 | 14 | 14/14 | 75.0 ms | 96.8 ms | 135.5 ms |
| 6 个标签轮换 | 18 | 18/18 | 181.8 ms | 215.4 ms | 258.2 ms |
| 7 个标签轮换 | 19 | 0/19 | 291.4 ms | 343.9 ms | 427.8 ms |

- **视图命中仍慢。** 6 个标签全部复用了面板。CPU 样本包含 React 同步渲染、Markdown 解析、虚拟列表通知、布局和垃圾回收。同项目另一次 36 次切换中没有观察到历史正文分页读取，不能将这组延迟归因于首次读盘。
- **视图未命中还有额外成本。** [保留策略](../src/renderer/src/components/session/soloPaneKeepAlive.ts)只挂载最近访问的 6 个视图。7 个标签顺序轮换会持续淘汰下一个目标。打开 7 个标签后仅在最近两个之间来回切换，仍可命中。视图卸载不等同于[消息缓存](../src/renderer/src/atoms/session-cache-policy.ts)被淘汰，也不说明 Agent 重启。
- **证据边界。** 上述合成历史不覆盖真实在线多 Agent、超长代码块、ACP 重放、跨项目 SSH 和低内存压力。用户机器上的真实交互还要用第 4 节场景验证。

### 1.2 同窗口对照决定优先级

在同一隔离构建副本中按「原逻辑 → 稳定回调 → 稳定回调并固定顺序 → 逆序」轮换，6 个标签，每种逻辑 24 次有效样本。该组使用相同测试探针，组内比较。上一表来自另一次独立启动，两组绝对值不混算。

| 指标 | 原逻辑 | 只稳定回调 | 再固定面板顺序 |
|---|---:|---:|---:|
| 首次读到目标正文，中位数 / P95 | 132.0 / 154.2 ms | 49.4 / 57.8 ms | 49.5 / 59.4 ms |
| 再等一帧，中位数 / P95 | 188.9 / 225.7 ms | 102.5 / 118.2 ms | 104.5 / 120.2 ms |
| 每次隐藏栏子节点变动记录 | 836 | 4 | 4 |
| 每次面板移动数 | 5 | 5 | 0 |
| 观察窗口内 ≥50 ms 的长任务总数 | 24 | 11 | 8 |

原逻辑的单次明细中，832 条变动与 Markdown 段落增删有关。变动记录数、DOM 节点数和 React 渲染次数是不同指标。固定顺序消除了面板移动，对切换中位数没有额外改善，暂缓实施。稳定回调后仍有长任务，后续需要同时看下一帧和输入响应。

## 2. 第一批修改清单

### 2.1 先锁定会话行为

| 文件 | 动作 |
|---|---|
| [e2e/memory-process-tree-benchmark.spec.ts](../e2e/memory-process-tree-benchmark.spec.ts) | 将合成历史生成及打开辅助函数提取至拟新增的 `e2e/session-history-fixture.ts`，保持原种子、显式文件名、正文体量、开关和内存采样逻辑。共享模块只定义函数，按测试需要创建临时目录 |
| 拟新增 `e2e/session-tab-switch.spec.ts` | 复用 [mock-pi-fixture](../e2e/mock-pi-fixture.ts)。默认执行面板复用、后台段落身份和切换正确性测试。耗时基准单独按环境变量启用 |
| [tests/tabSwitchPerf.test.mjs](../tests/tabSwitchPerf.test.mjs) | 第 29 行旧测试假设 App 直接渲染 ChatSessionPane，当前已由 SoloSessionPane 包装。先覆盖单栏复用和分屏独立实例，再移除这条失效的源码正则。保留文件树浅读、项目级 Git 依赖和历史索引让出事件循环的有效保护 |
| [e2e/file-link-repro.spec.ts](../e2e/file-link-repro.spec.ts) | 增加双项目同名文件、切焦点后由原栏打开、行号定位和真实工作目录变化。沿用临时文件及内容标记，验证实际打开的内容 |
| [SessionRuntimeInjector.tsx](../src/renderer/src/components/session/SessionRuntimeInjector.tsx#L74) | 第一批唯一计划修改的生产文件。只调整 `openPaneFile` 的转发方式 |

**先复现再修复。** 预热 A 至 F，确保 C、D、E、F 的已完成回复中存在相应段落，记录各自的面板、消息和段落节点引用。A 与 B 交替切换，逐次确认目标标签、正文、可编辑输入框和隐藏状态。断言 C 至 F 对应段落仍是原节点，且在相同消息内没有整批移除再插入。断言前须确认样本数非零。对隐藏栏的观察限定在已稳定渲染的历史正文，不把滚动导轨、计时器、合法的虚拟化增删或流式更新算作错误。

在修复前确认新增测试因段落替换而失败。原先的源码正则失败须单独记录，不能充当本次功能复现。分屏测试用两个不同会话，验证两栏可同时显示、各自保持输入与文件归属、切焦点不重置另一栏。

### 2.2 文件回调的具体改法

[useSessionFileLinks](../src/renderer/src/hooks/workspace/useSessionFileLinks.ts#L68) 的 `handleOpenLinkedFile` 依赖全局 `currentSessionId`，还要处理未提供栏级上下文的入口。[共享服务](../src/renderer/src/hooks/app/useAppSessionPaneServices.tsx#L211)把该函数分发给所有栏。每栏的 `openPaneFile` 随之变化，使 [TurnRow](../src/renderer/src/components/session/turn/TurnRow.tsx#L489) 和 [AssistantText](../src/renderer/src/components/session/SurfaceComponents.tsx#L562) 重新渲染。[MarkdownStream](../src/renderer/src/components/session/MarkdownStream.tsx#L398) 随后重新创建链接、图片及段落组件。

沿用 [FilesPanel](../src/renderer/src/components/session/FilesPanel.tsx#L108) 中稳定事件入口的做法。每个 Injector 独立保存打开文件的最新实现，在布局副作用中同步已提交的实现。保留现有 `paneFileContext` 的声明与全部依赖。用以下片段替换原 `openPaneFile` 声明。

```tsx
const openFileRef = React.useRef(services.onOpenFile);
React.useLayoutEffect(() => {
    openFileRef.current = services.onOpenFile;
}, [services.onOpenFile]);

const openPaneFile = React.useCallback(
    (path: string, line?: number) => openFileRef.current(path, line, paneFileContext),
    [paneFileContext],
);
```

- 仅焦点、菜单或全局路由实现变化时，回调引用不变，点击仍执行最新实现。不要在每次渲染时复制整份服务对象到新缓存。
- 本栏会话 ID、项目 ID、项目根、远端根或运行时 cwd 变化时，继续生成新的上下文和回调。分屏右栏获得焦点后，左栏点击仍按左栏身份处理。不要用空依赖固化旧路径。
- 保留 `onOpenFile` 比较、路径解析、外部文件确认、只读边界、SSH 路由和缺少项目身份时的拒绝逻辑。禁止为消除渲染而忽略比较器中的回调或从全局路由删除必要依赖。
- 本批无需新增公共 hook。若后续确有多个同形调用点，再提取明确只供事件使用的转发逻辑。渲染时读取的能力和显示值仍通过响应式状态更新。

## 3. 性能基准与验收

### 3.1 如何测

1. **控制变量。** 固定设备、窗口大小、缩放、渲染模式、电源模式和同一份合成历史，使用 [离屏 E2E](electron-playbook.md#e2e-测试窗口不打扰模式)。每次运行隔离 userData 和 HOME。保存提交号、工作区差异摘要、Electron 版本、平台、renderer 入口哈希和构建日志。使用 [renderer-build-freshness](../e2e/renderer-build-freshness.ts) 覆盖本次改动文件，过期产物拒绝计入验收。
2. **明确冷热。** 分别运行 2、6、7、12 个标签的顺序轮换，以及 12 个已打开标签中只切最近两个的对照。先逐个打开并确认不同会话各自的正文标记，再预热一整圈。每次点击前保存目标面板引用，结束后判断是否同一节点。单独标记正文分页 IPC，区分视图重挂与数据重读。首开单列，禁止混入已预热数据。
3. **主指标。** 在页面内用 `performance.now()` 记录点击前时间，调用目标标签的 `click()`。逐帧检查目标标签选中、目标 `data-solo-pane-id` 未隐藏、该栏时间线包含独有正文标记。首次满足记为 T1，再等一次 `requestAnimationFrame` 记为 T2，均从点击前起算。避免在计时段内截图、轮询 Playwright 或主动读布局。若遇错误会话、空白、超时或页面错误，整轮失败并保留失败样本。
4. **次指标。** 记录每次 T1、T2、面板命中、段落替换、长任务次数与最大时长。长任务按开始时间归属到点击至 T2 后 140 ms 的窗口，下一次切换不得重叠。另跑真实鼠标、快捷键和切换后立即输入的路径，确认输入没有落到上一栏。CPU 采样及 IPC 计数独立运行，避免探针影响正式耗时。
5. **统计。** 每个版本每个场景至少 3 次独立启动，每轮预热后取 60 次有效切换。基线与候选交替运行，每轮报告中位数、P95、最大值、命中率、失败数。P95 取升序第 `ceil(0.95 × n)` 项。报告保留每轮原始数值，禁止只报最佳轮。建议输出到 `.tmp/session-tab-switch/<label>/`，不附用户消息、路径或密钥。

### 3.2 建议门槛和决策规则

下表是本方案建议的同机验收目标。旧实验样本只用于决定优先级。首次实施时用同一批源码构建重新确定基线。

| 场景 | 目标 | 使用方式 |
|---|---|---|
| 2 个标签交替，视图命中 | T1 P95 ≤ 50 ms | A 重点验收 |
| 6 个标签轮换，视图命中 | T1 P95 ≤ 80 ms，T2 P95 ≤ 140 ms | A 重点验收，防止只把工作移到下一帧 |
| 12 个标签中切最近两个 | 预热后面板全命中，按 6 标签目标评估 | 区分已打开数量与实际挂载数 |
| 7、12 个标签依次轮换 | 分别报告未命中率、T1 与 T2，12 标签 T1 P95 目标 ≤ 150 ms | C 的优化目标，尚无 12 标签实测值 |
| 无变化的隐藏历史正文 | 被替换的稳定样本段落数为 0 | 默认行为门禁，不要求整页 DOM 零变化 |
| 功能正确性 | 串会话、输入丢失、错误目录、非预期读写、页面异常均为 0 | 所有批次硬门禁 |

同一参考设备以三轮各自 P95 的中位数判定。A 需通过功能门禁，2/6 标签达到目标且 T2、长任务总时长和 7/12 标签恢复耗时无可重复退化。遇到基线差异或波动，先检查构建、样本、CPU 和后台负载，按同样方法复跑并公开差异。通用 CI 默认跑行为断言，绝对耗时在固定设备上验收。若未达标，保留测量结果并按热点进入 B 或 C，不通过放宽阈值宣告完成。

## 4. 能力对照与回归矩阵

| 需保留的能力 | 实施前后执行同一操作 | 预期结果 |
|---|---|---|
| 单栏、预览和常驻 | A/B 连切、Ctrl+Tab、预览转常驻、关闭后重开 | 焦点与标签顺序正确，复用未淘汰面板，关闭后清理订阅，重开不串状态 |
| 分屏文件归属 | 两项目分别创建相同相对路径、不同标记内容的文件；左栏链接带 `:25`，切到右栏再点击左栏 | 打开左项目的标记内容并定位第 25 行，右栏独立。互换方向再测 |
| 最新回调与真实上下文变化 | 重渲染时替换服务实现但保留上下文，再修改本栏 cwd、项目根、会话 ID | 前者入口引用不变且调用最新实现，后者使用新路径。相同消息文字也须覆盖 |
| 文件边界与远端 | 缺项目 ID、越界路径、拒绝访问、确认只读、带空格路径、SSH 根与同名本地路径 | 沿用原安全判断，拒绝时不读取；远端不误用本机路径。用 mock 验证路由，真机项另记 |
| 阅读位置 | 贴底、上滚历史、翻页、改变窗口宽度、淘汰后切回 | 贴底继续跟随，历史保持原消息锚点，用户开始滚动后不被迟到恢复覆盖 |
| 输入与队列 | 输入草稿、粘贴附件、排队、Ask 待答，快速 A→B→A 后立即输入 | 草稿、附件、队列和响应目标正确，焦点唯一，隐藏栏不可输入 |
| 后台任务 | mock 流式正文、思考、工具、结束、取消、重启后旧事件到达 | 返回后显示最新内容，无重复、漏字和旧 generation 回写，焦点及可见性上报保留 |
| 富文本与配置 | 代码高亮、数学、图表、图片、长文展开，随后切主题或编辑原消息 | 无关切换保持稳定段落，内容或主题真实变化后正常更新，复制和链接可用 |
| 跨后端 | pi 历史、DSH 停止与恢复、ACP 重放，生图/视频已有结果 | 分别记录实测、模拟或未测，保留原加载、错误与恢复状态 |
| 资源回收 | 12 个标签循环后全部关闭，等待自动回收，重复三轮 | 无残留监听、在途写回或持续增长的面板节点；对照同平台基线并报告峰值及回收值 |

## 5. 第二批按实测结果拆分

每项从 A 的已验证版本单独出发，一次改变一个因素。达到目标且无剩余可归因问题时停止扩展。

### B1. 缩小共享服务的更新范围

- 入口为 [useAppSessionPaneServices](../src/renderer/src/hooks/app/useAppSessionPaneServices.tsx) 和 [SessionPaneServices](../src/renderer/src/components/session/SessionPaneServices.tsx)。原诊断中，切焦点时 Provider 对象内有 23 个函数引用变化。先记录触发的消费者与耗时，不把 23 项全部改为 ref。
- 按事件用途核对文件、队列、终端与会话控制函数。只在点击时调用的操作沿用已有 `dynamicActionsRef` 转发，显式传入会话或终端身份。渲染时用于决定菜单、权限和按钮状态的值保留订阅，避免界面更新滞后。
- 复用现有 `createSessionPaneHotStore`、`useSessionPaneHotSlice` 和按会话的 atom family。优先缩小整表订阅，选择稳定值，避免选择器每次构造新数组。保留当前未注入 hotStore 时的测试兼容路径。
- 验收时使 A 的队列、Agent、终端高度分别变化，B 的历史正文保持不变。B 自身运行状态、可用操作或主题变化必须及时生效。不对整个 parked 栏做无条件跳过。

### B2. 复用同一项目的 Git 分支信息

36 次同项目切换各观察到 36 次 `git:branches`、`git:watch-refs` 和 `git:unwatch-refs`。这些是 IPC 次数，主进程可能已共享轮询，不能据此推算 Git 子进程次数。

1. 先在临时 Git 仓库与非 Git 项目对照，核对 [usePaneGitInfo](../src/renderer/src/hooks/usePaneGitInfo.ts)、[useAppActiveProjectSync](../src/renderer/src/hooks/app/useAppActiveProjectSync.ts) 的重复工作和主进程现有监听复用。
2. 若有收益，按项目及仓库身份复用快照、进行中的刷新和监听，保证 worktree 与远端隔离。切换同仓两栏时，在同一轮订阅交接后再判断最后一个消费者是否离开。关闭最后一栏后，处理仍在建立的监听并仅退订一次。
3. refs 变化、checkout 成败及项目切换时保留刷新，迟到结果按仓库身份和请求序号丢弃。监听建立失败保留主动回读。验收要求稳定同仓切换不重复启动监听，无变化时不逐次查询分支，跨仓、外部切分支和回收均正常。

### B3. 大纲刷新去重

[useSessionOutlineDirectory](../src/renderer/src/hooks/useSessionOutlineDirectory.ts) 切回时会重新读取目录，36 次切换观察到 36 次 `sessions:catalog-read-outline`。当前 [SessionOutlineSnapshot](../src/shared/types/outline.ts) 没有内容版本号，消息数量相同也可能发生编辑、删除后补写或分支变化。

先保留已有快照、合并同会话且同一有效期内的重复在途请求，结果相同时复用数组。若没有可靠失效信号，切回仍做异步复核，避免长期展示过期目录。只有验证同数量编辑、删除、重发、分支与运行时切换都能失效后，才允许跳过该次回读。无需为此新增 IPC。

### C. 超过 6 个视图时的恢复

分别计时卸载、消息缓存命中、首次分页、Markdown 挂载、行高测量和锚点恢复。按最慢环节选择下一项。

- 数据命中但挂载慢时，利用 [VirtualRunList](../src/renderer/src/components/session/timeline/VirtualRunList.tsx) 的已有窗口策略，优先挂载目标阅读锚点或尾部可见内容，随后补相邻行。保持查找跳转、多选导出和翻页的既有完整渲染路径。
- 布局慢时检查隐藏栏零尺寸测量、重复同步通知和滚动恢复写入。复用 [parkedPaneState](../src/renderer/src/components/session/parkedPaneState.ts) 的数值快照与时间线锚点；优先使用有效消息锚点，像素恢复仅兜底。切换或手动滚动后取消过时任务。
- 存在重复读盘时核查 [useSessionTimelineController](../src/renderer/src/hooks/useSessionTimelineController.ts) 与消息缓存保护集，保留已停止会话的回收规则、历史不可用和错误重试语义。
- 仅在上述手段不足时单独评估视图数量。以相同轮数、相同操作对比整树内存和关栏回收，任何上调均需独立决策。禁止通过保留全部 DOM 或强制 GC 获取表面收益。

## 6. 实施验证与回退

以下命令供实施时从仓库根目录执行。新增的 E2E 文件与 `PIDECK_SESSION_SWITCH_BENCH` 是本方案约定的待实现入口。每条命令单独检查退出码，失败时先记录原因。

**基线与 A 批次。** 先记录旧断言失败和新增行为测试的复现证据，修复后重跑。

```powershell
npm run typecheck
node --test tests/tabSwitchPerf.test.mjs tests/sessionSwitchPerfContracts.test.mjs tests/soloPaneKeepAlive.test.mjs tests/parkedPaneState.test.mjs tests/sessionPaneSwitchMotion.test.mjs tests/sessionTabs.test.mjs tests/markdownStreamPolicy.test.mjs tests/turnRowExecutionProcess.test.mjs
node --test tests/markdownLink.test.mjs tests/fileLinkContextMenu.test.mjs tests/externalPathAccessPolicy.test.mjs tests/externalPathOpenGate.test.mjs tests/remoteFileOpenPlan.test.mjs
node scripts/benchSessionSwitch.mjs --check
npm run check:test-shape
npm run check:file-size
```

**只重建 renderer。** 在独立测试输出环境中使用匹配的 main 和 preload 产物。下面的 PowerShell 命令复用仓库 electron-vite 配置，写入配置指定的 renderer 输出目录。不要覆盖正在使用的构建。前后版本分别构建、核对入口并保留日志。原有微基准只反映纯函数等局部耗时，不能替代以下 Electron 测试。

```powershell
node --input-type=module -e "import {resolveConfig} from 'electron-vite'; import {build} from 'vite'; process.env.NODE_ENV_ELECTRON_VITE='production'; const {config}=await resolveConfig({},'build','production'); if(!config?.renderer) throw Error('missing renderer config'); await build(config.renderer)"
npx playwright test e2e/session-tab-switch.spec.ts e2e/file-link-repro.spec.ts e2e/space-path-links.spec.ts
npx playwright test e2e/session-bootstrap-tabs.spec.ts e2e/session-scroll-anchor.spec.ts e2e/running-session-scroll.spec.ts
$env:PIDECK_SESSION_SWITCH_BENCH = "1"
npx playwright test e2e/session-tab-switch.spec.ts --workers=1 --repeat-each=3
```

**按后续改动选择附加测试。** 内存基准和延迟基准分开运行，避免进程树采样干扰计时。环境变量在独立测试终端中设置。比较同平台、同口径的报告，沿用[内存基准](memory-optimization.md)的门槛与已知限制。

```powershell
node --test tests/sessionPaneGitScope.test.mjs tests/gitRefsWatcher.test.mjs tests/gitRefsEventSource.test.mjs tests/sessionOutlineDirectory.test.mjs tests/sessionOutlineAtoms.test.mjs
node --test tests/sessionCacheTrimPolicy.test.mjs tests/sessionIdleCacheSweep.test.mjs tests/virtualRunListGeometry.test.mjs tests/virtualRunListPinned.test.mjs tests/sessionScrollAnchorSame.test.mjs
$env:PIDECK_MEMORY_BENCHMARK = "1"
$env:PIDECK_MEMORY_BENCHMARK_SESSIONS = "12"
$env:PIDECK_MEMORY_BENCHMARK_TURNS = "40"
$env:PIDECK_MEMORY_BENCHMARK_LOOPS = "3"
npx playwright test e2e/memory-process-tree-benchmark.spec.ts --workers=1
```

### 合入前检查

- [ ] 保留同机基线、候选版本、每轮数据、失败样本、构建标识和功能矩阵。对真机未覆盖项标注未测，不用模拟结果代替。
- [ ] A 的修复前复现、修复后回归均有证据。类型检查、相关单测、E2E 和结构检查通过。跨域大改或合并前补跑 `npm test`。
- [ ] B 和 C 分项记录收益、内存及回退点。若只有 IPC 数下降、延迟无改善，单独说明资源收益，不将其计作首帧提速。
- [ ] 代码交付后更新本文状态及[文档索引](README.md)，未完成的可选项明确保留或关闭。

**回退顺序。** 每批保留可独立还原的差异。出现文件错栏、安全校验异常、丢输入、滚动错位或资源持续增长时立即停止推进。按依赖逆序撤回受影响的最小改动，C 恢复原挂载及锚点策略，B 恢复原订阅和刷新路径，A 恢复原回调依赖。保留能暴露缺陷的测试，重新构建 renderer 并复测同一场景。无需更改用户设置、清空消息缓存或迁移会话数据。

---

## 7. 批次 A 实测交付记录（2026-12-25）

### 7.1 构建与环境标识

- 平台：Windows，Node.js，离屏 Electron 隔离 `userData` + `mock-pi-fixture`（40 轮 × 24 段合成历史，`sessionTabOpenMode: "permanent"`，仅用 `node --max-old-space-size=8192` 单独重建 renderer）。
- 修复前基线 renderer：`out/renderer/assets/index-TtJT__k5.js`（sha256 `4ab86c3237125d2e756e5b3ed03128df157eab88f01bd2965faa09029a7a9609`）。
- 修复后 candidate renderer：`out/renderer/assets/index-R2PBHS5u.js`（sha256 `df39440f36be8b8bbb9bbcff8631b4890edebb9cf24d5a5c4a9f75c9bd3a544e`）。
- 唯一生产代码改动：[SessionRuntimeInjector.tsx](../src/renderer/src/components/session/SessionRuntimeInjector.tsx)（`openFileRef` + `useLayoutEffect` 转发 `services.onOpenFile`，保留 `paneFileContext` 全部依赖）。

### 7.2 修复前复现与修复后行为对比

`e2e/session-tab-switch.spec.ts`（6 个常驻标签 A–F，A/B 交替切换 6 次）：

- **修复前**：C–F 全部 4 个隐藏栏的稳定段落均被整批卸载重插（`78/78`×3 各触发 `468` 次 remove/add 变动，`104/104` 触发 `494` 次 remove/add 变动），断言按预期失败。
- **修复后**：**C–F 已挂载消息内的稳定段落替换数全部为 `0`、`removedMutations: 0`、`addedMutations: 0`**（C/D/E 均为 `78/78`，F 为 `78/78 connected`，另 `26` 段为 VirtualRunList 整行 run 虚拟化卸载，无 `.assistant-text` 内部 remove/add）；双会话分屏草稿与焦点切换测试通过。
- `e2e/file-link-repro.spec.ts` 新增 **D 用例（双项目分屏同名文件）**：`workspaceContentOpenMode: "split"` 下，切焦点到右栏 B 后点击左栏 A 链接打开 `LinkProjA` 第 25 行，反之亦然（适配 Monaco `.active-line-number`），通过（6.5s）。

### 7.3 同机 3 轮对照基准（原始结果留存 `.tmp/session-tab-switch/{baseline,after-a}/`）

以下均按 §3.2 口径取 **3 轮各自 P95 的中位数**（每轮每场景 60 次有效切换，括号内为 3 轮原始值）：

| 场景 | 命中率 | 门槛 | 基线 T1 P95 | 修复后 T1 P95 | T1 P95 降幅 | 基线 → 修复后 T2 P95 | 长任务中位数 | 判定 |
|---|---:|---|---|---|---|---|---|---|
| `tabs-2-alternate` | 60/60 × 3 | T1 P95 ≤ 50 ms | 82.7 ms (`82.7 / 75.7 / 88.0`) | **43.1 ms** (`38.0 / 45.2 / 43.1`) | **-47.9%** | 148.1 → **103.8 ms** (-29.9%) | 16 → **0** | ✅ 达标 |
| `tabs-6-rotate` | 60/60 × 3 | T1 ≤ 80 / T2 ≤ 140 ms | 165.4 ms (`181.9 / 165.4 / 156.5`) | **59.3 ms** (`59.8 / 53.7 / 59.3`) | **-64.1%** | 223.8 → **107.7 ms** (-51.9%) | 21 → **5** | ✅ 达标 |
| `tabs-12-recent-2` | 60/60 × 3 | 全命中，同 6 标签门槛 | 160.8 ms (`132.7 / 167.2 / 160.8`) | **58.9 ms** (`48.9 / 58.9 / 74.4`) | **-63.4%** | 232.1 → **116.0 ms** (-50.0%) | 20 → **1** | ✅ 达标 |
| `tabs-7-rotate` | 0/60 × 3 | 无退化（C 参考） | 266.9 ms (`200.7 / 266.9 / 267.8`) | **179.7 ms** (`167.0 / 179.7 / 182.8`) | **-32.7%** | 386.1 → **296.0 ms** (-23.3%) | 73 → **50** | ✅ 无退化且显著改善 |
| `tabs-12-rotate` | 0/60 × 3 | 无退化（C 目标 ≤150 ms） | 365.1 ms (`365.1 / 390.4 / 331.7`) | **225.8 ms** (`225.8 / 205.8 / 264.5`) | **-38.2%** | 410.1 → **260.4 ms** (-36.5%) | 96 → **91** | ✅ 无退化（仍 >150 ms，留 C 评估） |

（T1 中位数：2 标签 `57.7 → 31.8 ms`、6 标签 `111.5 → 41.5 ms`、7 标签 `184.3 → 141.7 ms`、12 标签 `245.7 → 201.1 ms`、12 开切最近 2 个 `110.4 → 43.0 ms`。）

### 7.4 门禁、回归与未覆盖边界

- **单测与结构门禁**：`npm run typecheck`、`npm run check:hooks`、`node scripts/benchSessionSwitch.mjs --check`、`npm run check:test-shape`、`npm run check:file-size`、会话切换单测（41/41）与文件链接/安全边界单测（45/45）全部 exit 0。
- **E2E 回归**：`session-tab-switch.spec.ts`（2/2）、`file-link-repro.spec.ts` D 用例（1/1）、`session-bootstrap-tabs.spec.ts`（1/1）、`session-scroll-anchor.spec.ts`（6/6）通过。
- **既有测试漂移（非本改动回归，未触碰）**：
  - `file-link-repro.spec.ts` A/B/C 与 `space-path-links.spec.ts`：仓库默认 `workspaceContentOpenMode` 为 `"maximize"` 且代码编辑器已迁至 MonacoEditor（无 `.cm-content` / `.cm-activeLine`），首链打开即占满覆盖时间线导致旧断言失败（截图已核实文件均正确打开）。
  - `running-session-scroll.spec.ts` 第 2/3/4 条：常驻标签同时挂载 2 个 `.message-timeline`，触发 Playwright strict mode（旧定位器未限定活跃栏）；第 1 条通过。
- **未覆盖边界**：真实在线多 Agent、超长代码块、ACP 重放、跨项目 SSH、低内存压力与打包态人工实测仍待按需验证；超过 6 个标签顺序轮换（`tabs-12-rotate` T1 P95 = 225.8 ms）留给 C 批按需独立评估，B1/B2/B3 保持未启动。
