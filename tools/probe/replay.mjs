#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const opts = {
    demo: false,
    file: null,
    port: 47821,
    host: '127.0.0.1',
    delay: 50,
    speed: 1,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--demo') {
      opts.demo = true;
    } else if (arg === '--file' && argv[i + 1]) {
      opts.file = path.resolve(argv[++i]);
    } else if (arg.startsWith('--file=')) {
      opts.file = path.resolve(arg.slice('--file='.length));
    } else if (arg === '--port' && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      opts.port = Number(arg.slice('--port='.length));
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      opts.host = arg.slice('--host='.length);
    } else if (arg === '--delay' && argv[i + 1]) {
      opts.delay = Number(argv[++i]);
    } else if (arg.startsWith('--delay=')) {
      opts.delay = Number(arg.slice('--delay='.length));
    } else if (arg === '--speed' && argv[i + 1]) {
      opts.speed = Number(argv[++i]);
    } else if (arg.startsWith('--speed=')) {
      opts.speed = Number(arg.slice('--speed='.length));
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return opts;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildDemoEvents() {
  const convId = 'demo-conv-0001-antigravity-pet';
  const common = {
    conversationId: convId,
    workspacePaths: ['c:\\Users\\24402\\Antigravity\\antigravity-pet'],
    modelName: 'gemini-4-neon',
    lastUserInput: '请帮我跑一下测试',
    cwd: 'c:\\Users\\24402\\Antigravity\\antigravity-pet'
  };

  return [
    { ...common, hookEventName: 'SessionStart' },
    { ...common, hookEventName: 'PreInvocation', invocationNum: 1, initialNumSteps: 1 },
    {
      ...common,
      hookEventName: 'PreToolUse',
      stepIdx: 2,
      toolCall: { id: 'toolu_demo_1', name: 'read_file', args: { Path: 'package.json' } }
    },
    {
      ...common,
      hookEventName: 'PostToolUse',
      stepIdx: 2,
      toolCall: { id: 'toolu_demo_1', name: 'read_file', args: { Path: 'package.json' } }
    },
    {
      ...common,
      hookEventName: 'PreToolUse',
      stepIdx: 3,
      toolCall: { id: 'toolu_demo_2', name: 'edit_file', args: { Path: 'src/index.ts' } }
    },
    {
      ...common,
      hookEventName: 'PostToolUse',
      stepIdx: 3,
      toolCall: { id: 'toolu_demo_2', name: 'edit_file', args: { Path: 'src/index.ts' } }
    },
    {
      ...common,
      hookEventName: 'PreToolUse',
      stepIdx: 4,
      toolCall: { id: 'toolu_demo_3', name: 'run_command', args: { CommandLine: 'npm test' } }
    },
    {
      ...common,
      hookEventName: 'PostToolUse',
      stepIdx: 4,
      toolCall: { id: 'toolu_demo_3', name: 'run_command', args: { CommandLine: 'npm test' } },
      error: 'exit status 1'
    },
    { ...common, hookEventName: 'PostInvocation', invocationNum: 1, initialNumSteps: 5 },
    {
      ...common,
      hookEventName: 'Stop',
      executionNum: 1,
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false
    }
  ];
}

async function postEvent(url, event) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event)
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`POST ${url} failed (${res.status}): ${text}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.demo && !opts.file)) {
    console.log(`Usage: node tools/probe/replay.mjs (--demo | --file <path.jsonl>) [options]

Options:
  --demo              Replay built-in 10-event lifecycle sequence
  --file <path>       Replay recorded jsonl file
  --port <number>     Target port (default: 47821)
  --host <ip>         Target host (default: 127.0.0.1)
  --delay <ms>        Fixed delay between demo events (default: 50)
  --speed <factor>    Speed multiplier when replaying --file (default: 1)`);
    return;
  }

  const url = `http://${opts.host}:${opts.port}/events`;

  if (opts.demo) {
    const events = buildDemoEvents();
    for (let i = 0; i < events.length; i++) {
      await postEvent(url, events[i]);
      if (i < events.length - 1 && opts.delay > 0) {
        await sleep(opts.delay);
      }
    }
    console.log(`[replay] Sent ${events.length} demo events to ${url}`);
    return;
  }

  const lines = fs
    .readFileSync(opts.file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const events = lines.map((line) => JSON.parse(line));

  let prevEpoch = null;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (i > 0) {
      let waitMs = opts.delay;
      if (typeof ev.epochMs === 'number' && typeof prevEpoch === 'number') {
        waitMs = Math.max(0, Math.round((ev.epochMs - prevEpoch) / Math.max(0.01, opts.speed)));
      }
      if (waitMs > 0) await sleep(Math.min(waitMs, 5000));
    }
    prevEpoch = typeof ev.epochMs === 'number' ? ev.epochMs : prevEpoch;
    await postEvent(url, ev);
  }
  console.log(`[replay] Replayed ${events.length} events from ${opts.file} to ${url}`);
}

main().catch((err) => {
  console.error(`[replay] error: ${err.message}`);
  process.exit(1);
});
