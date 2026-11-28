import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HooksStatusInfo } from '@shared/types';

const PLUGIN_DIR_NAME = 'antigravity-pet';

export function getDefaultHooksTargetDir(): string {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_DIR_NAME);
}

function buildHookCommand(
  platform: NodeJS.Platform,
  port: number,
  stdoutJson: string
): string {
  const url = `http://127.0.0.1:${port}/events`;
  if (platform === 'win32') {
    return `curl.exe -s -m 0.3 --connect-timeout 0.15 -X POST -H "Content-Type: application/json" --data-binary @- ${url} >NUL 2>NUL & echo ${stdoutJson}`;
  }
  return `curl -s -m 0.3 --connect-timeout 0.15 -X POST -H "Content-Type: application/json" --data-binary @- ${url} >/dev/null 2>/dev/null; echo '${stdoutJson}'`;
}

export function buildPluginHooksJson(
  port: number,
  pretoolDecision: 'allow' | 'empty' = 'allow',
  platform: NodeJS.Platform = process.platform
): Record<string, unknown> {
  const normalCmd = buildHookCommand(platform, port, '{}');
  const pretoolStdout = pretoolDecision === 'allow' ? '{"decision":"allow"}' : '{}';
  const pretoolCmd = buildHookCommand(platform, port, pretoolStdout);

  const flat = (command: string) => [{ type: 'command', command, timeout: 5 }];
  const grouped = (command: string) => [{ matcher: '*', hooks: flat(command) }];

  return {
    [PLUGIN_DIR_NAME]: {
      SessionStart: flat(normalCmd),
      PreInvocation: flat(normalCmd),
      PreToolUse: grouped(pretoolCmd),
      PostToolUse: grouped(normalCmd),
      PostInvocation: flat(normalCmd),
      Stop: flat(normalCmd)
    }
  };
}

export function getHooksStatus(targetDir = getDefaultHooksTargetDir()): HooksStatusInfo {
  const resolved = path.resolve(targetDir);
  const pluginFile = path.join(resolved, 'plugin.json');
  const hooksFile = path.join(resolved, 'hooks.json');
  const pluginJson = fs.existsSync(pluginFile);
  const hooksJson = fs.existsSync(hooksFile);

  let port: number | null = null;
  let pretoolDecision: 'allow' | 'empty' | null = null;
  let events: string[] = [];

  if (hooksJson) {
    try {
      const parsed = JSON.parse(fs.readFileSync(hooksFile, 'utf8')) as Record<string, unknown>;
      const root = (parsed[PLUGIN_DIR_NAME] ?? {}) as Record<string, unknown>;
      events = Object.keys(root);
      const sessionArr = root.SessionStart as Array<{ command?: string }> | undefined;
      const preArr = root.PreToolUse as Array<{ hooks?: Array<{ command?: string }> }> | undefined;
      const sampleCmd = sessionArr?.[0]?.command || preArr?.[0]?.hooks?.[0]?.command || '';
      const portMatch = sampleCmd.match(/http:\/\/127\.0\.0\.1:(\d+)\/events/);
      if (portMatch) port = Number(portMatch[1]);
      const preCmd = preArr?.[0]?.hooks?.[0]?.command || '';
      pretoolDecision = preCmd.includes('"decision":"allow"') ? 'allow' : 'empty';
    } catch {
      // ignore malformed hooks.json
    }
  }

  return {
    installed: fs.existsSync(resolved) && pluginJson && hooksJson,
    target: resolved,
    pluginJson,
    hooksJson,
    port,
    pretoolDecision,
    events
  };
}

export function installHooksPlugin(
  port: number,
  pretoolDecision: 'allow' | 'empty' = 'allow',
  targetDir = getDefaultHooksTargetDir()
): HooksStatusInfo {
  const resolved = path.resolve(targetDir);
  fs.mkdirSync(resolved, { recursive: true });

  const pluginManifest = {
    name: PLUGIN_DIR_NAME,
    displayName: 'Antigravity Pet',
    description: 'Lifecycle hooks bridge for Gemini-chan desktop pet (Antigravity Pet).',
    version: '0.1.0'
  };

  const hooksConfig = buildPluginHooksJson(port, pretoolDecision);
  fs.writeFileSync(path.join(resolved, 'plugin.json'), JSON.stringify(pluginManifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(resolved, 'hooks.json'), JSON.stringify(hooksConfig, null, 2) + '\n', 'utf8');

  return getHooksStatus(resolved);
}

export function uninstallHooksPlugin(targetDir = getDefaultHooksTargetDir()): HooksStatusInfo {
  const resolved = path.resolve(targetDir);
  if (path.basename(resolved) === PLUGIN_DIR_NAME && fs.existsSync(resolved)) {
    fs.rmSync(resolved, { recursive: true, force: true });
  }
  return getHooksStatus(resolved);
}
