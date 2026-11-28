import { execFile } from 'node:child_process';

const CHECK_INTERVAL_MS = 10_000;
const CHECK_TIMEOUT_MS = 2_000;

function detectAntigravity(): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (running: boolean) => {
      if (settled) return;
      settled = true;
      resolve(running);
    };

    try {
      if (process.platform === 'win32') {
        execFile(
          'tasklist',
          ['/FO', 'CSV', '/NH'],
          { timeout: CHECK_TIMEOUT_MS, windowsHide: true },
          (error, stdout) => {
            if (error) {
              finish(false);
              return;
            }
            const running = stdout
              .split(/\r?\n/)
              .some((line) => line.split(',')[0]?.replace(/^"|"$/g, '').toLowerCase().includes('antigravity'));
            finish(running);
          }
        );
      } else if (process.platform === 'darwin') {
        execFile('pgrep', ['-i', 'antigravity'], { timeout: CHECK_TIMEOUT_MS }, (error, stdout) => {
          finish(!error && stdout.trim().length > 0);
        });
      } else {
        finish(false);
      }
    } catch {
      finish(false);
    }
  });
}

export class ProcessMonitor {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private checking = false;
  private generation = 0;

  start(onChange: (running: boolean) => void): void {
    if (this.timer) return;
    const generation = ++this.generation;
    const check = async () => {
      if (this.checking || generation !== this.generation) return;
      this.checking = true;
      const running = await detectAntigravity();
      this.checking = false;
      if (generation !== this.generation || running === this.running) return;
      this.running = running;
      onChange(running);
    };

    void check();
    this.timer = setInterval(() => void check(), CHECK_INTERVAL_MS);
  }

  stop(): void {
    this.generation += 1;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  isRunning(): boolean {
    return this.running;
  }
}
