export type PetState =
  | 'waiting_user'
  | 'waiting_user_maybe'
  | 'error'
  | 'coding'
  | 'running'
  | 'reading'
  | 'searching'
  | 'working'
  | 'thinking'
  | 'celebrate'
  | 'celebrate_big'
  | 'idle'
  | 'sleep'
  | 'wake';

export type InteractionState = 'dragged' | 'petted' | 'poked' | 'poked_many' | 'angry';

export type IdleActionId = 'stretch' | 'yawn' | 'tail' | 'star_toss' | 'sit';

export type AnimationId =
  | '01_idle__stand_loop'
  | '02_coding__01_enter_from_stand'
  | '02_coding__02_loop'
  | '02_coding__03_exit_to_stand'
  | '03_reading__01_enter_from_stand'
  | '03_reading__02_loop'
  | '03_reading__03_exit_to_stand'
  | '04_sleep__01_enter_from_stand'
  | '04_sleep__02_exit_to_stand'
  | '05_action__inspect_magnifying_glass'
  | '05_action__think_pose'
  | '05_action__discover_point'
  | '05_action__check_tablet'
  | '06_emote__wave_friendly'
  | '06_emote__cheer_jump'
  | '06_emote__tease_giggle_heart'
  | '06_emote__angry_pout_stomp'
  | '06_emote__cry_calm'
  | '06_emote__call_then_sad';

export interface ActiveClipDirective {
  clipId: AnimationId;
  instanceId: number;
  loop: boolean;
  holdLastFrame: boolean;
  transition: 'cut' | 'crossfade';
}

export interface PetClipEventReport {
  type: 'ended' | 'loop_boundary';
  clipId: AnimationId;
  instanceId: number;
  progress?: number;
  now?: number;
}

export type PoseId =
  | 'idle'
  | 'wake'
  | 'thinking'
  | 'coding'
  | 'running'
  | 'reading'
  | 'searching'
  | 'waiting_user'
  | 'error'
  | 'celebrate'
  | 'smug'
  | 'sleep'
  | 'dangle'
  | 'stretch'
  | 'yawn'
  | 'tail'
  | 'star_toss'
  | 'sit'
  | 'angry'
  | 'heart';

export type ExprId =
  | 'smile'
  | 'calm'
  | 'closed'
  | 'closed_smile'
  | 'surprised'
  | 'shy'
  | 'pout'
  | 'aggrieved'
  | 'serious'
  | 'smug'
  | 'angry'
  | 'panic';

export type PersonaGroup =
  | 'greeting'
  | 'connected'
  | 'idle'
  | 'thinking'
  | 'working'
  | 'coding'
  | 'running'
  | 'reading'
  | 'searching'
  | 'waiting_user'
  | 'waiting_user_maybe'
  | 'celebrate'
  | 'celebrate_big'
  | 'error'
  | 'sleep'
  | 'wake'
  | 'poked'
  | 'poked_many'
  | 'angry'
  | 'petted'
  | 'dragged'
  | 'idle_action';

export type TimeSlot = 'morning' | 'noon' | 'afternoon' | 'evening' | 'late_night';

export type HookEventName =
  | 'SessionStart'
  | 'PreInvocation'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PostInvocation'
  | 'Stop';

export interface HookToolCall {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}

export interface HookEventPayload {
  hookEventName: HookEventName | string;
  conversationId?: string;
  modelName?: string;
  stepIdx?: number;
  invocationNum?: number;
  initialNumSteps?: number;
  executionNum?: number;
  terminationReason?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
  error?: string;
  toolCall?: HookToolCall;
  workspacePaths?: string[];
  lastUserInput?: string;
  cwd?: string;
}

export interface SessionSnapshot {
  conversationId: string;
  state: PetState;
  toolName?: string;
  turnStartedAt: number;
  lastEventAt: number;
  activeToolStartedAt?: number;
  lastError?: string;
}

export interface PetVisualSnapshot {
  state: PetState;
  pose: PoseId;
  expr: ExprId;
  interaction?: InteractionState;
  idleAction?: IdleActionId;
  clip?: ActiveClipDirective;
  isConnected: boolean;
  activeSessionCount: number;
  tooltipText: string;
  updatedAt: number;
}

export interface BubbleMessage {
  id: string;
  text: string;
  durationMs: number;
  expr?: ExprId;
  priority: 'normal' | 'high';
  createdAt: number;
}

export interface SpriteBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpritePoseMeta {
  defaultExpr: ExprId;
  blinkExpr: ExprId | null;
  exprs: ExprId[];
}

export type SpriteAssetFormat = 'webm' | 'webp' | 'png';
export type SpriteAssetSource = 'custom' | 'builtin';
export type SpriteLayoutMode = 'full' | 'legacy-inset' | 'contain-height';

