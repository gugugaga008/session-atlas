> 说明：本文档随项目持续演化；与最新明确需求冲突时以最新设计为准，更新代码时同步修订。

#### 一、通用规范

| 规范项 | 说明与要求 |
| --- | --- |
| **“说人话”与语义化命名** | 界面展示面向人的语义信息，避免暴露工程内部标识、随机哈希或用户看不懂的技术配置术语。 |
| **Hover 引导提示（去重与避让）** | 图标按钮、缩写按钮与需要补充说明的控件提供简洁 Hover Tooltip，统一使用顶层 `TooltipProvider`（380ms 延迟、120ms 跳过延迟、不可悬停内容）；自带清晰文字的按钮（如“确认”“重置默认列宽”）不重复同名提示，自动聚焦或已有清晰标签/占位符的文本输入框不在 focus 时弹提示遮挡标签，并设置合理 `side` / `collisionPadding` 避开相邻工具栏、标签栏与副标题。 |
| **异步耗时过程动画** | 一切需要一定时间的操作都必须有过程动画，让用户明确感知动作正在执行中，避免静默卡顿。 |
| **外观设置可视化与即时生效** | 主题、背景材质、列表密度、字体与缩放等外观配置采用缩略图或示例直观预览，选择后立即生效。 |
| **官方品牌图标统一** | 第三方工具或 Agent 来源必须使用对应的官方图标，而非纯字母色块，并在全局各处保持一致。 |
| **重要状态双重表达** | 关键区分属性不能只用单薄的纯文字，需搭配图标、徽标或颜色强化识别。 |
| **卡片信息分层与布局秩序** | 概览与功能区卡片按主次分组排布，保持视觉层次感，避免零散堆砌。 |
| **侧边栏可折叠与多视图切换** | 允许用户调节工作区视野与内容查看深度，满足不同阅读和屏幕空间需求。 |
| **运行状态可感知** | 后台常驻或同步类工具应提供量化的运行态卡片，增强系统透明度与信任感。 |
| **高频细节快捷放大** | 二维码等需要扫码或看清细节的小尺寸视觉元素，支持快捷放大交互。 |
| **目录自动套层隔离（防呆）** | 用户指定备份或存储目录后，程序自动在其下创建专属子目录，防止文件散落污染原目录；同时拦截非法边界操作。 |
| **基础可读性与功能闭环** | 确保深浅主题下所有文本对比度达标，杜绝“看不到字”等 Bug；界面暴露的按钮和预览必须真实可用。 |

#### 一（续）、交互与视觉体验法则（UX 准则）

