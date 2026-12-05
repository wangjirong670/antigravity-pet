import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IDLE_ANIMATION_POOL } from '@shared/constants';
import { LocalLineProvider, formatDuration } from '@providers/local-line-provider';
import { BubbleScheduler, computeBubbleDurationMs } from '@main/bubble-scheduler';
import type { PersonaData, PersonaGroup } from '@shared/types';

const personaPath = path.resolve(__dirname, '../character/persona.json');
const persona = JSON.parse(fs.readFileSync(personaPath, 'utf8')) as PersonaData;

describe('LocalLineProvider & BubbleScheduler', () => {
  it('picks lines and interpolates variables across all 19 active persona groups', () => {
    const provider = new LocalLineProvider(persona, { rng: () => 0.1 });
    const groups = Object.keys(persona.lines) as PersonaGroup[];
    expect(groups.length).toBe(19);

    for (const group of groups) {
      const res = provider.pickLine({
        group,
        userRef: '荣影wjr',
        toolName: 'edit_file',
        durationMs: 75_000,
        clipId: group === 'idle_action' ? '03_action__cat_knead' : undefined,
        now: new Date(2026, 10, 29, 23, 45),
        streamSafeMode: false
      });
      expect(res).not.toBeNull();
      expect(res!.text).not.toContain('{user}');
      expect(res!.text).not.toContain('{tool}');
      expect(res!.text).not.toContain('{duration}');
      expect(res!.text).not.toContain('{time}');
    }

    expect(formatDuration(12_000)).toBe('12秒');
    expect(formatDuration(125_000)).toBe('2分5秒');
  });

  it('matches dedicated clip lines for every clip in IDLE_ANIMATION_POOL', () => {
    const provider = new LocalLineProvider(persona, { rng: () => 0.2 });
    const idlePool = persona.lines.idle_action;

    for (const clipId of IDLE_ANIMATION_POOL) {
      const matchingLines = idlePool.filter((line) => line.clip === clipId);
      expect(matchingLines.length).toBeGreaterThanOrEqual(3);

      const picked = provider.pickLine({
        group: 'idle_action',
        clipId,
        userRef: '荣影wjr',
        streamSafeMode: false
      });
      expect(picked).not.toBeNull();
      const matchedTexts = matchingLines.map((l) => l.text.replaceAll('{user}', '荣影wjr'));
      expect(matchedTexts).toContain(picked!.text);
    }
  });

  it('avoids {duration} templates when durationMs is omitted (manual demo playback)', () => {
    const provider = new LocalLineProvider(persona, { rng: () => 0.99 });
    for (let i = 0; i < 20; i++) {
      const res = provider.pickLine({
        group: 'celebrate_big',
        userRef: '主人',
        streamSafeMode: false
      });
      expect(res).not.toBeNull();
      expect(res!.text).not.toContain('1秒');
    }
  });

  it('never leaks {tool} or unsafe lines when streamSafeMode is enabled', () => {
    const provider = new LocalLineProvider(persona);
    for (let i = 0; i < 60; i++) {
      const res = provider.pickLine({
        group: 'working',
        userRef: '主人',
        toolName: 'secret_internal_tool',
        streamSafeMode: true
      });
      expect(res).not.toBeNull();
      expect(res!.safe).toBe(true);
      expect(res!.text).not.toContain('secret_internal_tool');
    }
  });

  it('enforces BubbleScheduler cooldown, DoNotDisturb bypass for waiting_user, and duration bounds', async () => {
    const provider = new LocalLineProvider(persona, { rng: () => 0.1 });
    const scheduler = new BubbleScheduler(provider, {
      userRef: '主人',
      doNotDisturb: false,
      streamSafeMode: false,
      minGapMs: 8000,
      rng: () => 0.0
    });

    const b1 = await scheduler.maybeEmit({ group: 'idle' }, 10_000);
    expect(b1).not.toBeNull();
    expect(b1!.durationMs).toBeGreaterThanOrEqual(2000);
    expect(b1!.durationMs).toBeLessThanOrEqual(8000);

    // Normal group blocked inside 8s window
    const b2 = await scheduler.maybeEmit({ group: 'idle' }, 14_000);
    expect(b2).toBeNull();

    // High priority waiting_user bypasses cooldown & doNotDisturb
    scheduler.updateSettings({ doNotDisturb: true });
    const b3 = await scheduler.maybeEmit({ group: 'thinking' }, 20_000);
    expect(b3).toBeNull();

    const b4 = await scheduler.maybeEmit({ group: 'waiting_user' }, 20_100);
    expect(b4).not.toBeNull();

    expect(computeBubbleDurationMs('短')).toBe(2150);
    expect(computeBubbleDurationMs('一'.repeat(45))).toBe(8000);
  });
});
