import { execFile } from 'node:child_process';

const WINDOWS_FOCUS_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AntigravityWindowFocus {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
'@
$window = Get-Process | Where-Object {
  $_.MainWindowHandle -ne [IntPtr]::Zero -and
  ($_.ProcessName -match 'Antigravity' -or $_.MainWindowTitle -match 'Antigravity')
} | Sort-Object MainWindowHandle | Select-Object -First 1
if ($null -eq $window) { exit 1 }
[AntigravityWindowFocus]::ShowWindow($window.MainWindowHandle, 9) | Out-Null
if (-not [AntigravityWindowFocus]::SetForegroundWindow($window.MainWindowHandle)) { exit 2 }
exit 0
`.trim();

export function focusAntigravityWindow(): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (focused: boolean) => {
      if (settled) return;
      settled = true;
      resolve(focused);
    };

    try {
      if (process.platform === 'win32') {
        execFile(
          'powershell.exe',
          ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_FOCUS_SCRIPT],
          { timeout: 5_000, windowsHide: true },
          (error) => finish(!error)
        );
      } else if (process.platform === 'darwin') {
        execFile('osascript', ['-e', 'tell application "Antigravity" to activate'], { timeout: 2_000 }, (error) => {
          finish(!error);
        });
      } else {
        finish(false);
      }
    } catch {
      finish(false);
    }
  });
}