| 法则 | 核心要求 |
| --- | --- |
| **多尔蒂门槛** | 交互响应尽量控制在 400ms 内；过渡动效克制跟手（常在 200~400ms，出现比消失略长约 50ms）；无法避免的长加载必须提供加载动画或过渡反馈。 |
| **美即好用效应** | 视觉服务于体验，拒绝“好用但丑”，也绝不为了酷炫特效、强视差或异形布局牺牲核心可读性与操作焦点。 |
| **菲茨定律** | 高频/连续操作按钮应足够大并靠近操作热区（不挤成一团或破坏版面）；不可逆高危操作做小、放远或增加二次确认防误触。 |
| **雅各布定律** | 优先沿用行业通用心智与标准示能（可点与纯文本明显区分、常见图标不标新立异），避免反常识交互。 |
| **简洁法则与邻近性** | 优先采用规整基础容器形态；组内间距明显小于组间间距（多列网格间距 ≤ 页面边距），无关联元素绝不靠得太近。 |
| **相似性原则** | 跨页面复用一致的圆角、主色、字号字重与图标风格；长列表适度增加节奏变化，不同性质模块拉开视觉区分。 |
| **连通性原则** | 仅在真正强关联元素间克制使用显性连线（如回复竖线、Tab 指示线）；同一区域对齐方式不宜过多，避免切碎版面。 |
| **同域原则** | 优先用间距分组，再用卡片/底块/淡分割线划界（分割线做到可感知但不抢眼）；强边界卡片禁止多层“卡片套卡片”。 |
| **希克定律** | 单组导航、入口或决策选项控制在 5~9 个以内，标签直白好懂；选项较多时通过分类分级、分步、视觉权重区分或置灰降噪。 |
| **米勒定律（信息分块）** | 长串数字、设备 ID、密钥/校验码等长字符输入或展示时自动分段/分块排版，便于一眼核对。 |
| **奥卡姆剃刀** | 删除无意义的装饰花纹、冗余文字与多余分页，但保留必要的层级、光影、反馈与引导，不过度扁平化。 |
| **伯斯塔尔法则（宽进严出）** | 宽容对待模糊输入与轻微点偏（扩大极小按钮热区）；有格式限制处前置边界并就地即时报错，不拖到提交才提示；系统输出严谨整洁。 |
| **系列位置效应** | 品牌 Logo/定位入口放首位（左上），核心提交/确认放末位（右下/底部）；列表标题强化字重对比度；长页面滚动时核心操作可固定悬浮。 |
| **冯·雷斯托夫效应** | 每屏只突出最核心的行动按钮（CTA）；避免把“退出/删除”等高危按钮做成高饱和抢眼主色而引发误点。 |
| **蔡格尼克与帕金森定律** | 复杂任务拆解为低门槛小步（进度条/步骤条适度驱动，不做推进极慢的绝望进度条）；完成后立刻给明确闭环反馈。 |
| **特斯勒定律** | 机械重复（自动发现、纠错、批处理）交给代码承担，但绝不替用户做关键决策，必须保留清晰的控制权与开关。 |
| **帕累托原则** | 聚焦打磨 80% 体验价值的高频核心页面与主流程，低频边缘功能保持克制或收进二级入口，不污染主界面。 |

#### 二、技术栈与架构边界

