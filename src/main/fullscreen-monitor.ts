import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';

const WINDOWS_RESTART_DELAY_MS = 5_000;
const MAC_POLL_INTERVAL_MS = 2_500;
const MAC_POLL_TIMEOUT_MS = 1_500;

export function parseFullscreenLine(line: string): boolean | null {
  const trimmed = line.trim();
  if (trimmed === '1') return true;
  if (trimmed === '0') return false;
  return null;
}

export function buildWindowsMonitorScript(excludePid: number): string {
  return `
$code = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class AntigravityFullscreenProbe {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct MONITORINFO {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
  }

  [DllImport("user32.dll", SetLastError = true)] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("shcore.dll")] private static extern int SetProcessDpiAwareness(int awareness);
  [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
  [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
  [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int pquns);
  [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr hProcess);
  [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();

  public static void EnableDpiAwareness() {
    try {
      // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
      if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
    } catch { }
    try {
      // PROCESS_PER_MONITOR_DPI_AWARE = 2
      if (SetProcessDpiAwareness(2) == 0) return;
    } catch { }
    try {
      SetProcessDPIAware();
    } catch { }
  }

  private static bool IsShellWindow(string cls) {
    return cls == "Progman" ||
           cls == "WorkerW" ||
           cls == "Shell_TrayWnd" ||
           cls == "Shell_SecondaryTrayWnd" ||
           cls == "Windows.UI.Core.CoreWindow" ||
           cls == "EdgeUiInputTopWndClass" ||
           cls == "Shell_InputSwitchTopLevelWindow" ||
           cls == "MultitaskingViewFrame" ||
           cls == "ForegroundStaging" ||
           cls == "XamlExplorerHostIslandWindow" ||
           cls == "TaskListThumbnailWnd" ||
           cls == "ApplicationManager_DesktopShellWindow";
  }

  private static bool IsWindowFullscreen(IntPtr hwnd, uint excludePid) {
    if (hwnd == IntPtr.Zero || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return false;

    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    if (pid == 0 || pid == excludePid) return false;

    int cloaked = 0;
    if (DwmGetWindowAttribute(hwnd, 14 /* DWMWA_CLOAKED */, out cloaked, 4) == 0 && cloaked != 0) {
      return false;
    }

    int exStyle = GetWindowLong(hwnd, -20 /* GWL_EXSTYLE */);
    const int WS_EX_TOOLWINDOW = 0x00000080;
    const int WS_EX_TRANSPARENT = 0x00000020;
    const int WS_EX_NOACTIVATE = 0x08000000;
    if ((exStyle & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) != 0) {
      return false;
    }

    var cls = new StringBuilder(64);
    GetClassName(hwnd, cls, cls.Capacity);
    if (IsShellWindow(cls.ToString())) return false;

    IntPtr monitorHandle = MonitorFromWindow(hwnd, 2 /* MONITOR_DEFAULTTONEAREST */);
    if (monitorHandle == IntPtr.Zero) return false;

    var mi = new MONITORINFO();
    mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(monitorHandle, ref mi)) return false;

    RECT rect;
    if (DwmGetWindowAttribute(hwnd, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, out rect, Marshal.SizeOf(typeof(RECT))) != 0) {
      if (!GetWindowRect(hwnd, out rect)) return false;
    }

    bool coversMonitor = rect.Left <= mi.rcMonitor.Left + 1 &&
                         rect.Top <= mi.rcMonitor.Top + 1 &&
                         rect.Right >= mi.rcMonitor.Right - 1 &&
                         rect.Bottom >= mi.rcMonitor.Bottom - 1;
    if (!coversMonitor) return false;

    // Taskbar auto-hide on Windows often leaves a 1-2px trigger strip in rcWork.
    bool taskbarAutoHidden = Math.Abs(mi.rcWork.Left - mi.rcMonitor.Left) <= 4 &&
                             Math.Abs(mi.rcWork.Top - mi.rcMonitor.Top) <= 4 &&
                             Math.Abs(mi.rcWork.Right - mi.rcMonitor.Right) <= 4 &&
                             Math.Abs(mi.rcWork.Bottom - mi.rcMonitor.Bottom) <= 4;
    if (taskbarAutoHidden) {
      int style = GetWindowLong(hwnd, -16 /* GWL_STYLE */);
      const int WS_CAPTION = 0x00C00000;
      const int WS_THICKFRAME = 0x00040000;
      const int WS_SYSMENU = 0x00080000;
      const int WS_MAXIMIZE = 0x01000000;
      bool isMaximized = IsZoomed(hwnd) || (style & WS_MAXIMIZE) != 0;
      bool hasWindowChrome = (style & WS_THICKFRAME) != 0 ||
                             (style & WS_CAPTION) == WS_CAPTION ||
                             (style & WS_SYSMENU) != 0;
      if (isMaximized && hasWindowChrome) {
        return false;
      }
    }

    return true;
  }

  public static bool IsAnyAppFullscreen(uint excludePid) {
    int quns;
    if (SHQueryUserNotificationState(out quns) == 0) {
      // 3 = QUNS_RUNNING_D3D_FULL_SCREEN, 4 = QUNS_PRESENTATION_MODE
      if (quns == 3 || quns == 4) return true;
    }

    IntPtr fg = GetForegroundWindow();
    if (fg != IntPtr.Zero && IsWindowFullscreen(fg, excludePid)) {
      return true;
    }

    return false;
  }

  public static void TrimMemory() {
    GC.Collect();
    GC.WaitForPendingFinalizers();
    GC.Collect();
    EmptyWorkingSet(GetCurrentProcess());
  }
}
'@
Add-Type -TypeDefinition $code
[AntigravityFullscreenProbe]::EnableDpiAwareness()
[AntigravityFullscreenProbe]::TrimMemory()
$last = $null
while ($true) {
  $cur = [AntigravityFullscreenProbe]::IsAnyAppFullscreen(${excludePid})
  if ($cur -ne $last) {
    $last = $cur
    [Console]::Out.WriteLine($(if ($cur) { '1' } else { '0' }))
    [Console]::Out.Flush()
  }
  [System.Threading.Thread]::Sleep(1000)
}
`.trim();
}

