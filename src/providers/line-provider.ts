import type { ExprId, IdleActionId, PersonaGroup } from '@shared/types';

export interface LineContext {
  group: PersonaGroup;
  userRef: string;
  toolName?: string;
  durationMs?: number;
  now?: Date;
  action?: IdleActionId;
  streamSafeMode: boolean;
}

export interface LineResult {
  text: string;
  expr?: ExprId;
  mode: 'play' | 'work';
  safe: boolean;
}

export interface LineProvider {
  getLine(ctx: LineContext): Promise<LineResult | null> | LineResult | null;
}
