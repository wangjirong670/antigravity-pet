import { describe, expect, it } from 'vitest';
import { FullscreenMonitor, parseFullscreenLine } from '@main/fullscreen-monitor';

describe('fullscreen-monitor', () => {
  it('parses probe stdout lines strictly', () => {
    expect(parseFullscreenLine('1')).toBe(true);
    expect(parseFullscreenLine(' 1\r\n')).toBe(true);
    expect(parseFullscreenLine('0')).toBe(false);
    expect(parseFullscreenLine('0\n')).toBe(false);
    expect(parseFullscreenLine('')).toBeNull();
    expect(parseFullscreenLine('unknown')).toBeNull();
  });

  it('starts in non-fullscreen state and stops cleanly', () => {
    const monitor = new FullscreenMonitor(process.pid);
    expect(monitor.isFullscreen()).toBe(false);
    monitor.stop();
    expect(monitor.isFullscreen()).toBe(false);
  });
});
