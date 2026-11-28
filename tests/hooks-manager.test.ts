import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getHooksStatus, installHooksPlugin, uninstallHooksPlugin } from '@main/hooks-manager';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agpet-hooks-'));
  tempDirs.push(dir);
  return dir;
}

function createTargetDir(): string {
  return path.join(createTempDir(), 'plugins', 'antigravity-pet');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('hooks-manager', () => {
  it('reports an uninstalled plugin without creating files', () => {
    const target = createTargetDir();

    expect(getHooksStatus(target)).toEqual({
      installed: false,
      target: path.resolve(target),
      pluginJson: false,
      hooksJson: false,
      port: null,
      pretoolDecision: null,
      events: []
    });
    expect(fs.existsSync(target)).toBe(false);
  });

  it('installs and reads allow mode with the requested port', () => {
    const target = createTargetDir();

    const status = installHooksPlugin(48123, 'allow', target);

    expect(status.installed).toBe(true);
    expect(status.target).toBe(path.resolve(target));
    expect(status.pluginJson).toBe(true);
    expect(status.hooksJson).toBe(true);
    expect(status.port).toBe(48123);
    expect(status.pretoolDecision).toBe('allow');
    expect(status.events).toEqual([
      'SessionStart',
      'PreInvocation',
      'PreToolUse',
      'PostToolUse',
      'PostInvocation',
      'Stop'
    ]);
    expect(JSON.parse(fs.readFileSync(path.join(target, 'plugin.json'), 'utf8')).name).toBe('antigravity-pet');

    const hooks = JSON.parse(fs.readFileSync(path.join(target, 'hooks.json'), 'utf8'));
    const preToolCommand = hooks['antigravity-pet'].PreToolUse[0].hooks[0].command;
    expect(preToolCommand).toContain('http://127.0.0.1:48123/events');
    expect(preToolCommand).toContain('"decision":"allow"');
  });

  it('installs empty mode and preserves the existing allow default when the mode is omitted', () => {
    const target = createTargetDir();

    const status = installHooksPlugin(47821, 'empty', target);

    expect(status.installed).toBe(true);
    expect(status.pretoolDecision).toBe('empty');
    const hooks = JSON.parse(fs.readFileSync(path.join(target, 'hooks.json'), 'utf8'));
    expect(hooks['antigravity-pet'].PreToolUse[0].hooks[0].command).not.toContain('"decision":"allow"');

    expect(installHooksPlugin(47822, undefined, target).pretoolDecision).toBe('allow');
  });

  it('uninstalls only the plugin directory and reports the removed status', () => {
    const target = createTargetDir();
    const sibling = path.join(path.dirname(target), 'other-plugin');
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, 'plugin.json'), '{}', 'utf8');
    installHooksPlugin(47821, 'allow', target);

    const status = uninstallHooksPlugin(target);

    expect(status.installed).toBe(false);
    expect(status.pluginJson).toBe(false);
    expect(status.hooksJson).toBe(false);
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(path.join(sibling, 'plugin.json'))).toBe(true);
    expect(() => uninstallHooksPlugin(target)).not.toThrow();
  });

  it('refuses to delete a directory with an unexpected basename', () => {
    const target = path.join(createTempDir(), 'not-antigravity-pet');
    const marker = path.join(target, 'keep.txt');
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(marker, 'keep me', 'utf8');

    const status = uninstallHooksPlugin(target);

    expect(status.target).toBe(path.resolve(target));
    expect(status.installed).toBe(false);
    expect(fs.readFileSync(marker, 'utf8')).toBe('keep me');
  });

  it('keeps partial installations detectable when one manifest is missing', () => {
    const target = createTargetDir();
    installHooksPlugin(47821, 'allow', target);
    fs.rmSync(path.join(target, 'hooks.json'));

    const status = getHooksStatus(target);

    expect(status.installed).toBe(false);
    expect(status.pluginJson).toBe(true);
    expect(status.hooksJson).toBe(false);
  });
});