function detectMacFullscreen(): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: boolean) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      execFile(
        'osascript',
        [
          '-e',
          'tell application "System Events" to get value of attribute "AXFullScreen" of front window of (first application process whose frontmost is true)'
        ],
        { timeout: MAC_POLL_TIMEOUT_MS },
        (error, stdout) => {
          if (error) {
            finish(false);
            return;
          }
          finish(stdout.trim().toLowerCase() === 'true');
        }
      );
    } catch {
      finish(false);
    }
  });
}

export class FullscreenMonitor {
  private child: ChildProcessWithoutNullStreams | null = null;
  private macTimer: NodeJS.Timeout | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private started = false;
  private fullscreen = false;
  private stdoutBuffer = '';
  private onChangeCb: ((fullscreen: boolean) => void) | null = null;
  private readonly excludePid: number;

  constructor(excludePid: number = process.pid) {
    this.excludePid = excludePid;
  }

  start(onChange: (fullscreen: boolean) => void): void {
    if (this.started) return;
    this.started = true;
    this.onChangeCb = onChange;

    if (process.platform === 'win32') {
      this.spawnWindowsProbe();
    } else if (process.platform === 'darwin') {
      this.startMacPoller();
    }
  }

  stop(): void {
    this.started = false;
    this.onChangeCb = null;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.macTimer) {
      clearInterval(this.macTimer);
      this.macTimer = null;
    }
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // ignore kill error
      }
      this.child = null;
    }
    this.stdoutBuffer = '';
  }

  isFullscreen(): boolean {
    return this.fullscreen;
  }

  private emitState(next: boolean): void {
    if (next === this.fullscreen) return;
    this.fullscreen = next;
    this.onChangeCb?.(next);
  }

  private spawnWindowsProbe(): void {
    if (!this.started || this.child) return;

    const script = buildWindowsMonitorScript(this.excludePid);
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      }
    );
    this.child = child;
    this.stdoutBuffer = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.stdoutBuffer += chunk;
      const lines = this.stdoutBuffer.split(/\r?\n/);
      this.stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const parsed = parseFullscreenLine(line);
        if (parsed !== null) {
          this.emitState(parsed);
        }
      }
    });

    child.on('error', () => {
      if (this.child === child) {
        this.child = null;
      }
      this.scheduleWindowsRestart();
    });

    child.on('exit', () => {
      if (this.child === child) {
        this.child = null;
      }
      this.scheduleWindowsRestart();
    });
  }

  private scheduleWindowsRestart(): void {
    if (!this.started || this.restartTimer) return;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.spawnWindowsProbe();
    }, WINDOWS_RESTART_DELAY_MS);
  }

  private startMacPoller(): void {
    let checking = false;
    const poll = async () => {
      if (!this.started || checking) return;
      checking = true;
      const next = await detectMacFullscreen();
      checking = false;
      if (this.started) {
        this.emitState(next);
      }
    };
    void poll();
    this.macTimer = setInterval(() => void poll(), MAC_POLL_INTERVAL_MS);
  }
}
