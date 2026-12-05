import type { PersonaData, PersonaLine, TimeSlot } from '@shared/types';
import type { LineContext, LineProvider, LineResult } from './line-provider';

export function getTimeSlot(date: Date): TimeSlot {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14) return 'noon';
  if (hour >= 14 && hour < 18) return 'afternoon';
  if (hour >= 18 && hour < 23) return 'evening';
  return 'late_night';
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec}秒`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`;
}

export function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface LocalLineProviderOptions {
  recentWindow?: number;
  rng?: () => number;
}

export class LocalLineProvider implements LineProvider {
  private persona: PersonaData;
  private recentWindow: number;
  private rng: () => number;
  private recentTexts: string[] = [];

  constructor(persona: PersonaData, options: LocalLineProviderOptions = {}) {
    this.persona = persona;
    this.recentWindow = options.recentWindow ?? 5;
    this.rng = options.rng ?? Math.random;
  }

  setPersona(persona: PersonaData): void {
    this.persona = persona;
    this.recentTexts = [];
  }

  getLine(ctx: LineContext): LineResult | null {
    return this.pickLine(ctx);
  }

  pickLine(ctx: LineContext): LineResult | null {
    const rawPool = this.persona.lines[ctx.group];
    if (!Array.isArray(rawPool) || rawPool.length === 0) {
      return null;
    }

    const nowDate = ctx.now ?? new Date();
    const slot = getTimeSlot(nowDate);

    let candidates = rawPool.slice();

    if (ctx.streamSafeMode) {
      candidates = candidates.filter((line) => line.safe && !line.text.includes('{tool}'));
    }

    if (ctx.durationMs === undefined) {
      const noDuration = candidates.filter((line) => !line.text.includes('{duration}'));
      if (noDuration.length > 0) {
        candidates = noDuration;
      }
    }

    if (ctx.clipId) {
      const clipFiltered = candidates.filter((line) => line.clip === ctx.clipId);
      if (clipFiltered.length > 0) {
        candidates = clipFiltered;
      }
    }

    if (ctx.group === 'idle') {
      const slotFiltered = candidates.filter((line) => !line.time || line.time === slot);
      if (slotFiltered.length > 0) {
        candidates = slotFiltered;
      }
    }

    if (candidates.length === 0) {
      return null;
    }

    const nonRecent = candidates.filter((line) => !this.recentTexts.includes(line.text));
    const pool = nonRecent.length > 0 ? nonRecent : candidates;

    const selected = this.weightedPick(pool, ctx.group === 'idle' ? slot : undefined);
    this.remember(selected.text);

    return {
      text: this.interpolate(selected.text, ctx, nowDate),
      expr: selected.expr,
      mode: selected.mode,
      safe: selected.safe
    };
  }

  private weightedPick(pool: PersonaLine[], activeSlot?: TimeSlot): PersonaLine {
    const weights = pool.map((line) => {
      const base = Math.max(0.1, line.weight ?? 1);
      if (activeSlot && line.time === activeSlot) {
        return base * 2;
      }
      return base;
    });

    const total = weights.reduce((sum, w) => sum + w, 0);
    let roll = this.rng() * total;
    for (let i = 0; i < pool.length; i++) {
      roll -= weights[i];
      if (roll <= 0) {
        return pool[i];
      }
    }
    return pool[pool.length - 1];
  }

  private interpolate(template: string, ctx: LineContext, nowDate: Date): string {
    const userName = (ctx.userRef || this.persona.meta.userRef || '主人').trim() || '主人';
    const toolLabel = ctx.streamSafeMode ? '工具' : (ctx.toolName || '工具');
    const durationLabel = formatDuration(ctx.durationMs ?? 0);
    const timeLabel = formatClock(nowDate);

    return template
      .replaceAll('{user}', userName)
      .replaceAll('{tool}', toolLabel)
      .replaceAll('{duration}', durationLabel)
      .replaceAll('{time}', timeLabel);
  }

  private remember(templateText: string): void {
    if (this.recentWindow <= 0) return;
    this.recentTexts.push(templateText);
    if (this.recentTexts.length > this.recentWindow) {
      this.recentTexts.splice(0, this.recentTexts.length - this.recentWindow);
    }
  }
}
