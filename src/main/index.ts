import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  globalShortcut,
  nativeImage,
  protocol,
  screen
} from 'electron';
import { DEFAULT_TIMINGS } from '@shared/constants';
import {
  computeGroundedWindowY,
  computePetWindowMetrics,
  type PetWindowMetrics
} from '@shared/layout';
import {
  IPC_CHANNELS,
  type AppConfig,
  type BubbleMessage,
  type ExprId,
  type HookEventPayload,
  type IdleActionId,
  type PersonaGroup,
  type PetInteractionReport,
  type PetVisualSnapshot,
  type PoseId,
  type SpriteManifest
} from '@shared/types';
import { LocalLineProvider } from '@providers/local-line-provider';
import {
  compositeStatusBadgeBgra,
  getTrayBadgeColorForState,
  resolveAppIconPath,
  resolveIconsDir,
  resolveTrayIconPath,
  resolveWindowIconPath
} from './app-icons';
import {
  AssetLoader,
  createSpriteAssetResponse,
  parseSpriteAssetRequestUrl
} from './asset-loader';
import { syncAutoLaunch } from './auto-launch';
import { BubbleScheduler, type BubbleTrigger } from './bubble-scheduler';
import { ConfigStore } from './config-store';
import { EventServer } from './event-server';
import { FullscreenMonitor } from './fullscreen-monitor';
import { getHooksStatus, installHooksPlugin } from './hooks-manager';
import { registerIpcHandlers } from './ipc-handlers';
import { ProcessMonitor } from './process-monitor';
import { SessionAggregator } from './session-aggregator';
import { PetStateMachine } from './state-machine';
import { focusAntigravityWindow } from './window-focus';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'pet-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!fullscreenPaused && !manuallyHidden && petWindow && !petWindow.isDestroyed()) {
      petWindow.showInactive();
      enforcePetAlwaysOnTop(petWindow);
    }
  });
}

interface DemoActionItem {
  label: string;
  pose: PoseId;
  expr: ExprId;
  bubbleGroup: PersonaGroup;
  idleAction?: IdleActionId;
}

const DEMO_ACTION_GROUPS: Array<DemoActionItem | 'separator'> = [
  { label: '站立微笑', pose: 'idle', expr: 'smile', bubbleGroup: 'greeting' },
  { label: '鼓腮卖萌', pose: 'idle', expr: 'pout', bubbleGroup: 'poked_many' },
  { label: '害羞比心', pose: 'heart', expr: 'shy', bubbleGroup: 'petted' },
  { label: '得意叉腰', pose: 'smug', expr: 'smug', bubbleGroup: 'celebrate_big' },
  { label: '欢呼庆祝', pose: 'celebrate', expr: 'closed_smile', bubbleGroup: 'celebrate' },
  { label: '生气跺脚', pose: 'angry', expr: 'angry', bubbleGroup: 'angry' },
  { label: '慌张报错', pose: 'error', expr: 'panic', bubbleGroup: 'error' },
  { label: '被拎起', pose: 'dangle', expr: 'surprised', bubbleGroup: 'dragged' },
  'separator',
  { label: '伸懒腰', pose: 'stretch', expr: 'closed', bubbleGroup: 'idle_action', idleAction: 'stretch' },
  { label: '打哈欠', pose: 'yawn', expr: 'closed', bubbleGroup: 'idle_action', idleAction: 'yawn' },
  { label: '玩尾巴', pose: 'tail', expr: 'smile', bubbleGroup: 'idle_action', idleAction: 'tail' },
  { label: '抛接四角星', pose: 'star_toss', expr: 'smile', bubbleGroup: 'idle_action', idleAction: 'star_toss' },
  { label: '坐着晃腿', pose: 'sit', expr: 'calm', bubbleGroup: 'idle_action', idleAction: 'sit' },
  { label: '蜷缩睡觉', pose: 'sleep', expr: 'closed', bubbleGroup: 'sleep' },
  { label: '睡醒揉眼', pose: 'wake', expr: 'smile', bubbleGroup: 'wake' },
  'separator',
  { label: '认真思考', pose: 'thinking', expr: 'serious', bubbleGroup: 'thinking' },
  { label: '敲代码', pose: 'coding', expr: 'serious', bubbleGroup: 'coding' },
  { label: '跑命令', pose: 'running', expr: 'serious', bubbleGroup: 'running' },
  { label: '翻书读代码', pose: 'reading', expr: 'serious', bubbleGroup: 'reading' },
  { label: '放大镜搜索', pose: 'searching', expr: 'serious', bubbleGroup: 'searching' },
  { label: '挥手催你回来', pose: 'waiting_user', expr: 'surprised', bubbleGroup: 'waiting_user' }
];

