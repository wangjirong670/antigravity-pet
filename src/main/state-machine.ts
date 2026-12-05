import {
  ANIMATION_DURATIONS_MS,
  ANIMATION_HOLD_LAST_FRAME,
  ANIMATION_IS_LOOP,
  DEFAULT_TIMINGS,
  IDLE_ANIMATION_POOL
} from '@shared/constants';
import type {
  ActiveClipDirective,
  AnimationId,
  ExprId,
  IdleActionId,
  InteractionState,
  PetClipEventReport,
  PetState,
  PetVisualSnapshot,
  PoseId
} from '@shared/types';
import type { AggregatedResult } from './session-aggregator';

export interface StateMachineOptions {
  sleepAfterMs?: number;
  sleepMidThresholdMs?: number;
  wakeMs?: number;
  idleActionMinMs?: number;
  idleActionMaxMs?: number;
  idleActionDurationMs?: number;
  interactionOverrideMs?: number;
  pokeSettleMs?: number;
  pokeComboResetMs?: number;
  cycleStickyHoldMs?: number;
  waitingRepeatMinMs?: number;
  waitingRepeatMaxMs?: number;
  clipFallbackGraceMs?: number;
  rng?: () => number;
  onIdleAction?: (action: IdleActionId) => void;
  onIdleClip?: (clipId: AnimationId) => void;
  onWake?: () => void;
  onPokeSettled?: (interaction: 'poked' | 'angry') => void;
}

type PlaybackPhase =
  | 'idle_loop'
  | 'greeting'
  | 'sleep_enter'
  | 'sleep_holding'
  | 'sleep_exit'
  | 'work_oneshot'
  | 'waiting_oneshot'
  | 'result_oneshot'
  | 'poke_oneshot'
  | 'idle_random_oneshot'
  | 'manual_demo';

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

const POSE_TO_DEMO_CLIP: Record<PoseId, AnimationId> = {
  idle: '01_idle__stand_loop',
  wake: '02_sleep__02_wake_stretch',
  thinking: '03_action__armfold_think',
  coding: '03_action__cat_knead',
  running: '03_action__confirm_cheer',
  reading: '03_action__sneaky_peek',
  searching: '03_action__visor_search',
  waiting_user: '04_emote__wave_hello',
  error: '04_emote__flustered_sigh',
  celebrate: '04_emote__cheer_jump',
  smug: '03_action__sparkle_clap',
  sleep: '02_sleep__01_doze_off',
  dangle: '01_idle__stand_loop',
  stretch: '02_sleep__02_wake_stretch',
  yawn: '02_sleep__01_doze_off',
  tail: '04_emote__shy_sway',
  star_toss: '03_action__sparkle_clap',
  sit: '03_action__sneaky_peek',
  angry: '04_emote__pout_stomp',
  heart: '04_emote__shy_sway'
};

const CLIP_TO_VISUAL: Record<AnimationId, { pose: PoseId; expr: ExprId }> = {
  '01_idle__stand_loop': { pose: 'idle', expr: 'smile' },
  '02_sleep__01_doze_off': { pose: 'sleep', expr: 'closed' },
  '02_sleep__02_wake_stretch': { pose: 'wake', expr: 'smile' },
  '03_action__armfold_think': { pose: 'thinking', expr: 'serious' },
  '03_action__visor_search': { pose: 'searching', expr: 'serious' },
  '03_action__confirm_cheer': { pose: 'running', expr: 'smile' },
  '03_action__excited_pump': { pose: 'celebrate', expr: 'smile' },
  '03_action__cat_knead': { pose: 'idle', expr: 'smile' },
  '03_action__wipe_brow': { pose: 'idle', expr: 'closed_smile' },
  '03_action__curious_tilt': { pose: 'thinking', expr: 'smile' },
  '03_action__sneaky_peek': { pose: 'idle', expr: 'calm' },
  '03_action__sparkle_clap': { pose: 'smug', expr: 'closed_smile' },
  '04_emote__wave_hello': { pose: 'waiting_user', expr: 'smile' },
  '04_emote__cheer_jump': { pose: 'celebrate', expr: 'closed_smile' },
  '04_emote__shy_sway': { pose: 'heart', expr: 'shy' },
  '04_emote__startled_jump': { pose: 'waiting_user', expr: 'surprised' },
  '04_emote__pout_stomp': { pose: 'angry', expr: 'angry' },
  '04_emote__flustered_sigh': { pose: 'error', expr: 'panic' },
  '04_emote__call_then_droop': { pose: 'waiting_user', expr: 'aggrieved' }
};

