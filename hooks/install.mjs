#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_DIR_NAME = 'antigravity-pet';
const DEFAULT_PORT = 47821;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function getDefaultTargetDir() {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_DIR_NAME);
}

export function buildHookCommand({
  platform = process.platform,
  port = DEFAULT_PORT,
  stdoutJson = '{}'
} = {}) {
  const validPort = validatePort(port);
  const url = `http://127.0.0.1:${validPort}/events`;

  if (platform === 'win32') {
    return `curl.exe -s -m 0.3 --connect-timeout 0.15 -X POST -H "Content-Type: application/json" --data-binary @- ${url} >NUL 2>NUL & echo ${stdoutJson}`;
  }

  return `curl -s -m 0.3 --connect-timeout 0.15 -X POST -H "Content-Type: application/json" --data-binary @- ${url} >/dev/null 2>/dev/null; echo '${stdoutJson}'`;
}

export function buildHooksConfig({
  platform = process.platform,
  port = DEFAULT_PORT,
  pretoolDecision = 'empty'
} = {}) {
  const validPort = validatePort(port);
  if (pretoolDecision !== 'empty' && pretoolDecision !== 'allow') {
    throw new Error(`Invalid --pretool-decision "${pretoolDecision}". Expected "empty" or "allow".`);
  }

  const normalCommand = buildHookCommand({ platform, port: validPort, stdoutJson: '{}' });
  const pretoolStdout = pretoolDecision === 'allow' ? '{"decision":"allow"}' : '{}';
  const pretoolCommand = buildHookCommand({ platform, port: validPort, stdoutJson: pretoolStdout });

  const flatHandler = (command) => [{ type: 'command', command, timeout: 5 }];
  const groupedHandler = (command) => [{ matcher: '*', hooks: flatHandler(command) }];

  return {
    [PLUGIN_DIR_NAME]: {
      SessionStart: flatHandler(normalCommand),
      PreInvocation: flatHandler(normalCommand),
      PreToolUse: groupedHandler(pretoolCommand),
      PostToolUse: groupedHandler(normalCommand),
      PostInvocation: flatHandler(normalCommand),
      Stop: flatHandler(normalCommand)
    }
  };
}

function validatePort(port) {
  const num = Number(port);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`Invalid port "${port}". Expected integer between 1 and 65535.`);
  }
  return num;
}

function parseArgs(argv) {
  const opts = {
    action: 'install',
    target: getDefaultTargetDir(),
    port: DEFAULT_PORT,
    pretoolDecision: 'empty',
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--install') {
      opts.action = 'install';
    } else if (arg === '--uninstall') {
      opts.action = 'uninstall';
    } else if (arg === '--status') {
      opts.action = 'status';
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--target' && argv[i + 1]) {
      opts.target = path.resolve(argv[++i]);
    } else if (arg.startsWith('--target=')) {
      opts.target = path.resolve(arg.slice('--target='.length));
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = validatePort(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      opts.port = validatePort(arg.slice('--port='.length));
    } else if (arg === '--pretool-decision' && argv[i + 1]) {
      opts.pretoolDecision = argv[++i];
    } else if (arg.startsWith('--pretool-decision=')) {
      opts.pretoolDecision = arg.slice('--pretool-decision='.length);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  return opts;
}

function printHelp() {
  console.log(`Usage: node hooks/install.mjs [options]

Options:
  --install                      Install plugin.json & hooks.json (default)
  --uninstall                    Remove target plugin directory
  --status                       Show installation status and parsed config
  --target <dir>                 Override target directory (default: ~/.gemini/config/plugins/antigravity-pet)
  --port <number>                Event receiver port (default: 47821)
  --pretool-decision <empty|allow>  PreToolUse stdout mode (default: empty -> {})
  -h, --help                     Show help`);
}

function installPlugin({ target, port, pretoolDecision }) {
  const sourcePluginJson = path.join(__dirname, 'plugin.json');
  const pluginManifest = JSON.parse(fs.readFileSync(sourcePluginJson, 'utf8'));
  const hooksConfig = buildHooksConfig({ port, pretoolDecision });

  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(
    path.join(target, 'plugin.json'),
    JSON.stringify(pluginManifest, null, 2) + '\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(target, 'hooks.json'),
    JSON.stringify(hooksConfig, null, 2) + '\n',
    'utf8'
  );

  console.log(`[install] Installed "${PLUGIN_DIR_NAME}" to ${target}`);
  console.log(`[install] port=${port}, pretoolDecision=${pretoolDecision}`);
}

function uninstallPlugin({ target }) {
  const resolved = path.resolve(target);
  if (path.basename(resolved) !== PLUGIN_DIR_NAME) {
    throw new Error(`Refusing to remove "${resolved}": directory basename must be "${PLUGIN_DIR_NAME}".`);
  }
  if (!fs.existsSync(resolved)) {
    console.log(`[uninstall] Not installed at ${resolved}`);
    return;
  }
  fs.rmSync(resolved, { recursive: true, force: true });
  console.log(`[uninstall] Removed ${resolved}`);
}

function statusPlugin({ target }) {
  const resolved = path.resolve(target);
  const pluginFile = path.join(resolved, 'plugin.json');
  const hooksFile = path.join(resolved, 'hooks.json');
  const dirExists = fs.existsSync(resolved);
  const pluginExists = fs.existsSync(pluginFile);
  const hooksExists = fs.existsSync(hooksFile);

  let port = null;
  let pretoolDecision = null;
  let events = [];

  if (hooksExists) {
    const rawHooks = JSON.parse(fs.readFileSync(hooksFile, 'utf8'));
    const pluginHooks = rawHooks[PLUGIN_DIR_NAME] || {};
    events = Object.keys(pluginHooks);
    const sampleCmd =
      pluginHooks.SessionStart?.[0]?.command ||
      pluginHooks.PreToolUse?.[0]?.hooks?.[0]?.command ||
      '';
    const portMatch = sampleCmd.match(/http:\/\/127\.0\.0\.1:(\d+)\/events/);
    if (portMatch) port = Number(portMatch[1]);

    const preCmd = pluginHooks.PreToolUse?.[0]?.hooks?.[0]?.command || '';
    pretoolDecision = preCmd.includes('"decision":"allow"') ? 'allow' : 'empty';
  }

  console.log(
    JSON.stringify(
      {
        installed: dirExists && pluginExists && hooksExists,
        target: resolved,
        pluginJson: pluginExists,
        hooksJson: hooksExists,
        port,
        pretoolDecision,
        events
      },
      null,
      2
    )
  );
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.action === 'install') {
    installPlugin(opts);
  } else if (opts.action === 'uninstall') {
    uninstallPlugin(opts);
  } else if (opts.action === 'status') {
    statusPlugin(opts);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  try {
    main();
  } catch (err) {
    console.error(`[error] ${err.message}`);
    process.exit(1);
  }
}
