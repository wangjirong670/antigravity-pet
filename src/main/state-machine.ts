import { DEFAULT_TIMINGS, IDLE_ACTIONS } from '@shared/constants';
import type {
  ExprId,
  IdleActionId,
  InteractionState,
  PetState,
  PetVisualSnapshot,
  PoseId
} from '@shared/types';
import type { AggregatedResult } from './session-aggregator';

export interface StateMachineOptions {
  sleepAfterMs?: number;
  wakeMs?: number;
  idleActionMinMs?: number;
  idleActionMaxMs?: number;
  idleActionDurationMs?: number;
  interactionOverrideMs?: number;
  pokeComboResetMs?: number;
  rng?: () => number;
  onIdleAction?: (action: IdleActionId) => void;
  onWake?: () => void;
}

const STATE_VISUAL: Record<PetState, { pose: PoseId; expr: ExprId }> = {
  idle: { pose: 'idle', expr: 'smile' },
  wake: { pose: 'wake', expr: 'smile' },
  sleep: { pose: 'sleep', expr: 'closed' },
  thinking: { pose: 'thinking', expr: 'serious' },
  coding: { pose: 'coding', expr: 'serious' },
  running: { pose: 'running', expr: 'serious' },
  reading: { pose: 'reading', expr: 'serious' },
  searching: { pose: 'searching', expr: 'serious' },
  working: { pose: 'coding', expr: 'serious' },
  waiting_user: { pose: 'waiting_user', expr: 'surprised' },
  waiting_user_maybe: { pose: 'waiting_user', expr: 'aggrieved' },
  celebrate: { pose: 'celebrate', expr: 'closed_smile' },
  celebrate_big: { pose: 'smug', expr: 'smug' },
  error: { pose: 'error', expr: 'panic' }
};

const IDLE_ACTION_VISUAL: Record<IdleActionId, { pose: PoseId; expr: ExprId }> = {
  stretch: { pose: 'stretch', expr: 'closed' },
  yawn: { pose: 'yawn', expr: 'closed' },
  tail: { pose: 'tail', expr: 'smile' },
  star_toss: { pose: 'star_toss', expr: 'smile' },
  sit: { pose: 'sit', expr: 'calm' }
};

export class PetStateMachine {
  private sleepAfterMs: number;
  private wakeMs: number;
  private idleActionMinMs: number;
  private idleActionMaxMs: number;
  private idleActionDurationMs: number;
  private interactionOverrideMs: number;
  private pokeComboResetMs: number;
  private rng: () => number;
  private onIdleAction?: (action: IdleActionId) => void;
  private onWake?: () => void;

  private lastActivityAt: number;
  private isSleeping = false;
  private wakeUntil = 0;

  private activeIdleAction?: IdleActionId;
  private idleActionUntil = 0;
  private lastIdleAction?: IdleActionId;
  private nextIdleActionAt: number;
  private preSleepYawned = false;

  private isDragging = false;
  private activeInteraction?: InteractionState;
  private interactionUntil = 0;
  private pokeCount = 0;
  private lastPokeAt = 0;

  private lastAggregated: AggregatedResult = {
    state: 'idle',
    isConnected: false,
    activeSessionCount: 0,
    tooltipText: '待命中 · 等待连接'
  };

  private manualOverride: { pose: PoseId; expr: ExprId; label: string; until: number } | null = null;

  private snapshot: PetVisualSnapshot;

  constructor(now = Date.now(), options: StateMachineOptions = {}) {
    this.sleepAfterMs = options.sleepAfterMs ?? DEFAULT_TIMINGS.sleepAfterMs;
    this.wakeMs = options.wakeMs ?? DEFAULT_TIMINGS.wakeMs;
    this.idleActionMinMs = options.idleActionMinMs ?? DEFAULT_TIMINGS.idleActionMinMs;
    this.idleActionMaxMs = options.idleActionMaxMs ?? DEFAULT_TIMINGS.idleActionMaxMs;
    this.idleActionDurationMs = options.idleActionDurationMs ?? DEFAULT_TIMINGS.idleActionDurationMs;
    this.interactionOverrideMs = options.interactionOverrideMs ?? DEFAULT_TIMINGS.interactionOverrideMs;
    this.pokeComboResetMs = options.pokeComboResetMs ?? DEFAULT_TIMINGS.pokeComboResetMs;
    this.rng = options.rng ?? Math.random;
    this.onIdleAction = options.onIdleAction;
    this.onWake = options.onWake;

    this.lastActivityAt = now;
    this.nextIdleActionAt = now + this.randomIdleInterval();
    this.snapshot = this.computeSnapshot(now);
  }