export class PetStateMachine {
  private sleepAfterMs: number;
  private sleepMidThresholdMs: number;
  private idleActionMinMs: number;
  private idleActionMaxMs: number;
  private pokeSettleMs: number;
  private waitingRepeatMinMs: number;
  private waitingRepeatMaxMs: number;
  private clipFallbackGraceMs: number;
  private rng: () => number;
  private onIdleAction?: (action: IdleActionId) => void;
  private onIdleClip?: (clipId: AnimationId) => void;
  private onWake?: () => void;
  private onPokeSettled?: (interaction: 'poked' | 'angry') => void;

  private lastActivityAt: number;
  private nextIdleRandomAt: number;
  private lastIdleClip?: AnimationId;

  private phase: PlaybackPhase = 'idle_loop';
  private activeClip: ActiveClipDirective;
  private clipSeq = 1;
  private clipStartedAt: number;
  private clipDurationMs: number;

  private pendingResult: 'celebrate' | 'celebrate_big' | 'error' | null = null;
  private lastObservedAggState: PetState = 'idle';

  private waitingPromptState: 'waiting_user' | 'waiting_user_maybe' | null = null;
  private activeWaitingKind: 'waiting_user' | 'waiting_user_maybe' | null = null;
  private nextWaitingPromptAt = 0;

  private pendingPokeCount = 0;
  private pokeSettleAt = 0;
  private pendingPokeInteraction: 'poked' | 'angry' | null = null;
  private activePokeInteraction?: 'poked' | 'angry';

  private lastAggregated: AggregatedResult = {
    state: 'idle',
    isConnected: false,
    activeSessionCount: 0,
    tooltipText: '待命中 · 等待连接'
  };

  private manualOverride: {
    clipId: AnimationId;
    pose: PoseId;
    expr: ExprId;
    label: string;
    until: number;
    queue?: AnimationId[];
    remainingLoops?: number;
    loopRepeatCount?: number;
  } | null = null;

  private snapshot: PetVisualSnapshot;