function createFallbackStarIcon(colorRgb: [number, number, number]) {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  const [r, g, b] = colorRgb;
  const cx = 7.5;
  const cy = 7.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - cy);
      // Four-pointed star silhouette
      const starScore = Math.pow(dx / 7, 0.65) + Math.pow(dy / 7, 0.65);
      const idx = (y * size + x) * 4;
      if (starScore <= 1.0) {
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = 255;
      } else {
        buf[idx + 3] = 0;
      }
    }
  }

  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

interface TrayBaseIcon {
  image: Electron.NativeImage;
  bitmap: Buffer;
  width: number;
  height: number;
}

let cachedIconsDir: string | null = null;
let cachedWindowIconPath: string | null | undefined;
let cachedTrayBase: TrayBaseIcon | null | undefined;
const trayIconCache = new Map<string, Electron.NativeImage>();

function getIconsDir(): string {
  if (!cachedIconsDir) {
    cachedIconsDir = resolveIconsDir();
  }
  return cachedIconsDir;
}

function getWindowIconPath(): string | undefined {
  if (cachedWindowIconPath === undefined) {
    cachedWindowIconPath = resolveWindowIconPath(getIconsDir());
  }
  return cachedWindowIconPath ?? undefined;
}

function getTrayBaseIcon(): TrayBaseIcon | null {
  if (cachedTrayBase !== undefined) return cachedTrayBase;

  const trayPath = resolveTrayIconPath(getIconsDir());
  if (!trayPath) {
    cachedTrayBase = null;
    return null;
  }

  const image = nativeImage.createFromPath(trayPath);
  if (image.isEmpty()) {
    cachedTrayBase = null;
    return null;
  }

  const size = image.getSize();
  const bitmap = image.toBitmap();
  if (size.width <= 0 || size.height <= 0 || bitmap.length < size.width * size.height * 4) {
    cachedTrayBase = null;
    return null;
  }

  cachedTrayBase = { image, bitmap, width: size.width, height: size.height };
  return cachedTrayBase;
}

function createTrayIcon(badgeRgb: [number, number, number] | null): Electron.NativeImage {
  const key = badgeRgb ? badgeRgb.join(',') : 'base';
  const cached = trayIconCache.get(key);
  if (cached) return cached;

  const base = getTrayBaseIcon();
  let icon: Electron.NativeImage;
  if (base) {
    if (!badgeRgb) {
      icon = base.image;
    } else {
      const badged = compositeStatusBadgeBgra(base.bitmap, base.width, base.height, badgeRgb);
      icon = nativeImage.createFromBitmap(badged, { width: base.width, height: base.height });
    }
  } else {
    icon = createFallbackStarIcon(badgeRgb ?? DEFAULT_TRAY_COLOR);
  }

  trayIconCache.set(key, icon);
  return icon;
}

function computeWindowSize(config: AppConfig, manifest?: SpriteManifest): PetWindowMetrics {
  return computePetWindowMetrics(config, manifest);
}

let petWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let eventServer: EventServer | null = null;
let tickTimer: NodeJS.Timeout | null = null;
let gravityTimer: NodeJS.Timeout | null = null;
let fullscreenReleaseTimer: NodeJS.Timeout | null = null;
let stopAssetWatcher: (() => void) | null = null;
let nextIdleChatterAt = 0;
let lastTrayColorKey = '';
let trayBlinkTimer: NodeJS.Timeout | null = null;
let processMonitor: ProcessMonitor | null = null;
let fullscreenMonitor: FullscreenMonitor | null = null;
let removeDisplayListeners: (() => void) | null = null;
let fullscreenPaused = false;
let manuallyHidden = false;
let lastPetPosition: { x: number; y: number } | null = null;

const FULLSCREEN_RELEASE_DELAY_MS = 1500;
const FULLSCREEN_TRAY_TOOLTIP = 'Gemini娘 · 全屏应用运行中（已暂停释放内存）';

function enforcePetAlwaysOnTop(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  if (fullscreenPaused || manuallyHidden) return;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
}

const WAITING_TRAY_COLOR: [number, number, number] = [250, 204, 21];
const DEFAULT_TRAY_COLOR: [number, number, number] = [139, 92, 246];

