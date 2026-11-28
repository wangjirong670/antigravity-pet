import { DEFAULT_TIMINGS } from '@shared/constants';
import type { BubbleMessage, IdleActionId, PersonaGroup } from '@shared/types';
import type { LineProvider } from '@providers/line-provider';

export interface BubbleTrigger {
  group: PersonaGroup;
  toolName?: string;
  durationMs?: number;
  action?: IdleActionId;
  force?: boolean;
}

export interface BubbleSchedulerOptions {
  userRef: string;
  doNotDisturb: boolean;
  streamSafeMode: boolean;
  minGapMs?: number;
  sameToolCooldownMs?: number;
  rng?: () => number;
}

const PROBABILITY_BY_GROUP: Partial<Record<PersonaGroup, number>> = {
  thinking: 0.3,
  working: 0.5,
  coding: 0.5,
  running: 0.5,
  reading: 0.5,
  searching: 0.5
};

const HIGH_PRIORITY_GROUPS = new Set<PersonaGroup>([
  'waiting_user',
  'waiting_user_maybe',
  'error',
  'celebrate',
  'celebrate_big',
  'poked',
  'poked_many',
  'angry',
  'petted',
  'dragged',
  'wake',
  'greeting',
  'connected'
]);

const TOOL_GROUPS = new Set<PersonaGroup>(['working', 'coding', 'running', 'reading', 'searching']);

export function computeBubbleDurationMs(text: string): number {
  const len = text.length;
  return Math.min(8000, Math.max(2000, Math.round(2000 + len * 150)));
}

export class BubbleScheduler {
  private provider: LineProvider;
  private userRef: string;
  private doNotDisturb: boolean;
  private streamSafeMode: boolean;
  private minGapMs: number;
  private sameToolCooldownMs: number;
  private rng: () => number;

  private lastBubbleAt = -Infinity;
  private lastToolGroupAt = new Map<string, number>();
  private seq = 0;

  constructor(provider: LineProvider, options: BubbleSchedulerOptions) {
    this.provider = provider;
    this.userRef = options.userRef;
    this.doNotDisturb = options.doNotDisturb;
    this.streamSafeMode = options.streamSafeMode;
    this.minGapMs = options.minGapMs ?? DEFAULT_TIMINGS.bubbleMinGapMs;
    this.sameToolCooldownMs = options.sameToolCooldownMs ?? DEFAULT_TIMINGS.sameToolBubbleCooldownMs;
    this.rng = options.rng ?? Math.random;
  }

  updateSettings(options: { userRef?: string; doNotDisturb?: boolean; streamSafeMode?: boolean }): void {
    if (options.userRef !== undefined) this.userRef = options.userRef;
    if (options.doNotDisturb !== undefined) this.doNotDisturb = options.doNotDisturb;
    if (options.streamSafeMode !== undefined) this.streamSafeMode = options.streamSafeMode;
  }

  async maybeEmit(trigger: BubbleTrigger, now = Date.now()): Promise<BubbleMessage | null> {
    const isWaitingUrgent = trigger.group === 'waiting_user' || trigger.group === 'waiting_user_maybe';

    if (this.doNotDisturb && !isWaitingUrgent && !trigger.force) {
      return null;
    }

    const isHigh = HIGH_PRIORITY_GROUPS.has(trigger.group) || Boolean(trigger.force);
    if (!isHigh && now - this.lastBubbleAt < this.minGapMs) {
      return null;
    }

    if (TOOL_GROUPS.has(trigger.group)) {
      const toolKey = `${trigger.group}:${trigger.toolName || ''}`;
      const prevToolAt = this.lastToolGroupAt.get(toolKey);
      if (prevToolAt !== undefined && now - prevToolAt < this.sameToolCooldownMs) {
        return null;
      }
      this.lastToolGroupAt.set(toolKey, now);
    }

    const prob = trigger.force ? 1 : (PROBABILITY_BY_GROUP[trigger.group] ?? 1);
    if (prob < 1 && this.rng() > prob) {
      return null;
    }

    const line = await this.provider.getLine({
      group: trigger.group,
      userRef: this.userRef,
      toolName: trigger.toolName,
      durationMs: trigger.durationMs,
      action: trigger.action,
      now: new Date(now),
      streamSafeMode: this.streamSafeMode
    });

    if (!line) {
      return null;
    }

    this.lastBubbleAt = now;
    this.seq += 1;

    return {
      id: `bubble-${now}-${this.seq}`,
      text: line.text,
      durationMs: computeBubbleDurationMs(line.text),
      expr: line.expr,
      priority: isHigh ? 'high' : 'normal',
      createdAt: now
    };
  }
}
