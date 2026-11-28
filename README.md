# Antigravity Pet

Gemini 娘桌面宠物 + Antigravity 状态指示器。角色停留在桌面角落，用表情、动作和本地台词反馈 Agent 的会话状态，也可以戳一戳、摸头或拎起来拖动。

> **非官方粉丝二创项目，与 Google / Antigravity 官方无关。** 本项目不隶属于 Google，也未获得其官方背书。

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

- **项目源码**：[MIT License](LICENSE)。
- **角色设定、立绘与精灵素材**：[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)，仅限非商业使用，使用时须署名，并以相同方式共享衍生素材。
- Antigravity、Gemini 等相关名称和商标归其各自权利人所有；本项目为独立的非官方粉丝二创作品。