- **React + Tailwind CSS v4 + shadcn/ui（Mira 预设）**：前端使用 React 19、TypeScript、Vite 7 与 `@vitejs/plugin-react`；Tailwind v4 只通过 `@tailwindcss/vite` 与 `src/styles/globals.css` 的 `@import "tailwindcss"` 接入，不引入旧版 PostCSS 配置。`components.json` 使用 shadcn 兼容的 `new-york` 结构、`baseColor: zinc`、CSS variables 与 Lucide 图标库；Mira 的视觉特征通过 `globals.css` 中的颜色、圆角、控制高度与密度令牌实现。基础控件统一沉淀在 `frontend/src/components/ui/`（Button、Badge、Card、Input、Textarea、Select、Switch、Checkbox、Tabs、Dialog、Sheet、Popover、DropdownMenu、Tooltip、Command、Table、ScrollArea、Separator、Skeleton、Alert、Progress、Sonner），由 Radix 无障碍原语与 `cmdk` 驱动；组合类名统一使用 `src/lib/utils.ts` 的 `cn()`（`clsx` + `tailwind-merge`），不在页面重复造基础控件。
- **状态与纯逻辑复用**：`src/state.ts` 继续作为可变响应式状态源，React 通过 `src/lib/store.ts` 的 `useSyncExternalStore` 订阅；`api.ts`、`aiApi.ts`、`types.ts`、`aiTypes.ts`、`i18n.ts`、`agents.ts`、`changelog.ts`、`markdown.ts`、`platform.ts`、`qr.ts`、`version.ts`、`views/sessions/timePresets.ts`、`lib/filterBuilder.ts` 保持纯逻辑或框架无关，不在视图组件里重写 IPC、筛选序列化或业务规则。写操作继续按通道隔离；偏好即时乐观预览并按点击顺序串行保存，失败基于最近确认值重放后续补丁并 Toast 提示；扫描/发现期间不暂停 5 秒状态轮询；只有操作成功后才弹成功提示。
- **双窗口入口与事件同步**：`src/main.tsx` 必须在 `createRoot` 前同步执行 `hydrateCachedPreferences()`，按缓存写入 `data-theme`、`dark` 类、`data-density` 与语言，避免首帧白屏/闪烁；随后识别 `?window=preview`，分别挂载 `<App />` 或 `<PreviewWindowApp />`。主窗口 `AppShell` 负责向独立预览窗广播主题/语言等偏好，并转发预览活动、关闭、请求更多与上下文更新事件；预览窗继续使用同一套 `globals.css` + `preview-content.css`，不得维护第二份样式体系。
- **高性能转录内核**：`views/sessions/transcriptRenderer.ts` 是 845 轮长会话的性能内核，继续以命令式 DOM 生成折叠分组、TOC、Files Touched、查找高亮与分页内容；React 只通过 `PreviewShell` / `DomMount` 的 `ref` 挂载，并在主题、语言、筛选、分页、展开偏好或预览数据变化时重挂或同步更新，禁止把每一轮转录改写成深层 React 组件树。相关测试必须保留 845 轮初始 DOM 节点数受控的断言与耗时断言（≤ 500ms，jsdom 基线）。
- **离线与 CSP 红线**：严格遵循 `default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src ipc: http://ipc.localhost`。禁止外网字体（Google Fonts 等）、外链图片、在线 CDN、`@import` 远程样式；字体只使用本地系统无衬线/等宽字体栈。严禁 `.innerHTML =` 与 React `dangerouslySetInnerHTML`（含预览内核与安装器 UI）。主品牌 `frontend/src/assets/brand-logo.png` 通过 Vite 静态资源导入并以 `assetsInlineLimit: 0` 输出为 `dist/assets/brand-logo-*.png`，不得内联成远程地址或放宽 CSP。第三方 Agent / AI 供应商 SVG 只从本地 `?raw` 资源经 `agents.ts` 解析，保留唯一 ID 命名空间隔离；用户导入位图只用 canvas 解码绘制，不注入 SVG 标记。
- **键盘、焦点与可访问性**：`App` 与 `PreviewWindowApp` 顶层统一提供 `TooltipProvider`（`delayDuration=380`、`skipDelayDuration=120`、`disableHoverableContent`），组件内不再重复嵌套 Provider；`Hint` 只用于图标按钮、缩写按钮或能提供额外引导信息的控件，不叠加原生 `title`，也不给自带清晰可见文字/标签/占位符的按钮和自动聚焦文本输入框重复同名或 focus 触发提示。高性能转录 DOM 内核中的命令式按钮通过 `attachTooltip` 复用同一套 Mira 提示样式，不退回原生提示。Dialog、Sheet、Command 支持 `ESC` 关闭与焦点管理；全局 `Ctrl/Cmd+K` 打开命令面板，`Ctrl/Cmd+B` 折叠侧栏；预览抽屉/独立窗保留 `j/k` 轮次导航、`[/]` 上下文翻页、`T` 提问目录、`Ctrl/Cmd+F` 页内查找等快捷键，不与输入框编辑冲突。
- **验证门禁**：每次前端改动运行 `npm test` 与 `npm run build`；CI 另查 `.innerHTML =` / `dangerouslySetInnerHTML` 与离线资源。涉及交互的改动必须用 Vitest + Testing Library 覆盖关键路径；不因重构删除既有并发、首次引导、预览分页和转录内核回归测试。

#### 三、Mira 设计令牌与视觉规范

