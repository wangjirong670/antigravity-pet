import { describe, expect, it } from 'vitest';
import {
  FullscreenMonitor,
  buildWindowsMonitorScript,
  parseFullscreenLine
} from '@main/fullscreen-monitor';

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

  it('enables Per-Monitor DPI awareness and excludes maximized windows on Windows', () => {
    const script = buildWindowsMonitorScript(12345);
    expect(script).toContain('SetProcessDpiAwarenessContext');
    expect(script).toContain('EnableDpiAwareness');
    expect(script).toContain('IsZoomed');
    expect(script).toContain('IsAnyAppFullscreen(12345)');
    expect(script).not.toContain('EnumWindows');
  });
});
