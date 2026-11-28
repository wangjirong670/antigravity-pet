import { DEFAULT_TIMINGS, STATE_PRIORITY, classifyToolName } from '@shared/constants';
import type { HookEventPayload, PetState, SessionSnapshot } from '@shared/types';

export interface SessionRecord extends SessionSnapshot {
  tempStateUntil?: number;
}

export type AggregatorSignal =
  | { type: 'connected'; conversationId: string }
  | { type: 'thinking'; conversationId: string }
  | { type: 'tool_started'; conversationId: string; state: PetState; toolName: string }
  | { type: 'waiting_user_maybe'; conversationId: string; toolName?: string }
  | { type: 'error'; conversationId: string; error?: string }
  | { type: 'turn_done'; conversationId: string; state: 'celebrate' | 'celebrate_big'; durationMs: number };

export interface AggregatedResult {
  state: PetState;
  toolName?: string;
  durationMs?: number;
  isConnected: boolean;
  activeSessionCount: number;
  tooltipText: string;
}

export interface SessionAggregatorOptions {
  waitingMaybeTimeoutMs?: number;
  celebrateMs?: number;
  celebrateBigTurnThresholdMs?: number;
  errorMs?: number;
  sessionStaleMs?: number;
}

export class SessionAggregator {
  private sessions = new Map<string, SessionRecord>();
  private connectedEver = false;
  private justConnected = false;
  private waitingMaybeTimeoutMs: number;
  private celebrateMs: number;
  private celebrateBigTurnThresholdMs: number;
  private errorMs: number;
  private sessionStaleMs: number;

  constructor(options: SessionAggregatorOptions = {}) {
    this.waitingMaybeTimeoutMs = options.waitingMaybeTimeoutMs ?? DEFAULT_TIMINGS.waitingMaybeTimeoutMs;
    this.celebrateMs = options.celebrateMs ?? DEFAULT_TIMINGS.celebrateMs;
    this.celebrateBigTurnThresholdMs =
      options.celebrateBigTurnThresholdMs ?? DEFAULT_TIMINGS.celebrateBigTurnThresholdMs;
    this.errorMs = options.errorMs ?? DEFAULT_TIMINGS.errorMs;
    this.sessionStaleMs = options.sessionStaleMs ?? DEFAULT_TIMINGS.sessionStaleMs;
  }

  updateTimings(options: SessionAggregatorOptions): void {
    if (options.waitingMaybeTimeoutMs !== undefined) {
      this.waitingMaybeTimeoutMs = options.waitingMaybeTimeoutMs;
    }
    if (options.celebrateMs !== undefined) this.celebrateMs = options.celebrateMs;
    if (options.celebrateBigTurnThresholdMs !== undefined) {
      this.celebrateBigTurnThresholdMs = options.celebrateBigTurnThresholdMs;
    }
    if (options.errorMs !== undefined) this.errorMs = options.errorMs;
    if (options.sessionStaleMs !== undefined) this.sessionStaleMs = options.sessionStaleMs;
  }

  consumeJustConnected(): boolean {
    const val = this.justConnected;
    this.justConnected = false;
    return val;
  }

  handleEvent(payload: HookEventPayload, now = Date.now()): AggregatorSignal | null {
    const convId = payload.conversationId?.trim() || 'default';
    if (!this.connectedEver) {
      this.connectedEver = true;
      this.justConnected = true;
    }

    let session = this.sessions.get(convId);
    if (!session) {
      session = {
        conversationId: convId,
        state: 'idle',
        turnStartedAt: now,
        lastEventAt: now
      };
      this.sessions.set(convId, session);
    }
    session.lastEventAt = now;

    switch (payload.hookEventName) {
      case 'SessionStart': {
        session.state = 'idle';
        session.toolName = undefined;
        session.activeToolStartedAt = undefined;
        session.tempStateUntil = undefined;
        session.turnStartedAt = now;
        return { type: 'connected', conversationId: convId };
      }

      case 'PreInvocation': {
        if (
          session.state === 'idle' ||
          session.state === 'celebrate' ||
          session.state === 'celebrate_big' ||
          session.state === 'error'
        ) {
          session.turnStartedAt = now;
        }
        session.state = 'thinking';
        session.toolName = undefined;
        session.activeToolStartedAt = undefined;
        session.tempStateUntil = undefined;
        return { type: 'thinking', conversationId: convId };
      }

      case 'PreToolUse': {
        const toolName = payload.toolCall?.name?.trim() || 'unknown_tool';
        const nextState = classifyToolName(toolName);
        if (session.state === 'idle') {
          session.turnStartedAt = now;
        }
        session.state = nextState;
        session.toolName = toolName;
        session.tempStateUntil = undefined;
        session.activeToolStartedAt = nextState === 'waiting_user' ? undefined : now;
        return { type: 'tool_started', conversationId: convId, state: nextState, toolName };
      }

      case 'PostToolUse': {
        session.activeToolStartedAt = undefined;
        if (payload.error && String(payload.error).trim().length > 0) {
          session.state = 'error';
          session.lastError = String(payload.error).slice(0, 120);
          session.tempStateUntil = now + this.errorMs;
          return { type: 'error', conversationId: convId, error: session.lastError };
        }
        session.state = 'thinking';
        session.toolName = undefined;
        session.tempStateUntil = undefined;
        return null;
      }

      case 'PostInvocation': {
        session.activeToolStartedAt = undefined;
        if (session.state !== 'error' && session.state !== 'waiting_user') {
          session.state = 'thinking';
        }
        return null;
      }

      case 'Stop': {
        session.activeToolStartedAt = undefined;
        session.toolName = undefined;
        const reason = (payload.terminationReason || '').toUpperCase();
        const hasError = Boolean(payload.error && String(payload.error).trim());

        if (hasError || reason === 'ERROR' || reason.startsWith('MAX_')) {
          session.state = 'error';
          session.lastError = payload.error ? String(payload.error).slice(0, 120) : reason;
          session.tempStateUntil = now + this.errorMs;
          return { type: 'error', conversationId: convId, error: session.lastError };
        }

        if (reason === 'USER_CANCELED') {
          session.state = 'idle';
          session.tempStateUntil = undefined;
          return null;
        }

        const durationMs = Math.max(0, now - session.turnStartedAt);
        const doneState: 'celebrate' | 'celebrate_big' =
          durationMs >= this.celebrateBigTurnThresholdMs ? 'celebrate_big' : 'celebrate';
        session.state = doneState;
        session.tempStateUntil = now + this.celebrateMs;
        session.turnStartedAt = now;
        return { type: 'turn_done', conversationId: convId, state: doneState, durationMs };
      }

      default:
        return null;
    }
  }