- **四层表面与中性色阶**：以 Neutral / Zinc 为基底，按 `canvas`（应用画布）、`surface`（卡片/侧栏内容）、`surface-2`（次级底块/输入底）、`surface-3`（分隔/轨道）四层区分层次，并保留 `sidebar`、`card`、`popover` 语义别名；边框用 `border`、强边框用 `border-strong`、输入边界用 `input`，焦点环统一用 `ring`。浅色卡片为白底、深色卡片为近黑表面，避免高对比粗描边和重投影。主操作使用高对比中性色 `primary`；品牌强调色 `brand` 取猫头鹰 Logo 的暖铜橙（浅色 `#b5552f` / 深色 `#e08a5b`，浅色与白字对比度 ≥ 4.5），只用于关键品牌点、焦点与克制强调；浅色辅助文字 `muted-foreground` 为 `#66666f`（在 `surface-2` / `surface-3` 上均 ≥ 4.5）；成功、警告、错误、信息分别使用 `success` / `warning` / `destructive` / `info` 及对应 `-soft` 底色，必须同时配合文字或图标，不单独依赖颜色。
- **字体与字号**：无衬线栈为系统 `ui-sans-serif`、`-apple-system`、`Segoe UI`、`PingFang SC`、`Microsoft YaHei` 等本地字体；等宽栈为 `ui-monospace`、`SFMono-Regular`、`Menlo`、`Consolas` 等。常规 UI 字号 `--text-ui` 为 13px（compact 为 12px），辅助文字 `--text-small` 为 12px（compact 为 11.5px）；禁止引入 WebFont。
- **Mira 高密度标尺**：`comfortable` 档使用 `--control-h: 32px`、`--control-h-sm: 26px`、`--row-h: 36px`、`--page-pad: 24px`、`--card-pad: 16px`；`compact` 档（`data-density="compact"`）收紧为 28px / 24px / 30px / 16px / 12px。常规按钮与输入框保持 28–32px 高、小按钮 24–26px，表格行高紧凑但不挤压点击热区。圆角令牌：`--radius: 6px`（控件）、`--radius-lg: 9px`（卡片、Popover、Dropdown、Command）、`--radius-xl` 用于大弹窗壳；卡片以 1px 边框和极轻阴影为主，浮层使用 `--shadow-popover` / `--shadow-panel`，避免多层重投影。
- **主题、密度与 WebView 兼容**：`:root` 定义浅色令牌，`.dark` 定义深色令牌；`applyPreferences()` 同步写入 `data-theme="light|dark"`、`html.dark`、`data-density` 与语言，`color-scheme` 随主题切换，并在 Tauri 桌面环境中调用 `getCurrentWindow().setTheme()` 同步主窗口与独立预览窗的原生标题栏。Tailwind v4 通过 `@theme inline` 将稳定的 CSS 变量映射为 `--color-*` / `--font-*` / `--radius-*`，确保 Windows WebView2、macOS WKWebView、Linux WebKitGTK 都使用同一组解析值，不依赖浏览器专有颜色函数或外链字体。系统主题监听通过 `matchMedia("(prefers-color-scheme: dark)")` 在“跟随系统”时即时切换。
- **动效与减少动态偏好**：Dialog/Sheet/Popover 入场控制在约 180–240ms，使用克制的淡入与轻微位移，不做夸张弹跳；全局提供 `prefers-reduced-motion: reduce` 降级。悬浮提示使用 Tooltip，不使用原生 `title` 造成双弹窗；安装器独立窗口按自身约定使用本地化 `title`。
- **主壳层与信息密度**：侧栏可折叠，顶部放品牌 Logo 与版本号（点击打开 What's New），导航项显示实时计数徽标，底部固定设备同步状态卡；主区域使用 `Page` 结构统一页头、工具条和内容滚动区。主题/语言一键切换必须即时生效并持久化，首次引导与 What's New 保持互斥对话框，不重复弹层。
- **并发与反馈**：长任务（扫描、发现、AI 测速/生成、切换目录、互备开关、检查更新）必须显示按钮内 spinner 或明确的 busy 状态，禁用重复提交但允许状态轮询继续；预览加载更多和 AI 操作同样要有进度反馈，失败用 Toast/Alert 说明且不伪造成功。
- **首次引导与版本更新**：首次引导和更新内容共用互斥对话框，支持键盘、跳过和手动重开。以新配置的创建版本判断首次使用，不以会话数为零或本地缓存缺失推断；首次使用静默记录当前版本。升级仅展示上次已读之后、当前版本及以前的双语变更，关闭后标记已读，降级不倒写。更新卡片示意只用本地素材，不仿造可点击控件。目录变更必须先展示最终路径，再由用户确认。
- **独立安装与卸载窗口**：系统主题和语言只决定初始显示，切换时保留路径、选项和当前步骤。固定窗口用逻辑像素和 PerMonitorV2，优先保证长路径、省略提示、英文按钮都可用。独立 WebView 只嵌入受信本地模板、品牌和 Lucide 子集，控件使用本地化 `title` 与可访问名称。安装位置和操作模式由宿主管理，不接受网页传来的任意路径或命令。进度来自真实阶段，替换期间禁止关闭，失败需提供原因、重试和退出；升级锁定安装位置，卸载确认明确说明保留哪些数据，防止误以为会清空档案。

