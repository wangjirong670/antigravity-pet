# Antigravity Pet

**Gemini 娘桌面宠物 + Antigravity 状态指示器**（Electron + TypeScript + Vue 3）。

停留在桌面角落的 2.4 头身纯 Q 版 Gemini 娘，采用原生 **720p VP9 + Alpha 透明 `.webm`** 流畅动画与动态贴头台词气泡，实时反馈 Antigravity Agent 会话状态；无活动时会在桌面自娱自乐、揉眼打盹，戳一下还能 Q 弹互动或伸懒腰醒来。

> **非官方粉丝二创项目，与 Google / Antigravity 官方无关。** 本项目不隶属于 Google，也未获得其官方背书。

---

## v0.2.0 核心亮点

- **全量升级 720p VP9 透明视频动画**：19 条 24fps 透明 `.webm`（总计仅 **10.9 MB**），彻底告别旧版静态图与高体积 Animated WebP，Windows NSIS 安装包从 271 MB 瘦身至 **~90 MB**。
- **4K HiDPI 清晰渲染与零残影切换**：
  - 720×720 清晰度适配高分屏缩放，跨屏拖动自动重对齐物理像素（DPR）；
  - 内置 `#pet-alpha-fix` SVG 滤镜消除 Chromium 解码 VP9 Alpha 时的 `1/255` 淡灰底框；
  - 双槽位 `<video>` 后台预热 + 同帧原子切换，动作交接零闪白、零帧残留。
- **19 条独立视觉动作与专属词条匹配**：每条待机小动作与情绪均配有对应画面台词（小猫踩奶、乖巧偷偷瞄、抱胸歪头好奇、擦汗松口气、两眼放光鼓掌、叉腰鼓腮跺脚等）。
- **真实睡眠状态保持**：自然超时或右键手动哄睡后，播完揉眼犯困动画即冻结在闭眼末帧并飘出 `Zzz` 与轻柔呼吸，直到被戳醒或有新 Hook 活动到达才播伸大懒腰醒来。

---

## 下载