  constructor(now = Date.now(), options: StateMachineOptions = {}) {
    this.sleepAfterMs = options.sleepAfterMs ?? DEFAULT_TIMINGS.sleepAfterMs;
    this.sleepMidThresholdMs = options.sleepMidThresholdMs ?? DEFAULT_TIMINGS.sleepMidThresholdMs;
    this.idleActionMinMs = options.idleActionMinMs ?? DEFAULT_TIMINGS.idleActionMinMs;
    this.idleActionMaxMs = options.idleActionMaxMs ?? DEFAULT_TIMINGS.idleActionMaxMs;
    this.pokeSettleMs = options.pokeSettleMs ?? DEFAULT_TIMINGS.pokeSettleMs;
    this.waitingRepeatMinMs = options.waitingRepeatMinMs ?? DEFAULT_TIMINGS.waitingRepeatMinMs;
    this.waitingRepeatMaxMs = options.waitingRepeatMaxMs ?? DEFAULT_TIMINGS.waitingRepeatMaxMs;
    this.clipFallbackGraceMs = options.clipFallbackGraceMs ?? 0;
    this.rng = options.rng ?? Math.random;
    this.onIdleAction = options.onIdleAction;
    this.onIdleClip = options.onIdleClip;
    this.onWake = options.onWake;
    this.onPokeSettled = options.onPokeSettled;

    this.lastActivityAt = now;
    this.nextIdleRandomAt = now + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);
    this.activeClip = {
      clipId: '01_idle__stand_loop',
      instanceId: this.clipSeq,
      loop: true,
      holdLastFrame: false,
      transition: 'cut'
    };
    this.clipStartedAt = now;
    this.clipDurationMs = ANIMATION_DURATIONS_MS['01_idle__stand_loop'];
    this.snapshot = this.computeSnapshot(now);
  }

  updateConfig(options: { sleepAfterMs?: number }): void {
    if (options.sleepAfterMs !== undefined) {
      this.sleepAfterMs = options.sleepAfterMs;
    }
  }

  triggerGreeting(now = Date.now()): PetVisualSnapshot {
    this.lastActivityAt = now;
    this.nextIdleRandomAt = now + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);
    if (this.phase === 'idle_loop') {
      this.enterClip('greeting', '04_emote__wave_hello', now);
    }
    return this.recompute(now);
  }

  setAggregated(aggregated: AggregatedResult, now = Date.now()): PetVisualSnapshot {
    const prevState = this.lastObservedAggState;
    this.lastAggregated = aggregated;
    this.lastObservedAggState = aggregated.state;

    if (aggregated.state !== 'idle') {
      this.lastActivityAt = now;
      this.nextIdleRandomAt = now + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);
    }

    // Track waiting state changes so newly entered waiting state plays promptly
    if (aggregated.state === 'waiting_user' || aggregated.state === 'waiting_user_maybe') {
      if (this.waitingPromptState !== aggregated.state) {
        this.waitingPromptState = aggregated.state;
        this.nextWaitingPromptAt = 0;
      }
    } else {
      this.waitingPromptState = null;
      this.nextWaitingPromptAt = 0;
    }

    // Queue one-shot result animations so they are never lost during exit_to_stand
    if (
      (aggregated.state === 'celebrate' ||
        aggregated.state === 'celebrate_big' ||
        aggregated.state === 'error') &&
      aggregated.state !== prevState
    ) {
      this.pendingResult = aggregated.state;
    }

    // Wake up if sleeping and real activity arrived
    if (aggregated.state !== 'idle' && (this.phase === 'sleep_holding' || this.phase === 'sleep_enter')) {
      this.wakeFromSleep(now);
      return this.recompute(now);
    }

    // Only transition immediately when currently standing in idle_loop and no poke combo is settling;
    // all active clips / transitions / loop cycles finish cleanly before reading live Hook state!
    if (this.phase === 'idle_loop' && this.pendingPokeCount === 0) {
      this.resolveNextFromStand(now);
    }

    return this.recompute(now);
  }

  notifyHookActivity(now = Date.now()): PetVisualSnapshot {
    if (this.manualOverride) {
      this.manualOverride = null;
      if (this.phase === 'manual_demo') {
        this.enterIdleLoop(now);
      }
    }
    this.lastActivityAt = now;
    this.nextIdleRandomAt = now + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);
    if (this.phase === 'sleep_holding' || this.phase === 'sleep_enter') {
      this.wakeFromSleep(now);
    }
    return this.recompute(now);
  }

  setManualClip(
    clipId: AnimationId,
    label: string,
    now = Date.now(),
    durationMs?: number
  ): PetVisualSnapshot {
    const defaultDur = ANIMATION_IS_LOOP[clipId]
      ? 8000
      : clipId === '02_sleep__01_doze_off'
        ? ANIMATION_DURATIONS_MS[clipId] + 2000
        : ANIMATION_DURATIONS_MS[clipId];
    const effectiveDur = durationMs ?? defaultDur;
    const visual = CLIP_TO_VISUAL[clipId];

    this.manualOverride = {
      clipId,
      pose: visual.pose,
      expr: visual.expr,
      label,
      until: now + effectiveDur + this.clipFallbackGraceMs
    };
    this.lastActivityAt = now;
    this.pendingPokeCount = 0;
    this.pokeSettleAt = 0;
    this.pendingPokeInteraction = null;
    this.activePokeInteraction = undefined;

    this.enterClip('manual_demo', clipId, now, 'cut', effectiveDur);
    return this.recompute(now);
  }

  setManualSequence(
    clips: AnimationId[],
    label: string,
    now = Date.now(),
    loopRepeatCount = 2
  ): PetVisualSnapshot {
    if (clips.length === 0) {
      return this.getSnapshot();
    }
    const [first, ...rest] = clips;
    const repeatCount = Math.max(1, loopRepeatCount);
    const stepDur = (id: AnimationId) =>
      ANIMATION_IS_LOOP[id]
        ? ANIMATION_DURATIONS_MS[id] * repeatCount
        : ANIMATION_DURATIONS_MS[id];
    const firstDur = stepDur(first);
    const visual = CLIP_TO_VISUAL[first];

    this.manualOverride = {
      clipId: first,
      pose: visual.pose,
      expr: visual.expr,
      label,
      until: now + firstDur + this.clipFallbackGraceMs,
      queue: rest.length > 0 ? [...rest] : undefined,
      remainingLoops: ANIMATION_IS_LOOP[first] ? repeatCount : undefined,
      loopRepeatCount: repeatCount
    };
    this.lastActivityAt = now;
    this.pendingPokeCount = 0;
    this.pokeSettleAt = 0;
    this.pendingPokeInteraction = null;
    this.activePokeInteraction = undefined;

    this.enterClip('manual_demo', first, now, 'cut', firstDur);
    return this.recompute(now);
  }

  setManualPose(
    pose: PoseId,
    expr: ExprId,
    label: string,
    now = Date.now(),
    durationMs = DEFAULT_TIMINGS.idleActionDurationMs
  ): PetVisualSnapshot {
    const clipId = POSE_TO_DEMO_CLIP[pose] ?? '01_idle__stand_loop';
    this.manualOverride = {
      clipId,
      pose,
      expr,
      label,
      until: now + durationMs
    };
    this.lastActivityAt = now;
    this.pendingPokeCount = 0;
    this.pokeSettleAt = 0;
    this.pendingPokeInteraction = null;
    this.activePokeInteraction = undefined;

    this.enterClip('manual_demo', clipId, now, 'cut', durationMs);
    return this.recompute(now);
  }

  clearManualPose(now = Date.now()): PetVisualSnapshot {
    this.manualOverride = null;
    if (this.phase === 'manual_demo') {
      this.resolveNextFromStand(now);
    }
    return this.recompute(now);
  }

  getManualPose(): { pose: PoseId; expr: ExprId; label: string; until: number; clipId?: AnimationId } | null {
    return this.manualOverride;
  }

  handleInteraction(
    type: 'poke' | 'pet' | 'drag_start' | 'drag_end',
    now = Date.now()
  ): { snapshot: PetVisualSnapshot; interaction: InteractionState | null; wokeFromSleep: boolean } {
    // D-group decision: petted trigger deleted
    if (type === 'pet') {
      return {
        snapshot: this.getSnapshot(),
        interaction: null,
        wokeFromSleep: false
      };
    }

    // D-group decision: dragged sprite switch deleted (window moves freely while keeping animation)
    if (type === 'drag_start' || type === 'drag_end') {
      this.lastActivityAt = now;
      return {
        snapshot: this.recompute(now),
        interaction: null,
        wokeFromSleep: false
      };
    }

    // Poke interaction
    this.lastActivityAt = now;
    this.nextIdleRandomAt = now + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);

    if (this.phase === 'sleep_holding' || this.phase === 'sleep_enter') {
      this.wakeFromSleep(now);
      return {
        snapshot: this.recompute(now),
        interaction: null,
        wokeFromSleep: true
      };
    }

    // Interrupt any active non-idle clip immediately back to default idle stand loop
    // so renderer poke squash always plays on 01_idle__stand_loop without frame stutter.
    this.manualOverride = null;
    this.activePokeInteraction = undefined;
    this.pendingPokeInteraction = null;
    this.activeWaitingKind = null;
    this.enterIdleLoop(now);

    // Record click and defer animation until user finishes clicking (pokeSettleMs)
    this.pendingPokeCount += 1;
    this.pokeSettleAt = now + this.pokeSettleMs;

    return {
      snapshot: this.recompute(now),
      interaction: null,
      wokeFromSleep: false
    };
  }

  handleClipEvent(report: PetClipEventReport): PetVisualSnapshot {
    const now = report.now ?? Date.now();
    if (
      report.clipId !== this.activeClip.clipId ||
      report.instanceId !== this.activeClip.instanceId
    ) {
      return this.snapshot;
    }

    if (report.type === 'loop_boundary') {
      if (this.phase === 'manual_demo' && this.manualOverride) {
        if (this.manualOverride.remainingLoops !== undefined) {
          this.manualOverride.remainingLoops -= 1;
          if (this.manualOverride.remainingLoops <= 0) {
            this.advanceManualDemo(now);
          } else {
            // Extend fallback deadline by one full loop so renderer-driven loop boundary wins
            this.manualOverride.until =
              now +
              ANIMATION_DURATIONS_MS[this.activeClip.clipId] * this.manualOverride.remainingLoops +
              this.clipFallbackGraceMs;
          }
        } else if (now + 200 >= this.manualOverride.until - this.clipFallbackGraceMs) {
          this.advanceManualDemo(now);
        }
      }
      return this.recompute(now);
    }

    // Non-looping clip completed
    if (this.phase === 'manual_demo') {
      if (this.manualOverride?.queue && this.manualOverride.queue.length > 0) {
        this.advanceManualDemo(now);
        return this.recompute(now);
      }
      if (this.activeClip.holdLastFrame) {
        return this.recompute(now);
      }
    }
    this.onActiveClipCompleted(now);
    return this.recompute(now);
  }

  tick(now = Date.now()): PetVisualSnapshot {
    // 1. Settle accumulated poke combo once user stops clicking
    if (this.pendingPokeCount > 0 && now >= this.pokeSettleAt) {
      const count = this.pendingPokeCount;
      this.pendingPokeCount = 0;
      this.pokeSettleAt = 0;

      const settled: 'poked' | 'angry' = count >= 3 ? 'angry' : 'poked';
      this.onPokeSettled?.(settled);

      if (this.phase === 'idle_loop') {
        this.startPokeClip(settled, now);
      } else {
        this.pendingPokeInteraction = settled;
      }
    }

    // 2. Manual demo expiry / sequence advance
    if (this.manualOverride && now >= this.manualOverride.until) {
      if (this.phase === 'manual_demo') {
        this.advanceManualDemo(now);
      } else {
        this.manualOverride = null;
      }
    }

    // 3. Non-looping clip completion fallback
    if (
      this.phase !== 'idle_loop' &&
      this.phase !== 'sleep_holding' &&
      this.phase !== 'manual_demo'
    ) {
      if (now >= this.clipStartedAt + this.clipDurationMs + this.clipFallbackGraceMs) {
        this.onActiveClipCompleted(now);
      }
    }

    // 4. Standing idle triggers: waiting repeat, pending work/result/poke, sleep, or random pool
    // Hold idle_loop while a poke combo is settling so incoming Hook state doesn't preempt the spring.
    if (this.phase === 'idle_loop' && this.pendingPokeCount === 0) {
      if (this.pendingResult || this.pendingPokeInteraction || this.hasActiveHookAnimation()) {
        this.resolveNextFromStand(now);
      } else if (this.lastAggregated.state === 'idle') {
        const idleElapsed = now - this.lastActivityAt;
        if (idleElapsed >= this.sleepAfterMs) {
          this.enterClip('sleep_enter', '02_sleep__01_doze_off', now);
        } else if (now >= this.nextIdleRandomAt) {
          const clipId = this.pickNextIdleClip();
          this.lastIdleClip = clipId;
          this.nextIdleRandomAt =
            now + ANIMATION_DURATIONS_MS[clipId] + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);
          this.enterClip('idle_random_oneshot', clipId, now);
          this.onIdleClip?.(clipId);
          this.onIdleAction?.('tail');
        }
      }
    }

    return this.recompute(now);
  }

  getSnapshot(): PetVisualSnapshot {
    return this.snapshot;
  }

  private hasActiveHookAnimation(): boolean {
    const s = this.lastAggregated.state;
    // coding / working / reading hooks are intentionally kept idle until dedicated clips are added
    return (
      s === 'running' ||
      s === 'searching' ||
      s === 'thinking' ||
      s === 'waiting_user' ||
      s === 'waiting_user_maybe'
    );
  }

  private wakeFromSleep(now: number, progress?: number): void {
    this.lastActivityAt = now;
    this.nextIdleRandomAt = now + this.randomRange(this.idleActionMinMs, this.idleActionMaxMs);

    if (this.phase === 'sleep_holding') {
      this.enterClip('sleep_exit', '02_sleep__02_wake_stretch', now);
      this.onWake?.();
      return;
    }

    if (this.phase === 'sleep_enter') {
      const elapsed = now - this.clipStartedAt;
      const reachedDoze =
        progress !== undefined ? progress >= 0.5 : elapsed >= this.sleepMidThresholdMs;

      if (reachedDoze) {
        this.enterClip('sleep_exit', '02_sleep__02_wake_stretch', now);
        this.onWake?.();
      } else {
        // Not yet dozed off: crisp crossfade directly to standing/target state
        this.resolveNextFromStand(now, 'crossfade');
      }
    }
  }

  private onActiveClipCompleted(now: number): void {
    const finishedPhase = this.phase;

    if (finishedPhase === 'sleep_enter') {
      // Hold final eyes-closed frame in sleep_holding (do NOT change clip instanceId!)
      this.phase = 'sleep_holding';
      return;
    }

    if (finishedPhase === 'waiting_oneshot') {
      const finishedKind = this.activeWaitingKind;
      this.activeWaitingKind = null;
      if (!this.pendingResult && this.lastAggregated.state === finishedKind) {
        this.nextWaitingPromptAt = now + this.randomRange(this.waitingRepeatMinMs, this.waitingRepeatMaxMs);
        this.enterIdleLoop(now);
      } else {
        this.resolveNextFromStand(now);
      }
      return;
    }

    if (finishedPhase === 'poke_oneshot') {
      this.activePokeInteraction = undefined;
      this.resolveNextFromStand(now);
      return;
    }

    if (finishedPhase === 'manual_demo') {
      this.advanceManualDemo(now);
      return;
    }

    // All other finished stand clips: sleep_exit, greeting, work_oneshot, result_oneshot, idle_random_oneshot
    this.resolveNextFromStand(now);
  }

  private advanceManualDemo(now: number): void {
    const queue = this.manualOverride?.queue;
    if (this.manualOverride && queue && queue.length > 0) {
      const [nextClip, ...rest] = queue;
      const repeatCount = this.manualOverride.loopRepeatCount ?? 2;
      const isLoop = ANIMATION_IS_LOOP[nextClip];
      const nextDur = isLoop
        ? ANIMATION_DURATIONS_MS[nextClip] * repeatCount
        : ANIMATION_DURATIONS_MS[nextClip];
      const visual = CLIP_TO_VISUAL[nextClip];
      this.manualOverride = {
        clipId: nextClip,
        pose: visual.pose,
        expr: visual.expr,
        label: this.manualOverride.label,
        until: now + nextDur + this.clipFallbackGraceMs,
        queue: rest.length > 0 ? rest : undefined,
        remainingLoops: isLoop ? repeatCount : undefined,
        loopRepeatCount: repeatCount
      };
      this.enterClip('manual_demo', nextClip, now, 'cut', nextDur);
      return;
    }
    this.manualOverride = null;
    this.resolveNextFromStand(now);
  }

  private resolveNextFromStand(now: number, transition: 'cut' | 'crossfade' = 'cut'): void {
    // 1. Pending one-shot task results (celebrate / celebrate_big / error)
    if (this.pendingResult) {
      const result = this.pendingResult;
      this.pendingResult = null;
      const clipId: AnimationId =
        result === 'error'
          ? '04_emote__flustered_sigh'
          : result === 'celebrate_big'
            ? '03_action__sparkle_clap'
            : '04_emote__cheer_jump';
      this.enterClip('result_oneshot', clipId, now, transition);
      return;
    }

    // 2. Live Hook state (coding / working / reading stay on idle_loop until dedicated clips are added)
    const liveState = this.lastAggregated.state;
    if (liveState === 'running') {
      this.enterClip('work_oneshot', '03_action__confirm_cheer', now, transition);
      return;
    }
    if (liveState === 'searching') {
      this.enterClip('work_oneshot', '03_action__visor_search', now, transition);
      return;
    }
    if (liveState === 'thinking') {
      this.enterClip('work_oneshot', '03_action__armfold_think', now, transition);
      return;
    }
    if (liveState === 'waiting_user' || liveState === 'waiting_user_maybe') {
      if (now >= this.nextWaitingPromptAt) {
        const clipId: AnimationId =
          liveState === 'waiting_user'
            ? '04_emote__wave_hello'
            : '04_emote__call_then_droop';
        this.activeWaitingKind = liveState;
        this.enterClip('waiting_oneshot', clipId, now, transition);
        return;
      }
      this.enterIdleLoop(now, transition);
      return;
    }

    // 3. Queued poke reaction (only while standing & idle)
    if (this.pendingPokeInteraction) {
      const interaction = this.pendingPokeInteraction;
      this.pendingPokeInteraction = null;
      this.startPokeClip(interaction, now, transition);
      return;
    }

    // 4. Default standing idle loop
    this.enterIdleLoop(now, transition);
  }

  private startPokeClip(
    interaction: 'poked' | 'angry',
    now: number,
    transition: 'cut' | 'crossfade' = 'cut'
  ): void {
    this.activePokeInteraction = interaction;
    const clipId: AnimationId =
      interaction === 'angry'
        ? '04_emote__pout_stomp'
        : '04_emote__startled_jump';
    this.enterClip('poke_oneshot', clipId, now, transition);
  }

  private enterIdleLoop(now: number, transition: 'cut' | 'crossfade' = 'cut'): void {
    if (this.phase === 'idle_loop' && this.activeClip.clipId === '01_idle__stand_loop') {
      return;
    }
    this.enterClip('idle_loop', '01_idle__stand_loop', now, transition);
  }

  private enterClip(
    phase: PlaybackPhase,
    clipId: AnimationId,
    now: number,
    transition: 'cut' | 'crossfade' = 'cut',
    durationOverrideMs?: number
  ): void {
    this.phase = phase;
    this.clipSeq += 1;
    this.activeClip = {
      clipId,
      instanceId: this.clipSeq,
      loop: ANIMATION_IS_LOOP[clipId],
      holdLastFrame: ANIMATION_HOLD_LAST_FRAME.has(clipId),
      transition
    };
    this.clipStartedAt = now;
    this.clipDurationMs = durationOverrideMs ?? ANIMATION_DURATIONS_MS[clipId];
  }

  private pickNextIdleClip(): AnimationId {
    const candidates = IDLE_ANIMATION_POOL.filter((c) => c !== this.lastIdleClip);
    const pool = candidates.length > 0 ? candidates : IDLE_ANIMATION_POOL;
    const idx = Math.min(pool.length - 1, Math.floor(this.rng() * pool.length));
    return pool[idx];
  }

  private randomRange(minMs: number, maxMs: number): number {
    const span = Math.max(0, maxMs - minMs);
    return minMs + Math.round(this.rng() * span);
  }

  private recompute(now: number): PetVisualSnapshot {
    this.snapshot = this.computeSnapshot(now);
    return this.snapshot;
  }

  private computeSnapshot(now: number): PetVisualSnapshot {
    let baseState: PetState = this.lastAggregated.state;

    if (this.phase === 'sleep_enter' || this.phase === 'sleep_holding') {
      baseState = 'sleep';
    } else if (this.phase === 'sleep_exit') {
      baseState = 'wake';
    } else if (this.phase === 'result_oneshot') {
      if (this.activeClip.clipId === '04_emote__flustered_sigh') {
        baseState = 'error';
      } else if (this.activeClip.clipId === '03_action__sparkle_clap' && baseState === 'idle') {
        baseState = 'celebrate_big';
      } else if (baseState === 'idle') {
        baseState = 'celebrate';
      }
    }

    let { pose, expr } = STATE_VISUAL[baseState];
    const clipVisual = CLIP_TO_VISUAL[this.activeClip.clipId];
    if (clipVisual) {
      pose = clipVisual.pose;
      expr = clipVisual.expr;
    }

    let tooltipText = this.lastAggregated.tooltipText;
    if (this.manualOverride && this.phase === 'manual_demo') {
      pose = this.manualOverride.pose;
      expr = this.manualOverride.expr;
      tooltipText = `展示动作：${this.manualOverride.label}`;
    }

    const interaction: InteractionState | undefined =
      this.phase === 'poke_oneshot' ? this.activePokeInteraction : undefined;

    return {
      state: baseState,
      pose,
      expr,
      interaction,
      clip: { ...this.activeClip },
      isConnected: this.lastAggregated.isConnected,
      activeSessionCount: this.lastAggregated.activeSessionCount,
      tooltipText,
      updatedAt: now
    };
  }
}
