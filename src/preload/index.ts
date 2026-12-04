import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type AppConfig,
  type BubbleMessage,
  type HooksStatusInfo,
  type PetAssetsUpdate,
  type PetClipEventReport,
  type PetInitialState,
  type PetInteractionReport,
  type PetVisualSnapshot
} from '@shared/types';

const petApi = {
  getInitialState: (): Promise<PetInitialState> => ipcRenderer.invoke(IPC_CHANNELS.PET_GET_INITIAL_STATE),
  setIgnoreMouseEvents: (ignore: boolean): void =>
    ipcRenderer.send(IPC_CHANNELS.PET_SET_IGNORE_MOUSE, ignore),
  moveWindow: (x: number, y: number, persist = false): void =>
    ipcRenderer.send(IPC_CHANNELS.PET_MOVE_WINDOW, { x, y, persist }),
  reportInteraction: (report: PetInteractionReport): void =>
    ipcRenderer.send(IPC_CHANNELS.PET_INTERACTION, report),
  reportClipEvent: (report: PetClipEventReport): void =>
    ipcRenderer.send(IPC_CHANNELS.PET_CLIP_EVENT, report),
  onVisualUpdate: (cb: (snapshot: PetVisualSnapshot) => void): (() => void) => {
    const listener = (_event: unknown, data: PetVisualSnapshot) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.PET_VISUAL_UPDATE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PET_VISUAL_UPDATE, listener);
  },
  onBubbleShow: (cb: (bubble: BubbleMessage) => void): (() => void) => {
    const listener = (_event: unknown, data: BubbleMessage) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.PET_BUBBLE_SHOW, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PET_BUBBLE_SHOW, listener);
  },
  onPausedChange: (cb: (paused: boolean) => void): (() => void) => {
    const listener = (_event: unknown, paused: boolean) => cb(Boolean(paused));
    ipcRenderer.on(IPC_CHANNELS.PET_PAUSED_CHANGE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PET_PAUSED_CHANGE, listener);
  },
  onAssetsUpdate: (cb: (update: PetAssetsUpdate) => void): (() => void) => {
    const listener = (_event: unknown, data: PetAssetsUpdate) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.PET_ASSETS_UPDATE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.PET_ASSETS_UPDATE, listener);
  },
  onConfigUpdate: (cb: (config: AppConfig) => void): (() => void) => {
    const listener = (_event: unknown, data: AppConfig) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.CONFIG_UPDATE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.CONFIG_UPDATE, listener);
  },
  getConfig: (): Promise<AppConfig> => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_GET),
  updateConfig: (patch: Partial<AppConfig>): Promise<AppConfig> =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_UPDATE, patch),
  resetConfig: (): Promise<AppConfig> => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_RESET),
  openConfigDir: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.CONFIG_OPEN_DIR),
  openSettings: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_OPEN),
  getHooksStatus: (): Promise<HooksStatusInfo> => ipcRenderer.invoke(IPC_CHANNELS.HOOKS_STATUS),
  installHooks: (): Promise<HooksStatusInfo> => ipcRenderer.invoke(IPC_CHANNELS.HOOKS_INSTALL),
  uninstallHooks: (): Promise<HooksStatusInfo> => ipcRenderer.invoke(IPC_CHANNELS.HOOKS_UNINSTALL)
};

contextBridge.exposeInMainWorld('petApi', petApi);
export type PetBridgeApi = typeof petApi;