#### 四、新增 / 修改界面时的检查清单（每次交差前逐条核对）
1. 界面文案是否全员“说人话”，没有暴露内部 ID、哈希或生硬技术术语？
2. 图标按钮、缩写按钮和有额外说明的控件是否提供清晰且不碰撞的 Hover 引导提示（React 用顶层 `Hint`，转录 DOM 内核用等价 `attachTooltip`；不给清晰文字按钮重复同名提示，不在输入框 focus 时遮住标签）？
3. 所有耗时/异步操作是否都有明确的过程动画或状态反馈，不会静默假死？
4. 重要状态是否做到了“文字 + 图标/颜色/徽标”双重表达？
5. 浅色与深色模式下文字对比度是否都清晰可读？
6. 页面上露出的按钮、开关、预览是否全部真实可用（无假功能、死按钮）？
7. 涉及用户路径、删除、覆盖等高风险操作是否做了防呆保护？
8. 间距与边界是否遵守“组内紧、组间松”且避免“卡片套卡片”多层强嵌套？
9. 每屏是否只突出最核心的行动按钮（CTA），高危/删除/退出按钮是否已弱化或增加二次确认防误触？
10. 单组导航/选项是否控制在合理数量（5~9 个以内）或已做分层/收拢，不把低频边缘功能堆砌在主界面？
11. 表单与输入是否做到宽容前置校验与就地即时报错，长串 ID/数字是否清晰易核对？
12. 交互动效是否克制跟手（约 200~400ms）、任务完成后是否立刻给出明确闭环反馈？
13. React 组件是否复用 `components/ui/` 与 `cn()`，业务逻辑是否继续走 `api.ts` / `state.ts`，没有在视图里重写 IPC、并发队列或筛选序列化？
14. 长会话是否继续复用 `transcriptRenderer.ts` 的 DOM 内核并由 React 容器挂载，未拆成逐轮 React 组件；845 轮测试的 DOM 节点数与耗时断言是否仍通过？
15. 是否守住 CSP 离线红线：无外网字体/图片/CDN，无 `.innerHTML =` / `dangerouslySetInnerHTML`，主 Logo 独立静态输出，本地 SVG 实例 ID 已隔离？
16. 浅色 / 深色 / 跟随系统与 `comfortable` / `compact` 是否都通过统一令牌生效，且 `hydrateCachedPreferences()` 在首帧渲染前执行，没有闪错主题？
17. 弹窗、抽屉、命令面板与预览窗是否具备键盘可达性与焦点管理（`ESC`、`Ctrl/Cmd+K`、`Ctrl/Cmd+B`、`j/k`、`[/]` 等）？
18. 预览抽屉与 `?window=preview` 独立窗是否共用 `PreviewShell` 与 Tauri 事件同步，主题、语言、分页、上下文翻页、查找和关闭通知均无遗漏？
