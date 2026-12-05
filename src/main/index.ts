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
  clampPetWindowPosition,
  computeGroundedWindowY,
  computePetWindowMetrics,
  isPetWindowWithinSafeArea,
  type PetWindowMetrics
} from '@shared/layout';
import {
  IPC_CHANNELS,
  type AnimationId,
  type AnimationManifest,
  type AppConfig,
  type BubbleMessage,
  type HookEventPayload,
  type IdleActionId,
  type PersonaGroup,
  type PetClipEventReport,
  type PetInteractionReport,
  type PetVisualSnapshot,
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
  parseAssetRequestUrl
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
  clipId?: AnimationId;
  sequence?: AnimationId[];
  bubbleGroup: PersonaGroup;
  idleAction?: IdleActionId;
}

const DEMO_ACTION_GROUPS: Array<DemoActionItem | 'separator'> = [
  { label: '待机 · 乖巧站立待机', clipId: '01_idle__stand_loop', bubbleGroup: 'idle' },
  { label: '睡眠 · 揉眼犯困入睡（末帧保持）', clipId: '02_sleep__01_doze_off', bubbleGroup: 'sleep' },
  { label: '醒来 · 醒来伸大懒腰', clipId: '02_sleep__02_wake_stretch', bubbleGroup: 'wake' },
  'separator',
  { label: '小动作 · 小猫踩奶', clipId: '03_action__cat_knead', bubbleGroup: 'idle_action' },
  { label: '小动作 · 乖巧偷偷瞄', clipId: '03_action__sneaky_peek', bubbleGroup: 'idle_action' },
  { label: '小动作 · 抱胸歪头好奇', clipId: '03_action__curious_tilt', bubbleGroup: 'idle_action' },
  { label: '小动作 · 元气惊喜加油', clipId: '03_action__excited_pump', bubbleGroup: 'celebrate' },
  { label: '小动作 · 两眼放光鼓掌', clipId: '03_action__sparkle_clap', bubbleGroup: 'celebrate_big' },
  { label: '小动作 · 擦汗松口气', clipId: '03_action__wipe_brow', bubbleGroup: 'idle_action' },
  { label: '小动作 · 抱臂歪头思索', clipId: '03_action__armfold_think', bubbleGroup: 'thinking' },
  { label: '小动作 · 搭手远眺张望', clipId: '03_action__visor_search', bubbleGroup: 'searching' },
  { label: '小动作 · 点头确认加油', clipId: '03_action__confirm_cheer', bubbleGroup: 'running' },
  'separator',
  { label: '情绪 · 挥手打招呼', clipId: '04_emote__wave_hello', bubbleGroup: 'greeting' },
  { label: '情绪 · 欢呼雀跃', clipId: '04_emote__cheer_jump', bubbleGroup: 'celebrate' },
  { label: '情绪 · 害羞开心撒娇', clipId: '04_emote__shy_sway', bubbleGroup: 'idle_action' },
  { label: '情绪 · 吓一跳回神', clipId: '04_emote__startled_jump', bubbleGroup: 'poked' },
  { label: '情绪 · 叉腰鼓腮跺脚', clipId: '04_emote__pout_stomp', bubbleGroup: 'angry' },
  { label: '情绪 · 慌张捂脸叹气', clipId: '04_emote__flustered_sigh', bubbleGroup: 'error' },
  { label: '情绪 · 招手落空委屈', clipId: '04_emote__call_then_droop', bubbleGroup: 'waiting_user_maybe' }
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

function computeWindowSize(
  config: AppConfig,
  manifest?: SpriteManifest,
  animManifest?: AnimationManifest | null
): PetWindowMetrics {
  return computePetWindowMetrics(config, manifest, animManifest);
}

let petWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let eventServer: EventServer | null = null;
let tickTimer: NodeJS.Timeout | null = null;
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
  win.setAlwaysOnTop(true, 'screen-saver', 1);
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

function resizePetWindow(
  win: BrowserWindow,
  width: number,
  height: number,
  configStore: ConfigStore
): void {
  const prev = win.getBounds();
  const display = screen.getDisplayMatching(prev);
  const rawPos = {
    x: Math.round(prev.x + (prev.width - width) / 2),
    y: Math.round(prev.y + (prev.height - height) / 2)
  };
  const nextPos = clampPetWindowPosition(rawPos, { width, height }, display.workArea, display.bounds);

  win.setResizable(true);
  win.setMinimumSize(1, 1);
  win.setBounds({ x: nextPos.x, y: nextPos.y, width, height }, false);
  win.setResizable(false);

  lastPetPosition = nextPos;
  configStore.update({
    displayPositions: { [String(display.id)]: nextPos }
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
    return clampPetWindowPosition(saved, { width, height }, primary.workArea, primary.bounds);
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
  let currentAnimManifest = assetLoader.loadAnimationManifest();
  let currentAnimations = assetLoader.resolveAllAnimations(currentAnimManifest).animations;
  let assetsRevision = 1;
  const persona = assetLoader.loadPersona();
  const initialConfig = configStore.get();
  syncAutoLaunch(initialConfig.autoLaunch);

  protocol.handle('pet-asset', (request) => {
    const parsed = parseAssetRequestUrl(request.url);
    if (!parsed) {
      return new Response('Bad Request', { status: 400 });
    }
    const resolved =
      parsed.collection === 'animations'
        ? assetLoader.resolveAnimationPath(parsed.fileName, parsed.source)
        : assetLoader.resolveSpritePath(parsed.fileName, parsed.source);
    if (!resolved || !fs.existsSync(resolved)) {
      return new Response('Not Found', { status: 404 });
    }
    return createSpriteAssetResponse(resolved, request);
  });

  stopAssetWatcher = assetLoader.watchSprites((update) => {
    currentManifest = update.manifest;
    currentAssets = update.assets;
    if (update.animationManifest !== undefined) {
      currentAnimManifest = update.animationManifest;
    }
    if (update.animations !== undefined) {
      currentAnimations = update.animations;
    }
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
    clipFallbackGraceMs: 2500,
    onIdleClip: () => {
      emitTrigger({ group: 'idle_action' });
    },
    onWake: () => {
      emitTrigger({ group: 'wake' });
    },
    onPokeSettled: (interaction) => {
      emitTrigger({ group: interaction });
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
    const winSize = computeWindowSize(cfg, currentManifest, currentAnimManifest);
    const startPos = lastPetPosition
      ? (() => {
          const d = screen.getDisplayMatching({
            x: lastPetPosition.x,
            y: lastPetPosition.y,
            width: winSize.width,
            height: winSize.height
          });
          return clampPetWindowPosition(lastPetPosition, winSize, d.workArea, d.bounds);
        })()
      : getInitialWindowPosition(cfg, winSize.width, winSize.height, winSize.groundOffsetFromBottom);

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
      if (emitGreeting) {
        hasEmittedGreeting = true;
        const greetSnap = stateMachine.triggerGreeting(Date.now());
        pushVisual(withProcessStatus(greetSnap));
        emitTrigger({ group: 'greeting', force: true });
      } else {
        pushVisual(withProcessStatus(stateMachine.getSnapshot()));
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
    const isVisibleOnAnyDisplay = displays.some(({ workArea, bounds: displayBounds }) =>
      isPetWindowWithinSafeArea(bounds, bounds, workArea, displayBounds)
    );
    if (isVisibleOnAnyDisplay) return;

    const targetDisplay = screen.getDisplayMatching(bounds) || screen.getPrimaryDisplay();
    const clamped = clampPetWindowPosition(
      bounds,
      bounds,
      targetDisplay.workArea,
      targetDisplay.bounds
    );
    petWindow.setPosition(clamped.x, clamped.y);
    lastPetPosition = clamped;
    configStore.update({ displayPositions: { [String(targetDisplay.id)]: clamped } });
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
          const snap = item.sequence
            ? stateMachine.setManualSequence(item.sequence, item.label)
            : stateMachine.setManualClip(item.clipId!, item.label);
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
      animationManifest: currentAnimManifest,
      animations: currentAnimations,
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
      if (!persist) {
        petWindow.setPosition(rx, ry);
        return;
      }
      const bounds = petWindow.getBounds();
      const display = screen.getDisplayMatching({
        x: rx,
        y: ry,
        width: bounds.width,
        height: bounds.height
      });
      const clamped = clampPetWindowPosition(
        { x: rx, y: ry },
        bounds,
        display.workArea,
        display.bounds
      );
      petWindow.setPosition(clamped.x, clamped.y);
      lastPetPosition = clamped;
      configStore.update({
        displayPositions: { [String(display.id)]: clamped }
      });
      enforcePetAlwaysOnTop(petWindow);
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
        }
      }
    },
    handleClipEvent: (report: PetClipEventReport) => {
      if (fullscreenPaused) return;
      const snap = stateMachine.handleClipEvent({ ...report, now: report.now ?? Date.now() });
      pushVisual(withProcessStatus(snap));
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
        const nextSize = computeWindowSize(next, currentManifest, currentAnimManifest);
        resizePetWindow(petWindow, nextSize.width, nextSize.height, configStore);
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

      const key = `${snapshot.state}|${snapshot.pose}|${snapshot.expr}|${snapshot.interaction ?? ''}|${snapshot.idleAction ?? ''}|${snapshot.clip?.clipId ?? ''}|${snapshot.clip?.instanceId ?? ''}|${snapshot.tooltipText}`;
      if (key !== lastVisualKey) {
        lastVisualKey = key;
        pushVisual(withProcessStatus(snapshot));
      }

      topmostGuardTick += 1;
      if (topmostGuardTick % 10 === 0 && !manuallyHidden) {
        enforcePetAlwaysOnTop(petWindow);
      }
    }, 200);
  };

  startTickLoop();

  const handleFullscreenChange = (fullscreen: boolean) => {
    if (fullscreen) {
      if (fullscreenPaused) return;
      fullscreenPaused = true;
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
  if (eventServer) void eventServer.stop();
});

app.on('window-all-closed', () => {
  // Keep tray running even when settings window closes
});
