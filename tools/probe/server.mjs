#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function parseArgs(argv) {
  const opts = {
    port: 47821,
    host: '127.0.0.1',
    logDir: path.join(REPO_ROOT, 'tools', 'probe-logs'),
    raw: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      opts.port = Number(arg.slice('--port='.length));
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg.startsWith('--host=')) {
      opts.host = arg.slice('--host='.length);
    } else if (arg === '--log-dir' && argv[i + 1]) {
      opts.logDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--log-dir=')) {
      opts.logDir = path.resolve(arg.slice('--log-dir='.length));
    } else if (arg === '--raw') {
      opts.raw = true;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
    throw new Error(`Invalid port: ${opts.port}`);
  }
  return opts;
}

function getLocalDateStamp(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function formatTime(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function sanitizeRecord(payload, { epochMs, receivedAt, deltaMs, toolDurationMs, raw }) {
  const topLevelKeys = Object.keys(payload);
  const errorStr =
    payload.error !== undefined && payload.error !== null && payload.error !== ''
      ? String(payload.error).slice(0, 200)
      : undefined;

  let toolCall;
  if (payload.toolCall && typeof payload.toolCall === 'object') {
    const args = payload.toolCall.args;
    toolCall = {
      id: payload.toolCall.id ?? null,
      name: payload.toolCall.name ?? null,
      argKeys: args && typeof args === 'object' && !Array.isArray(args) ? Object.keys(args) : []
    };
  }

  const record = {
    receivedAt,
    epochMs,
    deltaMs,
    hookEventName: payload.hookEventName ?? null,
    conversationId: payload.conversationId ?? null,
    modelName: payload.modelName ?? null,
    stepIdx: payload.stepIdx ?? null,
    invocationNum: payload.invocationNum ?? null,
    initialNumSteps: payload.initialNumSteps ?? null,
    executionNum: payload.executionNum ?? null,
    terminationReason: payload.terminationReason ?? null,
    fullyIdle: payload.fullyIdle ?? null,
    continuationActive: payload.continuationActive ?? null,
    workspaceCount: Array.isArray(payload.workspacePaths) ? payload.workspacePaths.length : 0,
    lastUserInputLength: typeof payload.lastUserInput === 'string' ? payload.lastUserInput.length : 0,
    topLevelKeys
  };

  if (toolCall) record.toolCall = toolCall;
  if (toolDurationMs !== null && toolDurationMs !== undefined) record.toolDurationMs = toolDurationMs;
  if (errorStr !== undefined) record.error = errorStr;
  if (raw) record.rawPayload = payload;

  return record;
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('Payload too large'), { code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(res, statusCode, body) {
  const text = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(text);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(`Usage: node tools/probe/server.mjs [options]

Options:
  --port <number>   Listen port (default: 47821)
  --host <ip>       Listen host (default: 127.0.0.1)
  --log-dir <dir>   Output directory for jsonl logs (default: tools/probe-logs)
  --raw             Also write raw payload into jsonl (default: false, privacy sanitized)
  -h, --help        Show help`);
    return;
  }

  fs.mkdirSync(opts.logDir, { recursive: true });

  const startedAt = Date.now();
  let eventCount = 0;
  let currentLogFile = path.join(opts.logDir, `events-${getLocalDateStamp(new Date(startedAt))}.jsonl`);

  const sessions = new Map(); // conversationId -> lastEpochMs
  const pendingByToolId = new Map(); // toolCall.id -> { epochMs, convId, name }
  const pendingByConv = new Map(); // conversationId -> Array<{ id, name, epochMs }>

  const eventCounts = {};
  const toolStats = {}; // name -> { count, errorCount, durationsCount, totalMs, minMs, maxMs }
  const stopReasons = {};

  function getOrCreateToolStat(name) {
    if (!toolStats[name]) {
      toolStats[name] = {
        count: 0,
        errorCount: 0,
        durationsCount: 0,
        totalMs: 0,
        minMs: null,
        maxMs: null
      };
    }
    return toolStats[name];
  }

  function buildSummary() {
    const formattedTools = {};
    for (const [name, st] of Object.entries(toolStats)) {
      formattedTools[name] = {
        count: st.count,
        errorCount: st.errorCount,
        durationsCount: st.durationsCount,
        minMs: st.minMs,
        avgMs: st.durationsCount > 0 ? Math.round(st.totalMs / st.durationsCount) : null,
        maxMs: st.maxMs
      };
    }
    return {
      eventCount,
      sessions: sessions.size,
      eventCounts,
      toolStats: formattedTools,
      stopReasons
    };
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${opts.host}:${opts.port}`);

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        port: opts.port,
        eventCount,
        uptimeMs: Date.now() - startedAt,
        logFile: currentLogFile
      });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/summary') {
      sendJson(res, 200, buildSummary());
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/events') {
      let bodyText = '';
      try {
        bodyText = await readRequestBody(req, MAX_BODY_BYTES);
      } catch (err) {
        if (err.code === 'PAYLOAD_TOO_LARGE') {
          sendJson(res, 413, { ok: false, error: 'payload_too_large' });
          return;
        }
        sendJson(res, 400, { ok: false, error: 'read_error' });
        return;
      }

      let payload;
      try {
        payload = JSON.parse(bodyText);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('Root must be JSON object');
        }
      } catch {
        console.warn(`[probe] invalid_json rawBytes=${Buffer.byteLength(bodyText, 'utf8')}`);
        sendJson(res, 400, { ok: false, error: 'invalid_json', rawBytes: Buffer.byteLength(bodyText, 'utf8') });
        return;
      }

      const now = new Date();
      const epochMs = now.getTime();
      const receivedAt = now.toISOString();
      const convId = payload.conversationId ? String(payload.conversationId) : 'unknown';

      const prevEpoch = sessions.get(convId);
      const deltaMs = prevEpoch !== undefined ? epochMs - prevEpoch : null;
      sessions.set(convId, epochMs);

      const eventName = payload.hookEventName ? String(payload.hookEventName) : 'unknown';
      eventCounts[eventName] = (eventCounts[eventName] || 0) + 1;

      let toolDurationMs = null;
      const toolId = payload.toolCall?.id ? String(payload.toolCall.id) : null;
      const toolName = payload.toolCall?.name ? String(payload.toolCall.name) : null;

      if (eventName === 'PreToolUse' && toolName) {
        const entry = { id: toolId, name: toolName, epochMs, convId };
        if (toolId) pendingByToolId.set(toolId, entry);
        if (!pendingByConv.has(convId)) pendingByConv.set(convId, []);
        pendingByConv.get(convId).push(entry);
        const st = getOrCreateToolStat(toolName);
        st.count += 1;
      } else if (eventName === 'PostToolUse') {
        let startEntry = null;
        if (toolId && pendingByToolId.has(toolId)) {
          startEntry = pendingByToolId.get(toolId);
          pendingByToolId.delete(toolId);
          const list = pendingByConv.get(convId);
          if (list) {
            const idx = list.findIndex((item) => item.id === toolId);
            if (idx >= 0) list.splice(idx, 1);
          }
        } else {
          const list = pendingByConv.get(convId);
          if (list && list.length > 0) {
            let matchIdx = -1;
            if (toolName) {
              for (let i = list.length - 1; i >= 0; i--) {
                if (list[i].name === toolName) {
                  matchIdx = i;
                  break;
                }
              }
            }
            if (matchIdx === -1) matchIdx = list.length - 1;
            startEntry = list.splice(matchIdx, 1)[0];
            if (startEntry?.id) pendingByToolId.delete(startEntry.id);
          }
        }

        if (startEntry) {
          toolDurationMs = epochMs - startEntry.epochMs;
        }
        const statName = toolName || startEntry?.name || 'unknown';
        const st = getOrCreateToolStat(statName);
        if (!startEntry) st.count += 1;
        if (payload.error !== undefined && payload.error !== null && payload.error !== '') {
          st.errorCount += 1;
        }
        if (toolDurationMs !== null) {
          st.durationsCount += 1;
          st.totalMs += toolDurationMs;
          st.minMs = st.minMs === null ? toolDurationMs : Math.min(st.minMs, toolDurationMs);
          st.maxMs = st.maxMs === null ? toolDurationMs : Math.max(st.maxMs, toolDurationMs);
        }
      } else if (eventName === 'Stop') {
        const reason = payload.terminationReason ? String(payload.terminationReason) : 'UNKNOWN';
        stopReasons[reason] = (stopReasons[reason] || 0) + 1;
      }

      const record = sanitizeRecord(payload, {
        epochMs,
        receivedAt,
        deltaMs,
        toolDurationMs,
        raw: opts.raw
      });

      currentLogFile = path.join(opts.logDir, `events-${getLocalDateStamp(now)}.jsonl`);
      fs.appendFileSync(currentLogFile, JSON.stringify(record) + '\n', 'utf8');
      eventCount += 1;

      const deltaLabel = deltaMs === null ? '+0ms' : `+${deltaMs}ms`;
      const shortConv = convId.slice(0, 8);
      const extras = [];
      if (toolName) extras.push(`tool=${toolName}`);
      if (toolDurationMs !== null) extras.push(`dur=${toolDurationMs}ms`);
      if (record.terminationReason) extras.push(`reason=${record.terminationReason}`);
      if (record.fullyIdle !== null) extras.push(`idle=${record.fullyIdle}`);
      if (record.error) extras.push(`err=${JSON.stringify(record.error)}`);

      console.log(
        `[${formatTime(now)}] ${deltaLabel.padStart(7)} [${shortConv}] ${eventName}` +
          (extras.length ? ` | ${extras.join(' ')}` : '')
      );

      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not_found' });
  });

  function shutdown(signal) {
    console.log(`\n[probe] shutting down (${signal})...`);
    server.close(() => {
      console.log(`[probe] summary: ${JSON.stringify(buildSummary())}`);
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  server.listen(opts.port, opts.host, () => {
    console.log(`[probe] listening on http://${opts.host}:${opts.port} (raw=${opts.raw})`);
    console.log(`[probe] logging to ${opts.logDir}`);
  });
}

main();
