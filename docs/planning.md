# Gemini 娘桌宠 · 规划决策记录

> 本会话只做规划，不写代码。每个议题聊透后记录「结论 + 理由」，状态：⬜ 待议 / 🟡 讨论中 / ✅ 已定

## 已定前提

| 项 | 结论 |
|---|---|
| 技术栈 | Electron（全平台） |
| 台词 | 气泡显示台词；预留 OpenAI 兼容 API 接口（如 DeepSeek），默认不启用 |
| 动画路线 | 暂不做 Live2D / 3D；先用「表情差分 + 程序动效」的伪 Live2D，渲染层留接口方便以后升级 |
| 素材 | 已解压到 `character/raw/`：三视图、8 表情、服装 4 项、道具 7 项 |

## 议题清单

| # | 议题 | 状态 | 结论 |
|---|---|---|---|
| 1 | 产品定位与 MVP 范围（她到底是干嘛的、第一版做到哪） | ✅ | 定位：Agent 状态指示器 + 陪伴。MVP：透明置顶可拖拽记位置 / 表情随状态 + 呼吸漂浮 / 本地台词气泡 / 托盘 + 右键菜单 / 点击摸头 / **粗粒度接入 Antigravity（会话开始、调用工具、回复结束、出错）**。场景：常驻角落（不挡视线、不抢焦点）、偶尔玩、直播录屏 |
| 2 | 形象呈现：半身 / 全身 / Q版，尺寸，摆放位置 | ✅ | **只做 Q 版全身，2.5 头身，正面视角，禁止镜像翻转**（保护左红右黄异色瞳、发饰方向）。差分策略 C：少数核心姿势 × 局部重绘表情。MVP 只加闭眼帧做眨眼，其余全靠程序动效；耳朵尾巴分层放 M2。出图一致性由荣影wjr 用生图模型解决。尺寸：小 160 / 中 220 / 大 300 px + Ctrl 滚轮。默认主屏右下角、站在任务栏上，按显示器记位置 |
| 3 | 状态体系：Agent 状态 ↔ 表情 ↔ 动效 映射表 | ✅ | 状态表见备注。`needs_input` 为核心状态；`error` 约 6 秒回 idle；10 分钟进 sleep。**MVP = 核心 15 张 + ① idle 小动作 + ② 工具细分（前提是 hooks 能拿到工具名，否则降到 M2）+ ④ 情绪加强，约 30 张**；M2 = ③ 时间感知；M3+ = ⑤ 换装。出图分批、代码不分批（架构按 30 张设计，图补进来即生效）。idle 小动作每 40～90 秒随机一个、不连续重复、睡前先打哈欠 |
| 4 | 互动设计：点击、拖拽、摸头、右键菜单、托盘、闲置行为 | ✅ | 铁律：透明区域鼠标穿透、永不抢焦点。拖拽松手后受重力掉到任务栏 / 屏幕底边，带弹跳（设置里可关）。单击戳（连点 5 次鼓腮、10 次生气）/ 头部划动摸头 / 双击跳回 Antigravity（待议题 6 确认可行性）/ 悬停 1 秒出状态提示条。右键菜单与托盘按草案，托盘图标随状态变色，needs_input 时闪烁。全局快捷键 `Ctrl+Alt+G` 显示 / 隐藏。开机自启（默认关）：**桌宠独立运行，不依赖 Antigravity；Antigravity 启动后自动连接**。不做：全屏自动隐藏、多开 |
| 5 | 人格与台词：性格设定、称呼、台词池结构、触发规则、频率 | ✅ | 人设内容由荣影wjr 描述设定、结合网上资料，交给其他模型生成，**必须按 [persona-spec.md](file:///C:/Users/24402/.gemini/antigravity/brain/b6183c50-0ab8-4f4c-940d-a7b3560ad34d/persona-spec.md) 输出 `persona.json`**。开源默认称呼「主人」（荣影wjr 本机在设置里改），自称「本喵」（工作模式也用），只在摸鱼模式偶尔带「喵」，轻度毒舌。台词结构、频率、长度按草案（见备注）。免打扰时 waiting_user 照样冒气泡。直播安全模式：只说 safe 台词，抹掉工具名、路径和错误详情，悬停提示条也脱敏 |
| 6 | 与 Antigravity 联动：可用 hooks、事件来源、通信方式、多会话 | ✅ | **先做 M0 事件探针**：只记日志的钩子，实测工具名、`PreToolUse` 返回 `{}` 是否安全、等待批准时的事件规律，之后再定映射细节。钩子用系统自带的 curl 转发到 `127.0.0.1`，超时 0.3 秒，失败静默；每 10 秒查一次进程，判断 Antigravity 是否在运行。映射草案：SessionStart → connected；PreInvocation → thinking；PreToolUse → working（按工具名分类）；PostToolUse 失败 → error；Stop 正常 → done（一轮超过 3 分钟则 done_big），Stop 出错 → error，Stop 取消 → idle。needs_input 分两档：提问类工具精确识别 → 强提醒（挥手 + 惊讶 + 跳）；工具超过 N 秒没结果（N 默认 8 秒，M0 后校准）→ 弱提醒 `needs_input_maybe`（挥手不跳，气泡问「是不是在等你？」）。多会话取最高优先级，悬停显示汇总；双击尽力跳到 Antigravity 主窗口；事件内容只取工具名和错误，其余不落盘 |
| 7 | AI 台词接口：Provider 抽象、配置、隐私与成本边界 | ✅ | **MVP 只做 `LineProvider` 接口 + 本地台词池；OpenAI 兼容实现放 M2**（一个实现覆盖 DeepSeek、OpenAI、Gemini、Ollama）。只用在低频场景（idle 碎碎念、done 点评、被戳）；超过 3 秒没回、报错或超过 25 字就静默回退本地；每小时最多 20 次，另设每日上限；默认只发状态、工具类别、时间、人设，最后一句输入需手动开启（默认关）；直播安全模式下 AI 自动关闭；Key 用 `safeStorage` 加密；不做聊天框 |
| 8 | 素材管线：抠图、规格、命名、以后补帧/耳朵尾巴分层 | ✅ | 规格见 [asset-spec.md](file:///C:/Users/24402/.gemini/antigravity/brain/b6183c50-0ab8-4f4c-940d-a7b3560ad34d/asset-spec.md)（v2）：768×1024 画布，鞋底 / 着地点 y≈980，中线 x=384，画面左红右黄，星饰在右，尾巴蓝 → 紫，禁止镜像，**不画任何特效**，`姿势_表情` 命名，**共 32 张，全部按新规格重生**。看过第一版样图后：采纳 `sleep` 蜷坐和 `wake` 姿势，**状态名沿用样图**（见备注「命名对齐」）。流程：定妆 → 姿势 → 局部重绘表情 → 脚本抠图、对齐、导出 WebP |
| 9 | 技术架构：进程划分、目录结构、渲染方案（DOM/Canvas/Pixi） | ✅ | PixiJS v8 渲染（保留网格变形和 Live2D 升级路线）。大脑在主进程：事件服务 → 会话聚合 → 状态机 → 台词调度，外加进程监视、配置、托盘；渲染进程只负责演出。单窗口（角色 + 气泡），按像素判断穿透。TS + electron-vite + Vue 3（仅设置页）+ Vitest。事件端口默认 `127.0.0.1:47821`。事件回放工具纳入 M0/M1。目录结构见议题 9 讨论稿 |
| 10 | 设置与持久化：配置项、存储位置、开机自启 | ✅ | 标准 `userData/config.json`（`electron-store`，带 Schema 校验、版本迁移、损坏自动 `.bak` 兜底、断屏自动回主屏）；API Key 走 `safeStorage`。支持 `userData/custom/` 热覆盖 `persona.json` 和素材，改台词不用重打包。Vue 设置页分 5 个 Tab（常规 / 外观与物理 / 互动与台词 / Antigravity 联动含一键安装检测卸载 Hooks / AI 台词 M2 开放），附带「一键恢复默认」和「打开配置目录」按钮。开机自启走原生 API，独立启动不拉起 Antigravity |
| 11 | 跨平台细节：透明窗口、点击穿透、多显示器、DPI、性能占用 | ✅ | **平台**：只支持 Windows 和 macOS（Windows 优先），Linux 随缘不做专门适配。**窗口与穿透**：透明无边框无阴影不抢焦点，`setIgnoreMouseEvents(true, { forward: true })` + Pixi 像素级 alpha 命中检测；贴齐 `workArea` 底边；macOS 开启全桌面空间跟随。**多屏与 DPI**：相对 `workArea` 记录坐标，切屏自动校准；Pixi 开启 `devicePixelRatio` 高清渲染。**OBS**：MVP 用显示器采集；**M2 新增本地 `/obs` 透明浏览器源**。**性能**：画质和流畅度优先，可见时常驻 60 FPS（仅在窗口隐藏时暂停渲染），素材按 600×800 WebP 导出兼顾清晰度与内存 |
| 12 | 打包分发：安装包 / Antigravity 插件、版权与素材授权 | ✅ | **定位**：开源放到 GitHub 分享。**产物**：`electron-builder` 打包桌宠本体（Win NSIS `.exe` + 便携 `.zip` / macOS `.dmg`）+ 独立 Antigravity 原生插件（`~/.gemini/config/plugins/antigravity-pet/`，根目录 `plugin.json` + `hooks.json`，不污染全局配置，设置页一键管理）。不做自动更新，可选“检查 GitHub Releases”。**协议**：代码 MIT + 素材单独声明非商用（CC BY-NC-SA 4.0）+ README 注明非官方粉丝二创，与 Google / Antigravity 官方无关。**素材来源链**：ZipZipPipe（胖次狐）[原帖](https://www.bilibili.com/opus/1233069202138464289) → [lmy414/ai-chan-sheets](https://github.com/lmy414/ai-chan-sheets) 第 10 条 Gemini 娘 → 本项目 Q 版重绘；署名链与下架承诺见 README「版权与授权」 |
| 13 | 里程碑与验收标准 | ✅ | 双轨并行（代码与素材互不阻塞）：**M0** 探针插件实测真实事件 + 空骨架 + 定妆图 `idle_smile` 与初版 `persona.json` → **M1 MVP** 完整透明桌宠 + 像素穿透 + 主进程状态机与单测 + 事件回放 + 5 Tab Vue 设置页（含一键装卸插件）+ 素材批处理脚本 + Win/macOS 打包与开源发布 v0.1 → **M2** OpenAI 兼容 AI 台词 + OBS `/obs` 透明源 + 时间感知包 + 耳朵尾巴网格摆动 → **M3+** 换装皮肤 + 可选 Live2D 渲染后端。开源版默认称呼「主人」，荣影wjr 本机在设置中改为「荣影wjr」 |

## 议题备注

### 议题 1
- 直播/录屏场景隐含需求：尺寸可调、OBS 可捕获、台词需有「直播安全模式」→ 分别并入议题 4 / 5 / 11
- 不抢焦点 → 窗口 `focusable` 策略、点击穿透需在议题 11 细化

### 议题 3
- 原则：桌宠状态层与 Antigravity 事件层解耦，事件 → 状态的映射在议题 6 定
- 状态：`idle` / `thinking` / `working` / `needs_input` / `done`(临时约 4 秒) / `error`(临时约 6 秒) / `sleep`(10 分钟) / `dragged` / `petted` / `poked`(连戳 5 次以上鼓腮)
- 优先级：needs_input > error > working > thinking > done > 交互 > idle > sleep；交互类只临时覆盖表情、不打断姿势；拖拽时一律显示「拎起」姿势
- 核心出图（约 15 张）：站立 ×7（自然微笑、平静、闭眼、委屈、害羞、鼓腮、惊讶）/ 思考 ×2（认真、闭眼）/ 干活 ×2（认真、闭眼）/ 挥手 ×2（惊讶、委屈）/ 欢呼 ×1（闭眼轻笑）/ 拎起 ×1（惊讶）

### 议题 5
- 状态分组：议题 3 的全部状态 + `greeting`（启动）+ `connected`（连上 Antigravity）+ 扩展包相关分组（idle 小动作、工具细分、情绪）
- 变量：`{user}` `{tool}` `{duration}` `{time}`；标签：`mode`(play/work) `expr` `time` `safe` `weight`
- 频率：needs_input / error / done 100%；thinking 开始 30%；working 换工具 50%（同类工具冷却 20 秒）；idle 碎碎念每 3～8 分钟；戳、摸头 100%
- 全局：气泡间隔至少 8 秒；显示时长 = 2 秒 + 每字 0.15 秒，最长 8 秒；单条不超过约 25 字；最近 N 条不重复

### 议题 6（调研结论，来源：agy-customizations/docs/hooks.md）
- 可用事件：`SessionStart` / `PreInvocation`（调用模型前）/ `PreToolUse`（工具执行前，含工具名和参数）/ `PostToolUse`（工具执行后，失败时带 `error`）/ `PostInvocation` / `Stop`（带 `terminationReason`：NO_TOOL_CALL、ERROR、USER_CANCELED、MAX_* 等，另有 `fullyIdle`）
- 每个事件都带：`conversationId`、`workspacePaths`、`lastUserInput`、`modelName`
- 限制：只支持 command 类型；**同步执行，会阻塞 Agent 循环** → 钩子脚本必须极快、失败静默
- 风险 1：`PreToolUse` 规定必须输出 `decision`，而 `allow` 会绕过权限确认 → 输出空 `{}` 时的行为需要实测
- 风险 2：没有「等待用户批准」的专门事件 → needs_input 只能精确识别提问类工具，权限等待只能靠推断
- 工具名由 step type 转换而来，可能和函数名不同 → 需要实测采集

### 议题 9 目录结构
```
antigravity-pet/
├─ character/  raw/ · raw_q/ · sprites/(WebP + manifest.json) · persona.json
├─ src/
│  ├─ main/       事件服务、会话聚合、状态机、台词调度、托盘、配置
│  ├─ renderer/   pet/(PixiJS) · settings/(Vue)
│  ├─ shared/     类型、状态与事件常量
│  └─ providers/  LineProvider（local / openai-compat）
├─ hooks/   hooks.json + 安装脚本
├─ tools/   抠图对齐、M0 探针、事件回放
└─ tests/   状态机单测 + 回放用例
```

### 命名对齐（看过样图后的修订，以此为准）
| 旧名（议题 3、6） | 新名 |
|---|---|
| `needs_input` / `needs_input_maybe` | `waiting_user` / `waiting_user_maybe` |
| `done` / `done_big` | `celebrate` / `celebrate_big` |
| `working`（通用） | 保留 `working` 作为总称，按工具细分为 `coding`（改文件）/ `running`（跑命令）/ `reading`（读文件）/ `searching`（搜索） |
| sleep 用站立 + 闭眼 | `sleep` 改用蜷坐姿势；新增 `wake`（被叫醒） |
| 姿势 `stand` | `idle` |
| error 用站立 + 委屈 | `error` 改用抱头慌张姿势（`error_panic`） |
