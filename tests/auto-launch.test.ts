import { execFileSync } from 'node:child_process';
import { app } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncAutoLaunch } from '@main/auto-launch';

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    setLoginItemSettings: vi.fn()
  }
}));

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn()
}));

describe('auto-launch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const mockApp = app as { isPackaged: boolean };
    mockApp.isPackaged = true;
    vi.mocked(execFileSync).mockImplementation(() => {
      throw new Error('not found');
    });
  });

  it.skipIf(process.platform !== 'win32')('registers the packaged executable instead of development Electron', () => {
    syncAutoLaunch(true);

    expect(app.setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      path: process.execPath,
      args: []
    });
  });

  it('does not register a startup entry in development', () => {
    const mockApp = app as { isPackaged: boolean };
    mockApp.isPackaged = false;

    syncAutoLaunch(true);

    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform !== 'win32')('removes only the legacy development Electron startup entry', () => {
    vi.mocked(execFileSync).mockReturnValueOnce(
      'electron.app.Electron    REG_SZ    "C:\\repo\\node_modules\\electron\\dist\\electron.exe"'
    ).mockReturnValueOnce('');

    syncAutoLaunch(true);

    expect(execFileSync).toHaveBeenCalledWith('reg.exe', [
      'delete',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
      '/v',
      'electron.app.Electron',
      '/f'
    ]);
  });

  it.skipIf(process.platform !== 'win32')('leaves unrelated Electron startup entries alone', () => {
    vi.mocked(execFileSync).mockReturnValueOnce(
      'electron.app.Electron    REG_SZ    "C:\\other-app\\Other.exe"'
    );

    syncAutoLaunch(true);

    expect(execFileSync).toHaveBeenCalledTimes(1);
  });
});