export interface AnimationClipMeta {
  name: AnimationId;
  file: string;
  group: string;
  chain: string | null;
  chain_order: number | null;
  role: string;
  loop: boolean;
  hold_last_frame?: boolean;
  prev_states: string[];
  next_states: string[];
  desc: string;
  fps: number;
  frames: number;
  duration_sec: number;
  canvas_size: [number, number];
  anchor_center_x: number;
  anchor_foot_y_stand: number;
  anchor_foot_y_sit: number;
  bbox?: SpriteBox;
  headBox?: SpriteBox;
  size_kb?: number;
}

export interface AnimationManifest {
  schema_version: string;
  preset?: {
    scale: number;
    fps: number;
    mode: string;
  };
  canvas: {
    width: number;
    height: number;
  };
  anchor: {
    centerX: number;
    footYStand: number;
    footYSit: number;
  };
  chains: Record<string, AnimationId[]>;
  animations: AnimationClipMeta[];
}

export interface SpriteAssetCandidate {
  file: string;
  format: SpriteAssetFormat;
  source: SpriteAssetSource;
  mtimeMs: number;
  url: string;
  layout?: SpriteLayoutMode;
}

export interface ResolvedSpriteAsset {
  key: string;
  primary: SpriteAssetCandidate;
  fallbacks: SpriteAssetCandidate[];
}

export interface PetAssetsUpdate {
  manifest: SpriteManifest;
  assets: Record<string, ResolvedSpriteAsset>;
  animationManifest?: AnimationManifest | null;
  animations?: Record<string, ResolvedSpriteAsset>;
  changedKeys?: string[];
  revision: number;
}

export interface SpriteEntry {
  pose: PoseId;
  expr: ExprId;
  file: string;
  layout?: SpriteLayoutMode;
  bbox: SpriteBox;
  headBox: SpriteBox;
}

export interface SpriteManifest {
  version: number;
  canvas: { width: number; height: number };
  anchor: { x: number; groundY: number };
  poses: Record<string, SpritePoseMeta>;
  sprites: Record<string, SpriteEntry>;
}

export interface PersonaLine {
  text: string;
  mode: 'play' | 'work';
  safe: boolean;
  expr?: ExprId;
  time?: TimeSlot;
  action?: IdleActionId;
  weight?: number;
}

export interface PersonaMeta {
  name: string;
  selfRef: string;
  userRef: string;
  profile: string;
  keywords: string[];
}

export interface PersonaData {
  meta: PersonaMeta;
  lines: Record<PersonaGroup, PersonaLine[]>;
}

export type SizePreset = 'small' | 'medium' | 'large';

export interface AppConfig {
  schemaVersion: number;
  userRef: string;
  port: number;
  sizePreset: SizePreset;
  scale: number;
  doNotDisturb: boolean;
  streamSafeMode: boolean;
  waitingMaybeTimeoutMs: number;
  sleepAfterMs: number;
  autoLaunch: boolean;
  pretoolDecision: 'allow' | 'empty';
  displayPositions: Record<string, { x: number; y: number }>;
}

export interface PetInteractionReport {
  type: 'poke' | 'pet' | 'drag_start' | 'drag_end' | 'double_click' | 'open_context_menu';
  now?: number;
}

export interface HooksStatusInfo {
  installed: boolean;
  target: string;
  pluginJson: boolean;
  hooksJson: boolean;
  port: number | null;
  pretoolDecision: 'allow' | 'empty' | null;
  events: string[];
  serverListening?: boolean;
  serverPort?: number | null;
  serverError?: string | null;
  receivedEvents?: number;
}

export interface PetInitialState {
  config: AppConfig;
  visual: PetVisualSnapshot;
  manifest: SpriteManifest;
  assets: Record<string, ResolvedSpriteAsset>;
  animationManifest?: AnimationManifest | null;
  animations?: Record<string, ResolvedSpriteAsset>;
  assetsRevision: number;
}

export const IPC_CHANNELS = {
  PET_VISUAL_UPDATE: 'pet:visual-update',
  PET_BUBBLE_SHOW: 'pet:bubble-show',
  PET_PAUSED_CHANGE: 'pet:paused-change',
  PET_ASSETS_UPDATE: 'pet:assets-update',
  PET_INTERACTION: 'pet:interaction',
  PET_CLIP_EVENT: 'pet:clip-event',
  PET_SET_IGNORE_MOUSE: 'pet:set-ignore-mouse',
  PET_MOVE_WINDOW: 'pet:move-window',
  PET_GET_INITIAL_STATE: 'pet:get-initial-state',
  CONFIG_GET: 'config:get',
  CONFIG_UPDATE: 'config:update',
  CONFIG_RESET: 'config:reset',
  CONFIG_OPEN_DIR: 'config:open-dir',
  SETTINGS_OPEN: 'settings:open',
  HOOKS_STATUS: 'hooks:status',
  HOOKS_INSTALL: 'hooks:install',
  HOOKS_UNINSTALL: 'hooks:uninstall'
} as const;
