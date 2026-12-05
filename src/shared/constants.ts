import type { AnimationId, AppConfig, IdleActionId, PetState, SizePreset } from './types';

export const DEFAULT_PORT = 47821;

export const LOGICAL_CANVAS = {
  width: 1024,
  height: 1280,
  legacyWidth: 768,
  legacyHeight: 1024,
  insetLeft: 128,
  insetTop: 160,
  insetRight: 128,
  insetBottom: 96
} as const;

export const SPRITE_FORMAT_PRIORITY = ['webm', 'webp', 'png'] as const;

export const SIZE_PRESETS: Record<SizePreset, number> = {
  small: 160,
  medium: 220,
  large: 300
};

export const STATE_PRIORITY: Record<PetState, number> = {
  waiting_user: 100,
  waiting_user_maybe: 90,
  error: 80,
  coding: 70,
  running: 70,
  reading: 70,
  searching: 70,
  working: 65,
  thinking: 55,
  celebrate_big: 45,
  celebrate: 40,
  wake: 30,
  idle: 20,
  sleep: 10
};

export const DEFAULT_TIMINGS = {
  celebrateMs: 4000,
  celebrateBigTurnThresholdMs: 180_000,
  errorMs: 6000,
  wakeMs: 6000,
  sleepAfterMs: 600_000,
  sleepMidThresholdMs: 3000,
  waitingMaybeTimeoutMs: 15_000,
  waitingRepeatMinMs: 10_000,
  waitingRepeatMaxMs: 15_000,
  cycleStickyHoldMs: 7000,
  bubbleMinGapMs: 8000,
  sameToolBubbleCooldownMs: 20_000,
  sessionStaleMs: 180_000,
  idleActionMinMs: 30_000,
  idleActionMaxMs: 90_000,
  idleActionDurationMs: 4500,
  idleChatterMinMs: 180_000,
  idleChatterMaxMs: 480_000,
  interactionOverrideMs: 2500,
  pokeSettleMs: 650,
  pokeComboResetMs: 4000
} as const;

export const IDLE_ACTIONS: readonly IdleActionId[] = [
  'stretch',
  'yawn',
  'tail',
  'star_toss',
  'sit'
] as const;

export const IDLE_ANIMATION_POOL: readonly AnimationId[] = [
  '04_emote__shy_sway',
  '03_action__cat_knead',
  '03_action__sneaky_peek',
  '03_action__curious_tilt',
  '03_action__excited_pump',
  '03_action__sparkle_clap',
  '03_action__wipe_brow',
  '03_action__armfold_think',
  '03_action__visor_search',
  '03_action__confirm_cheer'
] as const;

export const ANIMATION_DURATIONS_MS: Record<AnimationId, number> = {
  '01_idle__stand_loop': 5960,
  '02_sleep__01_doze_off': 4960,
  '02_sleep__02_wake_stretch': 4960,
  '03_action__armfold_think': 4960,
  '03_action__visor_search': 4960,
  '03_action__confirm_cheer': 4960,
  '03_action__excited_pump': 3960,
  '03_action__cat_knead': 4960,
  '03_action__wipe_brow': 3960,
  '03_action__curious_tilt': 3960,
  '03_action__sneaky_peek': 4960,
  '03_action__sparkle_clap': 3960,
  '04_emote__wave_hello': 4960,
  '04_emote__cheer_jump': 4960,
  '04_emote__shy_sway': 4960,
  '04_emote__startled_jump': 3960,
  '04_emote__pout_stomp': 4960,
  '04_emote__flustered_sigh': 4960,
  '04_emote__call_then_droop': 4960
};

export const ANIMATION_IS_LOOP: Record<AnimationId, boolean> = {
  '01_idle__stand_loop': true,
  '02_sleep__01_doze_off': false,
  '02_sleep__02_wake_stretch': false,
  '03_action__armfold_think': false,
  '03_action__visor_search': false,
  '03_action__confirm_cheer': false,
  '03_action__excited_pump': false,
  '03_action__cat_knead': false,
  '03_action__wipe_brow': false,
  '03_action__curious_tilt': false,
  '03_action__sneaky_peek': false,
  '03_action__sparkle_clap': false,
  '04_emote__wave_hello': false,
  '04_emote__cheer_jump': false,
  '04_emote__shy_sway': false,
  '04_emote__startled_jump': false,
  '04_emote__pout_stomp': false,
  '04_emote__flustered_sigh': false,
  '04_emote__call_then_droop': false
};

export const ANIMATION_HOLD_LAST_FRAME: ReadonlySet<AnimationId> = new Set<AnimationId>([
  '02_sleep__01_doze_off'
]);

const EXACT_TOOL_CATEGORY: Record<
  string,
  'waiting_user' | 'coding' | 'running' | 'reading' | 'searching' | 'working'
> = {
  ask_question: 'waiting_user',
  ask_user_question: 'waiting_user',
  edit_file: 'coding',
  write_file: 'coding',
  write_to_file: 'coding',
  replace_file_content: 'coding',
  multi_replace_file_content: 'coding',
  run_command: 'running',
  run_workflow: 'running',
  send_command_input: 'running',
  read_file: 'reading',
  view_file: 'reading',
  view_file_outline: 'reading',
  view_code_item: 'reading',
  list_dir: 'reading',
  read_resource: 'reading',
  list_resources: 'reading',
  search_web: 'searching',
  grep_search: 'searching',
  find_by_name: 'searching',
  search_marketplace: 'searching',
  read_url_content: 'searching'
};

export function classifyToolName(
  toolName: string
): 'waiting_user' | 'coding' | 'running' | 'reading' | 'searching' | 'working' {
  const raw = (toolName || '').trim();
  if (!raw) return 'working';
  const normalized = raw.toLowerCase();
  if (EXACT_TOOL_CATEGORY[normalized]) {
    return EXACT_TOOL_CATEGORY[normalized];
  }
  if (/ask|question|confirm|prompt|clarify/.test(normalized)) return 'waiting_user';
  if (/write|edit|replace|patch|create|delete|notebook/.test(normalized)) return 'coding';
  if (/run|command|exec|bash|shell|terminal|workflow/.test(normalized)) return 'running';
  if (/read|view|list|outline|stat|inspect|resource/.test(normalized)) return 'reading';
  if (/search|find|grep|rg|web|fetch|browse/.test(normalized)) return 'searching';
  return 'working';
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  schemaVersion: 1,
  userRef: '主人',
  port: DEFAULT_PORT,
  sizePreset: 'medium',
  scale: 1,
  doNotDisturb: false,
  streamSafeMode: false,
  waitingMaybeTimeoutMs: DEFAULT_TIMINGS.waitingMaybeTimeoutMs,
  sleepAfterMs: DEFAULT_TIMINGS.sleepAfterMs,
  autoLaunch: false,
  pretoolDecision: 'allow',
  displayPositions: {}
};
