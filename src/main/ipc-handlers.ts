import { app, ipcMain, shell } from 'electron';
import {
  IPC_CHANNELS,
  type AppConfig,
  type PetClipEventReport,
  type PetInitialState,
  type PetInteractionReport
} from '@shared/types';
import { getHooksStatus, installHooksPlugin, uninstallHooksPlugin } from './hooks-manager';
import type { ConfigStore } from './config-store';

export interface IpcContext {
  configStore: ConfigStore;
  getInitialState: () => PetInitialState;
  getEventServerStatus: () => {
    listening: boolean;
    port: number;
    error: string | null;
    eventCount: number;
  };
  setIgnoreMouse: (ignore: boolean) => void;
  moveWindow: (x: number, y: number, persist: boolean) => void;
  handleInteraction: (report: PetInteractionReport) => void;
  handleClipEvent?: (report: PetClipEventReport) => void;
  onConfigChanged: (next: AppConfig, prev: AppConfig) => void;
  openSettingsWindow: () => void;
  openContextMenu: () => void;
}

export function registerIpcHandlers(ctx: IpcContext): void {
  ipcMain.handle(IPC_CHANNELS.PET_GET_INITIAL_STATE, () => {
    return ctx.getInitialState();
  });

  ipcMain.on(IPC_CHANNELS.PET_SET_IGNORE_MOUSE, (_event, ignore: boolean) => {
    ctx.setIgnoreMouse(Boolean(ignore));
  });

  ipcMain.on(
    IPC_CHANNELS.PET_MOVE_WINDOW,
    (_event, payload: { x: number; y: number; persist?: boolean }) => {
      if (payload && typeof payload.x === 'number' && typeof payload.y === 'number') {
        ctx.moveWindow(payload.x, payload.y, Boolean(payload.persist));
      }
    }
  );

  ipcMain.on(IPC_CHANNELS.PET_INTERACTION, (_event, report: PetInteractionReport) => {
    if (!report || !report.type) return;
    if (report.type === 'open_context_menu') {
      ctx.openContextMenu();
      return;
    }
    ctx.handleInteraction(report);
  });

  ipcMain.on(IPC_CHANNELS.PET_CLIP_EVENT, (_event, report: PetClipEventReport) => {
    if (!report || !report.type || !report.clipId) return;
    ctx.handleClipEvent?.(report);
  });

  ipcMain.handle(IPC_CHANNELS.CONFIG_GET, () => {
    return ctx.configStore.get();
  });

  ipcMain.handle(IPC_CHANNELS.CONFIG_UPDATE, (_event, patch: Partial<AppConfig>) => {
    const prev = ctx.configStore.get();
    const next = ctx.configStore.update(patch || {});
    ctx.onConfigChanged(next, prev);
    return next;
  });

  ipcMain.handle(IPC_CHANNELS.CONFIG_RESET, () => {
    const prev = ctx.configStore.get();
    const next = ctx.configStore.reset();
    ctx.onConfigChanged(next, prev);
    return next;
  });

  ipcMain.handle(IPC_CHANNELS.CONFIG_OPEN_DIR, async () => {
    await shell.openPath(app.getPath('userData'));
  });

  ipcMain.handle(IPC_CHANNELS.SETTINGS_OPEN, () => {
    ctx.openSettingsWindow();
  });

  const withServerStatus = (status: ReturnType<typeof getHooksStatus>) => {
    const srv = ctx.getEventServerStatus();
    return {
      ...status,
      serverListening: srv.listening,
      serverPort: srv.port,
      serverError: srv.error,
      receivedEvents: srv.eventCount
    };
  };

  ipcMain.handle(IPC_CHANNELS.HOOKS_STATUS, () => {
    return withServerStatus(getHooksStatus());
  });

  ipcMain.handle(IPC_CHANNELS.HOOKS_INSTALL, () => {
    const cfg = ctx.configStore.get();
    return withServerStatus(installHooksPlugin(cfg.port, cfg.pretoolDecision));
  });

  ipcMain.handle(IPC_CHANNELS.HOOKS_UNINSTALL, () => {
    return withServerStatus(uninstallHooksPlugin());
  });
}