  updateConfig(options: { sleepAfterMs?: number }): void {
    if (options.sleepAfterMs !== undefined) {
      this.sleepAfterMs = options.sleepAfterMs;
    }
  }

  setAggregated(aggregated: AggregatedResult, now = Date.now()): PetVisualSnapshot {
    const prevState = this.lastAggregated.state;
    this.lastAggregated = aggregated;

    if (aggregated.state !== 'idle') {
      this.markActivity(now, aggregated.state !== prevState);
    }

    return this.recompute(now);
  }

  notifyHookActivity(now = Date.now()): PetVisualSnapshot {
    this.manualOverride = null;
    this.markActivity(now, true);
    return this.recompute(now);
  }

  setManualPose(
    pose: PoseId,
    expr: ExprId,
    label: string,
    now = Date.now(),
    durationMs = DEFAULT_TIMINGS.idleActionDurationMs
  ): PetVisualSnapshot {
    this.manualOverride = { pose, expr, label, until: now + durationMs };
    this.markActivity(now, false);
    this.activeInteraction = undefined;
    this.interactionUntil = 0;
    return this.recompute(now);
  }

  clearManualPose(now = Date.now()): PetVisualSnapshot {
    this.manualOverride = null;
    return this.recompute(now);
  }

  getManualPose(): { pose: PoseId; expr: ExprId; label: string; until: number } | null {
    return this.manualOverride;
  }

  handleInteraction(
    type: 'poke' | 'pet' | 'drag_start' | 'drag_end',
    now = Date.now()
  ): { snapshot: PetVisualSnapshot; interaction: InteractionState | null; wokeFromSleep: boolean } {
    const wokeFromSleep = this.markActivity(now, true);

    if (type === 'drag_start') {
      this.isDragging = true;
      this.activeInteraction = 'dragged';
      this.interactionUntil = Number.POSITIVE_INFINITY;
      return {
        snapshot: this.recompute(now),
        interaction: 'dragged',
        wokeFromSleep
      };
    }

    if (type === 'drag_end') {
      this.isDragging = false;
      if (this.activeInteraction === 'dragged') {
        this.activeInteraction = undefined;
        this.interactionUntil = 0;
      }
      return {
        snapshot: this.recompute(now),
        interaction: null,
        wokeFromSleep
      };
    }

    if (type === 'poke') {
      if (now - this.lastPokeAt > this.pokeComboResetMs) {
        this.pokeCount = 0;
      }
      this.pokeCount += 1;
      this.lastPokeAt = now;

      let nextInteraction: InteractionState = 'poked';
      if (this.pokeCount >= 10) {
        nextInteraction = 'angry';
      } else if (this.pokeCount >= 5) {
        nextInteraction = 'poked_many';
      }

      this.activeInteraction = nextInteraction;
      this.interactionUntil = now + this.interactionOverrideMs;

      return {
        snapshot: this.recompute(now),
        interaction: nextInteraction,
        wokeFromSleep
      };
    }

    // pet
    this.pokeCount = 0;
    this.activeInteraction = 'petted';
    this.interactionUntil = now + this.interactionOverrideMs;
    return {
      snapshot: this.recompute(now),
      interaction: 'petted',
      wokeFromSleep
    };
  }

