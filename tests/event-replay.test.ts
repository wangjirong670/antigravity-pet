import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigStore } from '@main/config-store';
import { EventServer } from '@main/event-server';
import { SessionAggregator } from '@main/session-aggregator';
import { PetStateMachine } from '@main/state-machine';
import type { HookEventPayload } from '@shared/types';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('EventServer replay & ConfigStore', () => {
  it('replays a real Antigravity hook sequence through EventServer -> StateMachine', async () => {
    const agg = new SessionAggregator();
    const sm = new PetStateMachine(1000);
    const observedStates: string[] = [];

    const srv = new EventServer({
      port: 0,
      onEvent: (payload: HookEventPayload) => {
        agg.handleEvent(payload, Date.now());
        const snap = sm.setAggregated(agg.getAggregated(false), Date.now());
        observedStates.push(snap.state);
      },
      getStateSnapshot: () => sm.getSnapshot()
    });

    const addr = await srv.start();
    const baseUrl = `http://${addr.host}:${addr.port}`;

    try {
      const sequence: HookEventPayload[] = [
        { hookEventName: 'SessionStart', conversationId: 'conv-e2e' },
        { hookEventName: 'PreInvocation', conversationId: 'conv-e2e', invocationNum: 0 },
        {
          hookEventName: 'PreToolUse',
          conversationId: 'conv-e2e',
          toolCall: { id: 'c1', name: 'read_file' }
        },
        {
          hookEventName: 'PostToolUse',
          conversationId: 'conv-e2e',
          toolCall: { id: 'c1', name: 'read_file' }
        },
        {
          hookEventName: 'PreToolUse',
          conversationId: 'conv-e2e',
          toolCall: { id: 'c2', name: 'run_command' }
        },
        {
          hookEventName: 'PostToolUse',
          conversationId: 'conv-e2e',
          toolCall: { id: 'c2', name: 'run_command' },
          error: 'exit status 1'
        },
        {
          hookEventName: 'Stop',
          conversationId: 'conv-e2e',
          terminationReason: 'NO_TOOL_CALL',
          fullyIdle: true
        }
      ];

      for (const ev of sequence) {
        const res = await fetch(`${baseUrl}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ev)
        });
        expect(res.status).toBe(200);
      }

      const health = (await (await fetch(`${baseUrl}/health`)).json()) as { ok: boolean; eventCount: number };
      expect(health.ok).toBe(true);
      expect(health.eventCount).toBe(sequence.length);
      expect(observedStates).toEqual([
        'idle',
        'thinking',
        'reading',
        'thinking',
        'running',
        'error',
        'celebrate'
      ]);
    } finally {
      await srv.stop();
    }
  });

  it('recovers corrupted config.json by backing it up to .bak', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agpet-cfg-'));
    tempDirs.push(dir);
    const cfgPath = path.join(dir, 'config.json');
    fs.writeFileSync(cfgPath, '{ invalid json !!!', 'utf8');

    const store = new ConfigStore(cfgPath);
    expect(store.get().userRef).toBe('主人');

    const files = fs.readdirSync(dir);
    expect(files.some((f) => f.startsWith('config.json.bak.'))).toBe(true);

    const updated = store.update({ userRef: '荣影wjr', port: 48000 });
    expect(updated.userRef).toBe('荣影wjr');
    expect(updated.port).toBe(48000);
  });
});