function setTrayImage(badgeRgb: [number, number, number] | null): void {
  if (!tray || tray.isDestroyed()) return;
  const key = badgeRgb ? badgeRgb.join(',') : 'base';
  if (key === lastTrayColorKey) return;
  lastTrayColorKey = key;
  tray.setImage(createTrayIcon(badgeRgb));
}

function clearTrayBlink(): void {
  if (trayBlinkTimer) clearInterval(trayBlinkTimer);
  trayBlinkTimer = null;
}

function pushVisual(snapshot: PetVisualSnapshot): void {
  if (!fullscreenPaused && petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send(IPC_CHANNELS.PET_VISUAL_UPDATE, snapshot);
  }
  if (tray) {
    if (fullscreenPaused) {
      clearTrayBlink();
      setTrayImage(null);
      tray.setToolTip(FULLSCREEN_TRAY_TOOLTIP);
      return;
    }
    if (snapshot.state === 'waiting_user') {
      if (!trayBlinkTimer) {
        setTrayImage(WAITING_TRAY_COLOR);
        let showBadge = true;
        trayBlinkTimer = setInterval(() => {
          showBadge = !showBadge;
          setTrayImage(showBadge ? WAITING_TRAY_COLOR : null);
        }, 550);
      }
    } else {
      clearTrayBlink();
      setTrayImage(getTrayBadgeColorForState(snapshot.state));
    }
    tray.setToolTip(`Gemini娘 · ${snapshot.tooltipText}`);
  }
}

function pushBubble(bubble: BubbleMessage | null): void {
  if (fullscreenPaused || manuallyHidden) return;
  if (bubble && petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send(IPC_CHANNELS.PET_BUBBLE_SHOW, bubble);
  }
}

function snapWindowWithGravity(
  win: BrowserWindow,
  configStore: ConfigStore,
  groundOffsetFromBottom = 0
): void {
  if (gravityTimer) {
    clearInterval(gravityTimer);
    gravityTimer = null;
  }

  const bounds = win.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const workArea = display.workArea;
  const targetX = Math.min(
    Math.max(workArea.x, bounds.x),
    workArea.x + workArea.width - bounds.width
  );
  const targetY = computeGroundedWindowY(workArea, display.bounds, bounds.height, groundOffsetFromBottom);

  const startY = bounds.y;
  const deltaY = targetY - startY;
  if (Math.abs(deltaY) < 4) {
    win.setPosition(targetX, targetY);
    configStore.update({
      displayPositions: { [String(display.id)]: { x: targetX, y: targetY } }
    });
    enforcePetAlwaysOnTop(win);
    return;
  }

  const startTime = Date.now();
  const durationMs = 340;

  gravityTimer = setInterval(() => {
    if (win.isDestroyed()) {
      if (gravityTimer) clearInterval(gravityTimer);
      gravityTimer = null;
      return;
    }
    const elapsed = Date.now() - startTime;
    const t = Math.min(1, elapsed / durationMs);
    // Ease out with small bounce
    const ease =
      t < 0.75
        ? (t / 0.75) * (t / 0.75)
        : 1 - Math.sin(((t - 0.75) / 0.25) * Math.PI) * 0.08 * Math.sign(deltaY);
    const curY = Math.round(startY + deltaY * Math.min(1, ease));
    win.setPosition(targetX, curY);

    if (t >= 1) {
      if (gravityTimer) clearInterval(gravityTimer);
      gravityTimer = null;
      win.setPosition(targetX, targetY);
      configStore.update({
        displayPositions: { [String(display.id)]: { x: targetX, y: targetY } }
      });
      enforcePetAlwaysOnTop(win);
    }
  }, 16);
}

function resizePetWindow(
  win: BrowserWindow,
  width: number,
  height: number,
  configStore: ConfigStore,
  gravityEnabled: boolean,
  groundOffsetFromBottom = 0
): void {
  if (gravityTimer) {
    clearInterval(gravityTimer);
    gravityTimer = null;
  }
  const prev = win.getBounds();
  const display = screen.getDisplayMatching(prev);
  const wa = display.workArea;
  const nextX = Math.min(
    Math.max(wa.x, Math.round(prev.x + (prev.width - width) / 2)),
    wa.x + wa.width - width
  );
  const nextY = gravityEnabled
    ? computeGroundedWindowY(wa, display.bounds, height, groundOffsetFromBottom)
    : Math.min(Math.max(wa.y, Math.round(prev.y + prev.height - height)), display.bounds.y + display.bounds.height - height);

  win.setResizable(true);
  win.setMinimumSize(1, 1);
  win.setBounds({ x: nextX, y: nextY, width, height }, false);
  win.setResizable(false);

  configStore.update({
    displayPositions: { [String(display.id)]: { x: nextX, y: nextY } }
  });
  enforcePetAlwaysOnTop(win);
}