  tick(now = Date.now()): PetVisualSnapshot {
    if (this.manualOverride && now >= this.manualOverride.until) {
      this.manualOverride = null;
    }

    if (this.activeInteraction && !this.isDragging && now >= this.interactionUntil) {
      this.activeInteraction = undefined;
      this.interactionUntil = 0;
    }

    if (this.activeIdleAction && now >= this.idleActionUntil) {
      this.activeIdleAction = undefined;
      this.idleActionUntil = 0;
    }

    if (this.wakeUntil > 0 && now >= this.wakeUntil) {
      this.wakeUntil = 0;
    }

    const isTrulyIdle = this.lastAggregated.state === 'idle' && !this.isDragging && this.wakeUntil === 0;

    if (isTrulyIdle && !this.isSleeping) {
      const idleElapsed = now - this.lastActivityAt;
      if (idleElapsed >= this.sleepAfterMs) {
        this.isSleeping = true;
        this.activeIdleAction = undefined;
      } else if (!this.activeIdleAction && now >= this.nextIdleActionAt) {
        const nearSleep = idleElapsed >= Math.max(0, this.sleepAfterMs - 60_000);
        const action = nearSleep && !this.preSleepYawned ? 'yawn' : this.pickNextIdleAction();
        if (action === 'yawn' && nearSleep) {
          this.preSleepYawned = true;
        }
        this.activeIdleAction = action;
        this.lastIdleAction = action;
        this.idleActionUntil = now + this.idleActionDurationMs;
        this.nextIdleActionAt = now + this.idleActionDurationMs + this.randomIdleInterval();
        this.onIdleAction?.(action);
      }
    }

    return this.recompute(now);
  }

  getSnapshot(): PetVisualSnapshot {
    return this.snapshot;
  }

  private markActivity(now: number, triggerWake: boolean): boolean {
    this.lastActivityAt = now;
    this.preSleepYawned = false;
    this.activeIdleAction = undefined;
    this.idleActionUntil = 0;
    this.nextIdleActionAt = now + this.randomIdleInterval();

    if (this.isSleeping) {
      this.isSleeping = false;
      if (triggerWake) {
        this.wakeUntil = now + this.wakeMs;
        this.onWake?.();
      }
      return true;
    }
    return false;
  }

  private pickNextIdleAction(): IdleActionId {
    const candidates = IDLE_ACTIONS.filter((a) => a !== this.lastIdleAction);
    const idx = Math.min(candidates.length - 1, Math.floor(this.rng() * candidates.length));
    return candidates[idx];
  }

  private randomIdleInterval(): number {
    const span = Math.max(0, this.idleActionMaxMs - this.idleActionMinMs);
    return this.idleActionMinMs + Math.round(this.rng() * span);
  }

  private recompute(now: number): PetVisualSnapshot {
    this.snapshot = this.computeSnapshot(now);
    return this.snapshot;
  }

  private computeSnapshot(now: number): PetVisualSnapshot {
    let baseState: PetState = this.lastAggregated.state;
    if (baseState === 'idle') {
      if (this.isSleeping) {
        baseState = 'sleep';
      } else if (this.wakeUntil > now) {
        baseState = 'wake';
      }
    }

    let { pose, expr } = STATE_VISUAL[baseState];
    let idleAction: IdleActionId | undefined;

    if (baseState === 'idle' && this.activeIdleAction) {
      idleAction = this.activeIdleAction;
      ({ pose, expr } = IDLE_ACTION_VISUAL[this.activeIdleAction]);
    }

    let tooltipText = this.lastAggregated.tooltipText;
    if (!this.isDragging && this.manualOverride) {
      pose = this.manualOverride.pose;
      expr = this.manualOverride.expr;
      tooltipText = `展示动作：${this.manualOverride.label}`;
    }

    const interaction = this.isDragging ? 'dragged' : this.activeInteraction;
    if (interaction === 'dragged') {
      pose = 'dangle';
      expr = 'surprised';
    } else if (interaction && !this.manualOverride) {
      const isIdleStanding = baseState === 'idle' || baseState === 'wake' || baseState === 'sleep';
      if (interaction === 'petted') {
        if (isIdleStanding) pose = 'heart';
        expr = 'shy';
      } else if (interaction === 'angry') {
        if (isIdleStanding) pose = 'angry';
        expr = 'angry';
      } else if (interaction === 'poked_many') {
        if (isIdleStanding) pose = 'idle';
        expr = 'pout';
      } else if (interaction === 'poked') {
        if (isIdleStanding) pose = 'idle';
        expr = 'surprised';
      }
    }

    return {
      state: baseState,
      pose,
      expr,
      interaction,
      idleAction,
      isConnected: this.lastAggregated.isConnected,
      activeSessionCount: this.lastAggregated.activeSessionCount,
      tooltipText,
      updatedAt: now
    };
  }
}
