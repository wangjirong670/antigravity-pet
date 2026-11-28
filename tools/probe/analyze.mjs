#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function suggestCategory(toolName) {
  const n = toolName.toLowerCase();
  if (/ask|question|confirm|prompt|clarify/.test(n)) return 'waiting_user';
  if (/write|edit|replace|multi_replace|patch|create|delete|notebook/.test(n)) return 'coding';
  if (/run|command|exec|bash|shell|terminal|workflow/.test(n)) return 'running';
  if (/read|view|list|outline|stat|inspect|resource/.test(n)) return 'reading';
  if (/search|find|grep|rg|web|fetch|browse/.test(n)) return 'searching';
  return 'other';
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function collectJsonlFiles(targetPath) {
  if (!fs.existsSync(targetPath)) {
    return [];
  }
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return [targetPath];
  }
  if (stat.isDirectory()) {
    return fs
      .readdirSync(targetPath)
      .filter((name) => name.endsWith('.jsonl'))
      .sort()
      .map((name) => path.join(targetPath, name));
  }
  return [];
}

function main() {
  const inputArg = process.argv[2];
  const targetPath = inputArg ? path.resolve(inputArg) : path.join(REPO_ROOT, 'tools', 'probe-logs');
  const files = collectJsonlFiles(targetPath);

  if (files.length === 0) {
    console.log(`No .jsonl probe logs found at: ${targetPath}`);
    process.exit(0);
  }

  const records = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        records.push(JSON.parse(trimmed));
      } catch {
        // skip malformed line
      }
    }
  }

  if (records.length === 0) {
    console.log(`Found ${files.length} log file(s), but 0 valid event records.`);
    process.exit(0);
  }

  const sessions = new Set();
  const eventCounts = {};
  const eventKeys = {}; // eventName -> Set<string>
  const toolStats = {}; // name -> { preCount, postCount, errorCount, durations: [] }
  const stopMatrix = {}; // "reason | fullyIdle=..." -> count
  const openPreTools = new Map(); // id or fallback -> record
  const longCalls = [];
  let minTime = null;
  let maxTime = null;

  for (const rec of records) {
    if (rec.conversationId) sessions.add(rec.conversationId);
    if (rec.receivedAt) {
      if (!minTime || rec.receivedAt < minTime) minTime = rec.receivedAt;
      if (!maxTime || rec.receivedAt > maxTime) maxTime = rec.receivedAt;
    }

    const ev = rec.hookEventName || 'unknown';
    eventCounts[ev] = (eventCounts[ev] || 0) + 1;
    if (!eventKeys[ev]) eventKeys[ev] = new Set();
    if (Array.isArray(rec.topLevelKeys)) {
      for (const k of rec.topLevelKeys) eventKeys[ev].add(k);
    }

    const toolName = rec.toolCall?.name;
    const toolId = rec.toolCall?.id;

    if (ev === 'PreToolUse' && toolName) {
      if (!toolStats[toolName]) {
        toolStats[toolName] = { preCount: 0, postCount: 0, errorCount: 0, durations: [] };
      }
      toolStats[toolName].preCount += 1;
      const openKey = toolId || `${rec.conversationId || 'unknown'}::${toolName}::${rec.epochMs}`;
      openPreTools.set(openKey, rec);
    } else if (ev === 'PostToolUse') {
      const name = toolName || 'unknown';
      if (!toolStats[name]) {
        toolStats[name] = { preCount: 0, postCount: 0, errorCount: 0, durations: [] };
      }
      toolStats[name].postCount += 1;
      if (rec.error) toolStats[name].errorCount += 1;
      if (typeof rec.toolDurationMs === 'number') {
        toolStats[name].durations.push(rec.toolDurationMs);
        if (rec.toolDurationMs >= 5000) {
          longCalls.push({
            tool: name,
            durationMs: rec.toolDurationMs,
            conversationId: rec.conversationId,
            receivedAt: rec.receivedAt
          });
        }
      }
      if (toolId && openPreTools.has(toolId)) {
        openPreTools.delete(toolId);
      } else if (toolName) {
        const prefix = `${rec.conversationId || 'unknown'}::${toolName}::`;
        for (const k of openPreTools.keys()) {
          if (k.startsWith(prefix)) {
            openPreTools.delete(k);
            break;
          }
        }
      }
    } else if (ev === 'Stop') {
      const key = `${rec.terminationReason ?? 'UNKNOWN'} | fullyIdle=${rec.fullyIdle}`;
      stopMatrix[key] = (stopMatrix[key] || 0) + 1;
    }
  }

  console.log('=== M0 Probe Analysis ===');
  console.log(`Files: ${files.length} | Events: ${records.length} | Sessions: ${sessions.size}`);
  console.log(`Range: ${minTime || '-'} .. ${maxTime || '-'}`);

  console.log('\n[Events & Observed topLevelKeys]');
  for (const [ev, count] of Object.entries(eventCounts).sort((a, b) => b[1] - a[1])) {
    const keys = Array.from(eventKeys[ev] || []).sort().join(', ');
    console.log(`- ${ev}: ${count} | keys=[${keys}]`);
  }

  console.log('\n[Tool Calls]');
  const toolEntries = Object.entries(toolStats).sort(
    (a, b) => Math.max(b[1].preCount, b[1].postCount) - Math.max(a[1].preCount, a[1].postCount)
  );
  if (toolEntries.length === 0) {
    console.log('- (none)');
  } else {
    for (const [name, st] of toolEntries) {
      const sorted = [...st.durations].sort((a, b) => a - b);
      const timing =
        sorted.length > 0
          ? `min=${sorted[0]}ms p50=${percentile(sorted, 50)}ms p90=${percentile(sorted, 90)}ms max=${sorted[sorted.length - 1]}ms`
          : 'no-duration';
      console.log(
        `- ${name} [suggest=${suggestCategory(name)}]: pre=${st.preCount} post=${st.postCount} err=${st.errorCount} | ${timing}`
      );
    }
  }

  console.log('\n[Long Calls (>= 5000ms) & Unclosed PreToolUse]');
  if (longCalls.length === 0 && openPreTools.size === 0) {
    console.log('- (none)');
  } else {
    for (const lc of longCalls) {
      console.log(`- LONG ${lc.tool}: ${lc.durationMs}ms (conv=${String(lc.conversationId).slice(0, 8)}, at=${lc.receivedAt})`);
    }
    for (const [, rec] of openPreTools) {
      console.log(
        `- UNCLOSED PreToolUse ${rec.toolCall?.name}: (conv=${String(rec.conversationId).slice(0, 8)}, at=${rec.receivedAt})`
      );
    }
  }

  console.log('\n[Stop Reason x fullyIdle]');
  const stopEntries = Object.entries(stopMatrix);
  if (stopEntries.length === 0) {
    console.log('- (none)');
  } else {
    for (const [k, count] of stopEntries) {
      console.log(`- ${k}: ${count}`);
    }
  }
}

main();