  tick(now = Date.now()): AggregatorSignal[] {
    const signals: AggregatorSignal[] = [];

    for (const [convId, session] of this.sessions.entries()) {
      if (session.tempStateUntil !== undefined && now >= session.tempStateUntil) {
        session.state = 'idle';
        session.toolName = undefined;
        session.tempStateUntil = undefined;
      }

      if (
        session.activeToolStartedAt !== undefined &&
        session.state !== 'waiting_user' &&
        session.state !== 'waiting_user_maybe' &&
        now - session.activeToolStartedAt >= this.waitingMaybeTimeoutMs
      ) {
        session.state = 'waiting_user_maybe';
        signals.push({
          type: 'waiting_user_maybe',
          conversationId: convId,
          toolName: session.toolName
        });
      }

      if (
        session.state !== 'waiting_user' &&
        session.state !== 'waiting_user_maybe' &&
        now - session.lastEventAt >= this.sessionStaleMs
      ) {
        this.sessions.delete(convId);
      }
    }

    return signals;
  }

  getSessionCount(): number {
    return this.sessions.size;
  }

  getAggregated(streamSafeMode = false): AggregatedResult {
    const activeSessions = Array.from(this.sessions.values());
    if (activeSessions.length === 0) {
      return {
        state: 'idle',
        isConnected: this.connectedEver,
        activeSessionCount: 0,
        tooltipText: this.connectedEver ? '待命中 · 已连接 Antigravity' : '待命中 · 等待连接'
      };
    }

    let winner = activeSessions[0];
    for (let i = 1; i < activeSessions.length; i++) {
      const candidate = activeSessions[i];
      const pCand = STATE_PRIORITY[candidate.state];
      const pWin = STATE_PRIORITY[winner.state];
      if (pCand > pWin || (pCand === pWin && candidate.lastEventAt > winner.lastEventAt)) {
        winner = candidate;
      }
    }

    const tooltipText = this.buildTooltip(winner, activeSessions.length, streamSafeMode);

    return {
      state: winner.state,
      toolName: winner.toolName,
      isConnected: this.connectedEver,
      activeSessionCount: activeSessions.length,
      tooltipText
    };
  }

  private buildTooltip(winner: SessionRecord, count: number, streamSafeMode: boolean): string {
    const prefix = count > 1 ? `[${count} 个会话] ` : '';
    switch (winner.state) {
      case 'waiting_user':
        return `${prefix}等待确认或回答`;
      case 'waiting_user_maybe':
        return `${prefix}可能正在等待批准`;
      case 'error':
        return streamSafeMode || !winner.lastError
          ? `${prefix}执行出错`
          : `${prefix}出错：${winner.lastError.slice(0, 40)}`;
      case 'coding':
      case 'running':
      case 'reading':
      case 'searching':
      case 'working':
        return streamSafeMode || !winner.toolName
          ? `${prefix}正在工作 (${winner.state})`
          : `${prefix}正在调用 ${winner.toolName}`;
      case 'thinking':
        return `${prefix}思考中...`;
      case 'celebrate':
      case 'celebrate_big':
        return `${prefix}任务完成！`;
      default:
        return `${prefix}待命中`;
    }
  }
}