最新版见 [GitHub Releases](https://github.com/wangjirong670/antigravity-pet/releases/latest)：
- **Windows x64**：提供 NSIS 一键安装包（`Antigravity Pet Setup 0.2.0.exe`）与 ZIP 便携包（`Antigravity Pet-0.2.0-win.zip`）。
- **macOS**：DMG 需在 macOS 环境本地构建（见「构建与打包」）。

---

## 功能一览

- **Antigravity 状态联动**：
  - 通过本地 Hook 事件服务（默认 `127.0.0.1:47821`）识别 `thinking`、`running`、`searching`、`waiting_user`、`waiting_user_maybe`、`celebrate`、`celebrate_big`、`error` 等状态（`coding` / `reading` / `working` 已保留 Hook 采集与气泡提醒，专属动作待后续扩充）；
  - 尚未收到 Hook 事件时，每 10 秒检测 Antigravity 进程状态并更新待命提示。
- **自然互动与物理反馈**：
  - **像素级鼠标穿透**：仅角色实体与气泡区域响应点击，透明背景完全穿透不挡操作；
  - **戳一戳连击**：点击即刻触发 Q 弹挤压与微抖；1–2 下结算为「吓一跳回神」，连戳 3 下以上结算为「叉腰鼓腮跺脚」；
  - **自由拖拽与多屏保护**：按住任意位置拖动摆放，断屏或分辨率变化时自动拉回可视安全区；
  - **双击切窗**：双击尽量激活运行中的 Antigravity 主窗口，未检测到时打开设置页。
- **贴头动态字幕气泡**：依据角色头顶锚点实时定位在猫耳上方，适配所有窗口预设与缩放比例。
- **系统托盘与全屏优化**：
  - 托盘图标状态角标随状态变色，等待用户确认时闪烁提醒；
  - 右键菜单可直接体验全部 19 条动作、切换「免打扰模式」「直播安全模式」或打开设置；
  - **全屏自动暂停**：检测到全屏游戏/视频时自动隐藏并释放窗口内存，退出全屏无缝恢复；
  - 快捷键：`Ctrl + 滚轮` 实时无级缩放，`Ctrl + Alt + G` 快速显示 / 隐藏。
- **直播安全模式**：仅展示安全台词，自动隐藏工具名、文件路径与错误详情。
- **自定义热覆盖**：在应用数据目录（设置页可一键打开）的 `custom/` 下放置 `persona.json` 或 `custom/animations/*.webm`，即可热覆盖内置台词与动画，无需重新打包。

---

## 内置动画清单（19 条 720×720 VP9+Alpha）

| 分组 | 动画 ID | 说明 |
| :--- | :--- | :--- |
| 待机 | `01_idle__stand_loop` | 乖巧站立待机（循环） |
| 睡眠接力 | `02_sleep__01_doze_off` | 揉眼犯困入睡（末帧保持） |
| 睡眠接力 | `02_sleep__02_wake_stretch` | 醒来伸大懒腰 |
| 小动作 | `03_action__cat_knead` | 小猫踩奶 |
| 小动作 | `03_action__sneaky_peek` | 乖巧偷偷瞄 |
| 小动作 | `03_action__curious_tilt` | 抱胸歪头好奇 |
| 小动作 | `03_action__excited_pump` | 元气惊喜加油 |
| 小动作 | `03_action__sparkle_clap` | 两眼放光鼓掌 |
| 小动作 | `03_action__wipe_brow` | 擦汗松口气 |
| 小动作 | `03_action__armfold_think` | 抱臂歪头思索 |
| 小动作 | `03_action__visor_search` | 搭手远眺张望 |
| 小动作 | `03_action__confirm_cheer` | 点头确认加油 |
| 情绪 | `04_emote__wave_hello` | 挥手打招呼 |
| 情绪 | `04_emote__cheer_jump` | 欢呼雀跃 |
| 情绪 | `04_emote__shy_sway` | 害羞开心撒娇 |
| 情绪 | `04_emote__startled_jump` | 吓一跳回神 |
| 情绪 | `04_emote__pout_stomp` | 叉腰鼓腮跺脚 |
| 情绪 | `04_emote__flustered_sigh` | 慌张捂脸叹气 |
| 情绪 | `04_emote__call_then_droop` | 招手落空委屈 |

---

## 快速开始

环境要求：Node.js 20+、npm，Windows 10/11 或 macOS。

```bash
npm ci
npm run dev
```

开发模式下，`npm run dev` 会同时启动 Electron、渲染页面和本地事件服务（默认 `127.0.0.1:47821`）。可使用 `npm run probe:replay` 回放模拟事件调试状态联动。

### 安装 / 卸载 Antigravity 原生插件

启动桌宠后，可在「设置 → Antigravity 联动」中一键安装、检测或卸载插件；也可在项目根目录运行：

```bash
# 安装（allow 模式会直接放行 PreToolUse 工具调用）
npm run hooks:install

# 查看安装状态
node hooks/install.mjs --status

# 卸载
npm run hooks:uninstall
```

插件仅写入 `~/.gemini/config/plugins/antigravity-pet/`，不修改全局配置。如果仅希望观察状态而不自动放行工具权限确认，请使用 `empty` 模式安装：

```bash
node hooks/install.mjs --install --pretool-decision empty
```

插件通过 `curl` 向本地事件服务转发会话生命周期事件，连接失败时静默忽略。桌宠完全可以脱离 Antigravity 独立运行。

---

## 构建与打包

```bash
npm run typecheck   # 主进程 + 渲染进程 TypeScript 类型检查
npm test            # 运行 Vitest 单元测试
npm run build       # 构建 out/ 产物
npm run pack:win    # Windows x64：NSIS 安装包 + ZIP 便携包
npm run pack:mac    # macOS arm64 / x64：DMG
npm run pack:dir    # 当前平台的免安装目录（release/win-unpacked）
```

打包产物输出至 `release/`，打包钩子 [build/after-pack.cjs](build/after-pack.cjs) 会自动裁剪非必要 Chromium 语言包（仅保留 `zh-CN` / `en-US`）。安装包仅打入 `out/`、`character/animations/`、`character/persona.json` 与 `build/` 图标，不会打入任何参考原图或中间母版。

> 如需自行扩充新动画，可参考 [AGENTS.md](AGENTS.md) 与 `tools/v2_pipeline/` 下的绿幕 HSV 抠像、Alpha 质心对齐归一化与 VP9+Alpha 压制验收管线。

---

## 目录结构

```text
src/
  main/             # Electron 主进程：窗口、托盘、状态机、事件服务、Hook 与资源加载
  preload/          # 安全 IPC 桥接
  providers/        # 本地台词提供器（支持按动作 clipId 精准匹配）
  renderer/pet/     # 透明桌宠渲染层：双槽位 VP9 <video> 舞台、像素穿透、动态气泡与粒子
  renderer/settings/# Vue 3 设置面板
  shared/           # 共享类型、常量与逻辑画布布局计算
character/
  animations/       # 19 条 720p VP9+Alpha .webm 动画与 manifest.json
  persona.json      # 角色设定与 19 组动作/状态台词库
  v2_refs/          # v2 绿幕纯 Q 定妆基准图（不入安装包）
hooks/              # Antigravity 原生插件安装脚本与配置
tools/
  probe/            # 本地事件探针与回放工具
  v2_pipeline/      # 绿幕视频抠像、归一化与 VP9 WebM 压制/Alpha 验收管线
tests/              # Vitest 单元测试
```

---

## 版权与授权

### 源码

[MIT License](LICENSE)。

### 角色来源与署名链

本项目角色「Gemini 娘」为非官方粉丝二次创作，素材来源链如下：

1. **角色原案与原始立绘**：[ZipZipPipe（胖次狐）](https://space.bilibili.com/4168597)，[原帖（Bilibili）](https://www.bilibili.com/opus/1233069202138464289)。角色形象与原始设定的版权归 ZipZipPipe 所有。
2. **横版设定图补全**：[lmy414/ai-chan-sheets](https://github.com/lmy414/ai-chan-sheets) 第 10 条「Gemini 娘」（三视图 / 表情 / 服装 / 道具拆解，侧背面为推定补全），授权条款见该仓库 [版权与授权](https://github.com/lmy414/ai-chan-sheets/blob/main/版权与授权.md)。
3. **本项目素材**（`character/animations/` 下的 Q 版透明动画、`character/v2_refs/` 参考底图与 `character/persona.json` 角色文案）：基于上述设定图重绘定妆、生成并经绿幕抠像归一化制作，由本项目 contributors 完成。

### 素材许可

- 本项目素材采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)：**仅限非商业使用**，使用时须**保留完整署名链**（ZipZipPipe → lmy414/ai-chan-sheets → 本项目），并以**相同方式共享**衍生素材。
- 该许可仅覆盖上游仓库与本项目补全 / 重绘的部分，**不代替原始立绘的授权**；原始形象的权利始终归 ZipZipPipe 所有。
- 上游仓库约定：原作者或原始著作权方若认为内容不妥，提 Issue 后会立即删除。本项目同样承诺：收到权利人异议后立即下架相关素材。

### 商标与非官方声明

Antigravity、Gemini 等相关名称和商标归其各自权利人所有。本项目与 Google / Antigravity 官方、ZipZipPipe 及 lmy414 均无隶属或背书关系，为独立的非官方粉丝二创作品。