function createOrFocusSettingsWindow(): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }

  const windowIcon = getWindowIconPath();
  settingsWindow = new BrowserWindow({
    width: 700,
    height: 540,
    minWidth: 620,
    minHeight: 460,
    title: 'Gemini娘桌宠 · 设置',
    ...(windowIcon ? { icon: windowIcon } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void settingsWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}/settings/index.html`);
  } else {
    void settingsWindow.loadFile(path.join(__dirname, '../renderer/settings/index.html'));
  }

  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function getInitialWindowPosition(
  config: AppConfig,
  width: number,
  height: number,
  groundOffsetFromBottom = 0
): { x: number; y: number } {
  const primary = screen.getPrimaryDisplay();
  const saved = config.displayPositions[String(primary.id)];
  if (saved) {
    const wa = primary.workArea;
    if (
      saved.x >= wa.x - 40 &&
      saved.x <= wa.x + wa.width - 40 &&
      saved.y >= wa.y - 40 &&
      saved.y <= wa.y + wa.height - 40
    ) {
      return saved;
    }
  }
  const wa = primary.workArea;
  return {
    x: wa.x + wa.width - width - 24,
    y: computeGroundedWindowY(wa, primary.bounds, height, groundOffsetFromBottom)
  };
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) {
    return;
  }
  if (process.platform === 'darwin' && app.dock) {
    const dockIconPath = resolveAppIconPath(getIconsDir());
    if (dockIconPath) {
      app.dock.setIcon(dockIconPath);
    }
  }
  const userDataDir = app.getPath('userData');
  const configStore = new ConfigStore(path.join(userDataDir, 'config.json'));
  const assetLoader = new AssetLoader({ customDir: path.join(userDataDir, 'custom') });

  let currentManifest = assetLoader.loadManifest();
  let currentAssets = assetLoader.resolveAllSprites(currentManifest).assets;
  let assetsRevision = 1;
  const persona = assetLoader.loadPersona();
  const initialConfig = configStore.get();
  syncAutoLaunch(initialConfig.autoLaunch);

  protocol.handle('pet-asset', (request) => {
    const parsed = parseSpriteAssetRequestUrl(request.url);
    if (!parsed) {
      return new Response('Bad Request', { status: 400 });
    }
    const resolved = assetLoader.resolveSpritePath(parsed.fileName, parsed.source);
    if (!resolved || !fs.existsSync(resolved)) {
      return new Response('Not Found', { status: 404 });
    }
    return createSpriteAssetResponse(resolved, request);
  });

  stopAssetWatcher = assetLoader.watchSprites((update) => {
    currentManifest = update.manifest;
    currentAssets = update.assets;
    assetsRevision = update.revision;
    if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send(IPC_CHANNELS.PET_ASSETS_UPDATE, update);
    }
  });

  const lineProvider = new LocalLineProvider(persona);
  const aggregator = new SessionAggregator({
    waitingMaybeTimeoutMs: initialConfig.waitingMaybeTimeoutMs
  });
  const bubbleScheduler = new BubbleScheduler(lineProvider, {
    userRef: initialConfig.userRef,
    doNotDisturb: initialConfig.doNotDisturb,
    streamSafeMode: initialConfig.streamSafeMode
  });

  const emitTrigger = (trigger: BubbleTrigger, now = Date.now()) => {
    if (fullscreenPaused || manuallyHidden) return;
    void bubbleScheduler.maybeEmit(trigger, now).then(pushBubble);
  };

  const stateMachine = new PetStateMachine(Date.now(), {
    sleepAfterMs: initialConfig.sleepAfterMs,
    onIdleAction: (action) => {
      emitTrigger({ group: 'idle_action', action });
    },
    onWake: () => {
      emitTrigger({ group: 'wake' });
    }
  });

  const scheduleNextChatter = (now: number) => {
    const span = DEFAULT_TIMINGS.idleChatterMaxMs - DEFAULT_TIMINGS.idleChatterMinMs;
    nextIdleChatterAt = now + DEFAULT_TIMINGS.idleChatterMinMs + Math.round(Math.random() * span);
  };
  scheduleNextChatter(Date.now());

  let hasReceivedHookEvent = false;
  let antigravityRunning = false;
  const withProcessStatus = (snapshot: PetVisualSnapshot): PetVisualSnapshot => {
    if (hasReceivedHookEvent || (snapshot.state !== 'idle' && snapshot.state !== 'sleep')) return snapshot;
    return {
      ...snapshot,
      tooltipText: `待命中 · ${antigravityRunning ? 'Antigravity 运行中' : '未检测到 Antigravity'}`
    };
  };

  const handleHookEvent = (payload: HookEventPayload) => {
    hasReceivedHookEvent = true;
    const now = Date.now();
    const signal = aggregator.handleEvent(payload, now);
    const justConnected = aggregator.consumeJustConnected();
    stateMachine.notifyHookActivity(now);
    const snapshot = stateMachine.setAggregated(aggregator.getAggregated(configStore.get().streamSafeMode), now);
    pushVisual(snapshot);

    if (justConnected && signal?.type !== 'connected') {
      emitTrigger({ group: 'connected', force: true }, now);
    }

    if (!signal) return;
    if (signal.type === 'connected') {
      emitTrigger({ group: 'connected' }, now);
    } else if (signal.type === 'thinking') {
      emitTrigger({ group: 'thinking' }, now);
    } else if (signal.type === 'tool_started') {
      emitTrigger({ group: signal.state as PersonaGroup, toolName: signal.toolName }, now);
    } else if (signal.type === 'error') {
      emitTrigger({ group: 'error' }, now);
    } else if (signal.type === 'turn_done') {
      emitTrigger({ group: signal.state, durationMs: signal.durationMs }, now);
    }
  };

  const startEventServer = async (port: number) => {
    if (eventServer) {
      await eventServer.stop();
    }
    eventServer = new EventServer({
      port,
      onEvent: handleHookEvent,
      getStateSnapshot: () => stateMachine.getSnapshot()
    });
    try {
      await eventServer.start();
    } catch (err) {
      console.error(`[EventServer] Failed to listen on 127.0.0.1:${port}:`, err);
    }
  };

  await startEventServer(initialConfig.port);

  const petWindowIcon = getWindowIconPath();
  let hasEmittedGreeting = false;

  const createPetWindow = (emitGreeting: boolean) => {
    if (petWindow && !petWindow.isDestroyed()) return;
    const cfg = configStore.get();
    const winSize = computeWindowSize(cfg, currentManifest);
    const startPos =
      lastPetPosition ??
      getInitialWindowPosition(cfg, winSize.width, winSize.height, winSize.groundOffsetFromBottom);

    const win = new BrowserWindow({
      width: winSize.width,
      height: winSize.height,
      x: startPos.x,
      y: startPos.y,
      show: false,
      ...(petWindowIcon ? { icon: petWindowIcon } : {}),
      transparent: true,
      frame: false,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      resizable: false,
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    petWindow = win;
    if (process.platform === 'darwin') {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
    }
    win.setIgnoreMouseEvents(true, { forward: true });

    win.on('show', () => {
      enforcePetAlwaysOnTop(win);
    });
    win.on('blur', () => {
      enforcePetAlwaysOnTop(win);
    });
    win.on('closed', () => {
      if (petWindow === win) {
        petWindow = null;
      }
    });

    if (process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/pet/index.html`);
    } else {
      void win.loadFile(path.join(__dirname, '../renderer/pet/index.html'));
    }

    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      if (fullscreenPaused || manuallyHidden) {
        win.webContents.send(IPC_CHANNELS.PET_PAUSED_CHANGE, true);
        win.hide();
        return;
      }
      win.showInactive();
      enforcePetAlwaysOnTop(win);
    });

    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) return;
      if (fullscreenPaused || manuallyHidden) {
        win.webContents.send(IPC_CHANNELS.PET_PAUSED_CHANGE, true);
        win.hide();
        return;
      }
      enforcePetAlwaysOnTop(win);
      pushVisual(withProcessStatus(stateMachine.getSnapshot()));
      if (emitGreeting) {
        hasEmittedGreeting = true;
        emitTrigger({ group: 'greeting', force: true });
      }
    });
  };

  const releasePetWindowMemory = () => {
    if (!petWindow || petWindow.isDestroyed()) {
      petWindow = null;
      return;
    }
    try {
      const bounds = petWindow.getBounds();
      lastPetPosition = { x: bounds.x, y: bounds.y };
      const display = screen.getDisplayMatching(bounds);
      configStore.update({
        displayPositions: { [String(display.id)]: { x: bounds.x, y: bounds.y } }
      });
    } catch {
      // ignore bounds read error
    }
    petWindow.destroy();
    petWindow = null;
  };

  createPetWindow(true);

  const calibrateWindowToDisplay = () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const bounds = petWindow.getBounds();
    const displays = screen.getAllDisplays();
    const isOnScreen = displays.some(({ workArea }) =>
      bounds.x >= workArea.x &&
      bounds.y >= workArea.y &&
      bounds.x + bounds.width <= workArea.x + workArea.width &&
      bounds.y + bounds.height <= workArea.y + workArea.height
    );
    if (isOnScreen) return;

    if (gravityTimer) {
      clearInterval(gravityTimer);
      gravityTimer = null;
    }
    const primary = screen.getPrimaryDisplay();
    const { workArea } = primary;
    const x = Math.max(workArea.x, workArea.x + workArea.width - bounds.width);
    const y = workArea.y + workArea.height - bounds.height;
    petWindow.setPosition(x, y);
    configStore.update({ displayPositions: { [String(primary.id)]: { x, y } } });
    enforcePetAlwaysOnTop(petWindow);
  };

  screen.on('display-removed', calibrateWindowToDisplay);
  screen.on('display-metrics-changed', calibrateWindowToDisplay);
  removeDisplayListeners = () => {
    screen.removeListener('display-removed', calibrateWindowToDisplay);
    screen.removeListener('display-metrics-changed', calibrateWindowToDisplay);
  };

  const setPetVisibility = (visible: boolean) => {
    manuallyHidden = !visible;
    if (visible) {
      if (fullscreenPaused) {
        tray?.setContextMenu(buildTrayMenu());
        return;
      }
      if (!petWindow || petWindow.isDestroyed()) {
        createPetWindow(!hasEmittedGreeting);
      } else {
        petWindow.webContents.send(IPC_CHANNELS.PET_PAUSED_CHANGE, false);
        petWindow.showInactive();
        enforcePetAlwaysOnTop(petWindow);
        pushVisual(withProcessStatus(stateMachine.getSnapshot()));
      }
    } else if (petWindow && !petWindow.isDestroyed()) {
      petWindow.webContents.send(IPC_CHANNELS.PET_PAUSED_CHANGE, true);
      petWindow.hide();
    }
    tray?.setContextMenu(buildTrayMenu());
  };

  const buildTrayMenu = () => {
    const cfg = configStore.get();
    const demoSubmenu: Electron.MenuItemConstructorOptions[] = DEMO_ACTION_GROUPS.map((item) => {
      if (item === 'separator') {
        return { type: 'separator' };
      }
      return {
        label: item.label,
        click: () => {
          if (fullscreenPaused) return;
          const snap = stateMachine.setManualPose(item.pose, item.expr, item.label);
          pushVisual(snap);
          emitTrigger({ group: item.bubbleGroup, action: item.idleAction, force: true });
        }
      };
    });

    const template: Electron.MenuItemConstructorOptions[] = [];
    if (fullscreenPaused) {
      template.push({ label: '全屏应用运行中 · 已暂停释放内存', enabled: false }, { type: 'separator' });
    }
    template.push(
      {
        label: manuallyHidden ? '显示 Gemini娘' : '隐藏 Gemini娘',
        click: () => setPetVisibility(manuallyHidden)
      },
      {
        label: '切回 Antigravity',
        click: () => {
          void focusAntigravityWindow().then((focused) => {
            if (!focused) {
              pushBubble({
                id: `focus-miss-${Date.now()}`,
                text: '没找到运行中的 Antigravity 窗口哦',
                durationMs: 3200,
                priority: 'high',
                createdAt: Date.now()
              });
            }
          });
        }
      },
      {
        label: '展示动作',
        enabled: !fullscreenPaused,
        submenu: demoSubmenu
      },
      { type: 'separator' },
      {
        label: '免打扰模式',
        type: 'checkbox',
        checked: cfg.doNotDisturb,
        click: (item) => {
          const updated = configStore.update({ doNotDisturb: item.checked });
          bubbleScheduler.updateSettings({ doNotDisturb: updated.doNotDisturb });
        }
      },
      {
        label: '直播安全模式',
        type: 'checkbox',
        checked: cfg.streamSafeMode,
        click: (item) => {
          const updated = configStore.update({ streamSafeMode: item.checked });
          bubbleScheduler.updateSettings({ streamSafeMode: updated.streamSafeMode });
        }
      },
      { type: 'separator' },
      {
        label: '打开设置',
        click: () => createOrFocusSettingsWindow()
      },
      {
        label: '退出桌宠',
        click: () => app.quit()
      }
    );

    return Menu.buildFromTemplate(template);
  };

  tray = new Tray(createTrayIcon(getTrayBadgeColorForState('idle')));
  tray.setToolTip('Gemini娘 · 待命中');
  tray.setContextMenu(buildTrayMenu());
  tray.on('double-click', () => {
    setPetVisibility(manuallyHidden);
  });

  const startProcessMonitor = () => {
    if (!processMonitor) {
      processMonitor = new ProcessMonitor();
    }
    processMonitor.start((running) => {
      antigravityRunning = running;
      if (!hasReceivedHookEvent && !fullscreenPaused) {
        pushVisual(withProcessStatus(stateMachine.getSnapshot()));
      }
    });
  };
  startProcessMonitor();

  registerIpcHandlers({
    configStore,
    getInitialState: () => ({
      config: configStore.get(),
      visual: withProcessStatus(stateMachine.getSnapshot()),
      manifest: currentManifest,
      assets: currentAssets,
      assetsRevision
    }),
    getEventServerStatus: () =>
      eventServer?.getStatus() ?? {
        listening: false,
        port: configStore.get().port,
        error: '服务尚未初始化',
        eventCount: 0
      },
    setIgnoreMouse: (ignore) => {
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.setIgnoreMouseEvents(ignore, { forward: true });
      }
    },
    moveWindow: (x, y, persist) => {
      if (!petWindow || petWindow.isDestroyed()) return;
      const rx = Math.round(x);
      const ry = Math.round(y);
      petWindow.setPosition(rx, ry);
      if (persist) {
        const display = screen.getDisplayMatching(petWindow.getBounds());
        configStore.update({
          displayPositions: { [String(display.id)]: { x: rx, y: ry } }
        });
      }
    },
    handleInteraction: async (report: PetInteractionReport) => {
      const now = report.now ?? Date.now();
      if (report.type === 'double_click') {
        const focused = await focusAntigravityWindow();
        if (!focused) createOrFocusSettingsWindow();
        return;
      }
      if (
        report.type === 'poke' ||
        report.type === 'pet' ||
        report.type === 'drag_start' ||
        report.type === 'drag_end'
      ) {
        const res = stateMachine.handleInteraction(report.type, now);
        pushVisual(res.snapshot);
        if (res.interaction) {
          emitTrigger({ group: res.interaction }, now);
        } else if (report.type === 'drag_end' && configStore.get().gravityEnabled && petWindow && !petWindow.isDestroyed()) {
          const metrics = computeWindowSize(configStore.get(), currentManifest);
          snapWindowWithGravity(petWindow, configStore, metrics.groundOffsetFromBottom);
        }
      }
    },
    onConfigChanged: (next, prev) => {
      bubbleScheduler.updateSettings({
        userRef: next.userRef,
        doNotDisturb: next.doNotDisturb,
        streamSafeMode: next.streamSafeMode
      });
      aggregator.updateTimings({ waitingMaybeTimeoutMs: next.waitingMaybeTimeoutMs });
      stateMachine.updateConfig({ sleepAfterMs: next.sleepAfterMs });

      if (next.autoLaunch !== prev.autoLaunch) {
        syncAutoLaunch(next.autoLaunch);
      }
      if (next.port !== prev.port) {
        void startEventServer(next.port);
        if (getHooksStatus().installed) {
          installHooksPlugin(next.port, next.pretoolDecision);
        }
      }
      if ((next.sizePreset !== prev.sizePreset || next.scale !== prev.scale) && petWindow && !petWindow.isDestroyed()) {
        const nextSize = computeWindowSize(next, currentManifest);
        resizePetWindow(
          petWindow,
          nextSize.width,
          nextSize.height,
          configStore,
          next.gravityEnabled,
          nextSize.groundOffsetFromBottom
        );
      }
      tray?.setContextMenu(buildTrayMenu());
      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send(IPC_CHANNELS.CONFIG_UPDATE, next);
      }
    },
    openSettingsWindow: () => createOrFocusSettingsWindow(),
    openContextMenu: () => {
      // Tray host window owns the native popup: global click-outside dismissal
      // without touching the pet window's focusable/skipTaskbar state.
      if (tray) {
        tray.popUpContextMenu(buildTrayMenu());
      } else if (petWindow && !petWindow.isDestroyed()) {
        buildTrayMenu().popup({ window: petWindow });
      }
    }
  });

  globalShortcut.register('CommandOrControl+Alt+G', () => {
    setPetVisibility(manuallyHidden);
  });

  let lastVisualKey = '';
  let topmostGuardTick = 0;

  const stopTickLoop = () => {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  const startTickLoop = () => {
    if (tickTimer) return;
    tickTimer = setInterval(() => {
      if (fullscreenPaused) return;
      const now = Date.now();
      const signals = aggregator.tick(now);
      const agg = aggregator.getAggregated(configStore.get().streamSafeMode);
      stateMachine.setAggregated(agg, now);
      const snapshot = stateMachine.tick(now);

      for (const sig of signals) {
        if (sig.type === 'waiting_user_maybe') {
          emitTrigger({ group: 'waiting_user_maybe', toolName: sig.toolName }, now);
        }
      }

      if (snapshot.state === 'idle' && !snapshot.idleAction && !snapshot.interaction && now >= nextIdleChatterAt) {
        scheduleNextChatter(now);
        emitTrigger({ group: 'idle' }, now);
      }

      const key = `${snapshot.state}|${snapshot.pose}|${snapshot.expr}|${snapshot.interaction ?? ''}|${snapshot.idleAction ?? ''}|${snapshot.tooltipText}`;
      if (key !== lastVisualKey) {
        lastVisualKey = key;
        pushVisual(withProcessStatus(snapshot));
      }

      topmostGuardTick += 1;
      if (topmostGuardTick % 2 === 0 && !manuallyHidden) {
        enforcePetAlwaysOnTop(petWindow);
      }
    }, 1000);
  };

  startTickLoop();

  const handleFullscreenChange = (fullscreen: boolean) => {
    if (fullscreen) {
      if (fullscreenPaused) return;
      fullscreenPaused = true;
      if (gravityTimer) {
        clearInterval(gravityTimer);
        gravityTimer = null;
      }
      clearTrayBlink();
      stopTickLoop();
      processMonitor?.stop();

      if (petWindow && !petWindow.isDestroyed()) {
        petWindow.webContents.send(IPC_CHANNELS.PET_PAUSED_CHANGE, true);
        petWindow.hide();
      }
      setTrayImage(null);
      tray?.setToolTip(FULLSCREEN_TRAY_TOOLTIP);
      tray?.setContextMenu(buildTrayMenu());

      if (fullscreenReleaseTimer) clearTimeout(fullscreenReleaseTimer);
      fullscreenReleaseTimer = setTimeout(() => {
        fullscreenReleaseTimer = null;
        if (fullscreenPaused) {
          releasePetWindowMemory();
        }
      }, FULLSCREEN_RELEASE_DELAY_MS);
      return;
    }

    if (fullscreenReleaseTimer) {
      clearTimeout(fullscreenReleaseTimer);
      fullscreenReleaseTimer = null;
    }
    if (!fullscreenPaused) return;
    fullscreenPaused = false;
    lastVisualKey = '';
    lastTrayColorKey = '';

    startProcessMonitor();
    startTickLoop();

    if (!manuallyHidden) {
      if (!petWindow || petWindow.isDestroyed()) {
        createPetWindow(!hasEmittedGreeting);
      } else {
        petWindow.webContents.send(IPC_CHANNELS.PET_PAUSED_CHANGE, false);
        petWindow.showInactive();
        enforcePetAlwaysOnTop(petWindow);
      }
    }
    pushVisual(withProcessStatus(stateMachine.getSnapshot()));
    tray?.setContextMenu(buildTrayMenu());
  };

  fullscreenMonitor = new FullscreenMonitor(process.pid);
  fullscreenMonitor.start(handleFullscreenChange);
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  fullscreenMonitor?.stop();
  fullscreenMonitor = null;
  processMonitor?.stop();
  processMonitor = null;
  removeDisplayListeners?.();
  removeDisplayListeners = null;
  stopAssetWatcher?.();
  stopAssetWatcher = null;
  clearTrayBlink();
  if (fullscreenReleaseTimer) clearTimeout(fullscreenReleaseTimer);
  fullscreenReleaseTimer = null;
  if (tickTimer) clearInterval(tickTimer);
  if (gravityTimer) clearInterval(gravityTimer);
  if (eventServer) void eventServer.stop();
});

app.on('window-all-closed', () => {
  // Keep tray running even when settings window closes
});
