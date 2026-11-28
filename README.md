# Antigravity Pet

Gemini 娘桌面宠物 + Antigravity 状态指示器。角色停留在桌面角落，用表情、动作和本地台词反馈 Agent 的会话状态，也可以戳一戳、摸头或拎起来拖动。

> **非官方粉丝二创项目，与 Google / Antigravity 官方无关。** 本项目不隶属于 Google，也未获得其官方背书。

## 下载

最新版见 [GitHub Releases](https://github.com/wangjirong670/antigravity-pet/releases/latest)：Windows x64 提供 NSIS 安装包与 ZIP 便携包；macOS DMG 需在 macOS 环境构建（见「构建与打包」）。

## 功能

- **状态响应**：通过本地 Hook 事件识别思考、编码、运行命令、等待用户、完成和错误等状态；尚未收到事件时，每 10 秒检测 Antigravity 进程并更新待命提示。
- **互动**：透明区域鼠标穿透；单击戳、头部划动摸头、按住拖拽，松手后可受重力落回屏幕底边；双击尽力激活 Antigravity 主窗口，未找到时打开设置页。
- **显示控制**：`Ctrl+滚轮` 缩放，`Ctrl+Alt+G` 显示 / 隐藏；断屏或分辨率变化后，掉出屏幕的桌宠会自动回到主屏右下角。
- **托盘提醒**：托盘颜色随状态变化，等待用户操作时闪烁；右键菜单可切换免打扰、直播安全模式或打开设置。
- **直播安全模式**：只使用安全台词，隐藏工具名、路径和错误详情。
- **自定义热覆盖**：在应用数据目录的 `custom/` 中放置 `persona.json` 和 `sprites/`，即可覆盖内置台词与素材，无需重新打包。设置页可打开配置目录。
- **持久化**：配置、按显示器记录的位置及开机自启设置保存在 `userData/config.json`。

## 快速开始

需要 Node.js 20+、npm，以及 Windows 10/11 或 macOS。

```bash
npm ci
npm run dev
```

开发模式下，`npm run dev` 会同时启动 Electron、渲染页面和本地事件服务（默认 `127.0.0.1:47821`）。仅运行事件探针回放可使用 `npm run probe:replay`。

### 安装 / 卸载 Antigravity 原生插件

启动桌宠后，在「设置 → Antigravity 联动」中一键安装、检测或卸载插件；也可在项目根目录执行：

```bash
# 安装（allow 模式会直接放行 PreToolUse 工具调用）
npm run hooks:install

# 查看安装状态（默认 empty 模式，仅输出 {}）
node hooks/install.mjs --status

# 卸载
npm run hooks:uninstall
```

插件只写入 `~/.gemini/config/plugins/antigravity-pet/`，不会修改全局配置。默认 `allow` 模式会绕过工具权限确认；若只需要观察状态，请改用：

```bash
node hooks/install.mjs --install --pretool-decision empty
```

插件通过 `curl` 向本地事件服务转发生命周期事件，失败静默。桌宠可以独立运行，不会自动启动 Antigravity。

## 构建与打包

```bash
npm run typecheck
npm test
npm run build
npm run pack:win   # Windows x64：NSIS 安装包 + ZIP 便携包
npm run pack:mac   # macOS arm64 / x64：DMG
npm run pack:dir   # 当前平台的免安装目录，便于检查产物
```

打包产物位于 `release/`。安装包仅包含 `out/` 和 `character/sprites/`、`character/persona.json`，不会打入 `character/raw/` 与 `character/raw_q/` 原始大图。运行时从 `resources/character/` 加载内置素材，并优先读取 `userData/custom/` 热覆盖文件。macOS 未签名产物首次打开可能需要在「系统设置 → 隐私与安全性」中允许运行。

## 版权与授权

### 源码

[MIT License](LICENSE)。

### 角色来源与署名链

本项目角色「Gemini 娘」为非官方粉丝二次创作，素材来源链如下：

1. **角色原案与原始立绘**：[ZipZipPipe（胖次狐）](https://space.bilibili.com/4168597)，[原帖（Bilibili）](https://www.bilibili.com/opus/1233069202138464289)。角色形象与原始设定的版权归 ZipZipPipe 所有。
2. **横版设定图补全**：[lmy414/ai-chan-sheets](https://github.com/lmy414/ai-chan-sheets) 第 10 条「Gemini 娘」（三视图 / 表情 / 服装 / 道具拆解，侧背面为推定补全），授权条款见该仓库 [版权与授权](https://github.com/lmy414/ai-chan-sheets/blob/main/版权与授权.md)。
3. **本项目素材**（`character/` 下的 Q 版立绘、精灵图与 `persona.json` 角色文案）：基于上述设定图以生图模型重绘、抠图对齐后的再演绎，由本项目 contributors 制作。

### 素材许可

- 本项目素材采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)：**仅限非商业使用**，使用时须**保留完整署名链**（ZipZipPipe → lmy414/ai-chan-sheets → 本项目），并以**相同方式共享**衍生素材。
- 该许可仅覆盖上游仓库与本项目补全 / 重绘的部分，**不代替原始立绘的授权**；原始形象的权利始终归 ZipZipPipe 所有。
- 上游仓库约定：原作者或原始著作权方若认为内容不妥，提 Issue 后会立即删除。本项目同样承诺：收到权利人异议后立即下架相关素材。

### 商标与非官方声明

Antigravity、Gemini 等相关名称和商标归其各自权利人所有。本项目与 Google / Antigravity 官方、ZipZipPipe 及 lmy414 均无隶属或背书关系，为独立的非官方粉丝二创作品。
