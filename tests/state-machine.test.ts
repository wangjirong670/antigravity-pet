import { describe, expect, it } from 'vitest';
import { SessionAggregator } from '@main/session-aggregator';
import { PetStateMachine } from '@main/state-machine';

describe('SessionAggregator & PetStateMachine', () => {
  it('aggregates multiple sessions by state priority', () => {
    const agg = new SessionAggregator();
    agg.handleEvent({ hookEventName: 'PreInvocation', conversationId: 'c1' }, 1000);
    agg.handleEvent(
      { hookEventName: 'PreToolUse', conversationId: 'c1', toolCall: { name: 'edit_file' } },
      1100
    );
    expect(agg.getAggregated().state).toBe('coding');

    agg.handleEvent(
      { hookEventName: 'PreToolUse', conversationId: 'c2', toolCall: { name: 'ask_question' } },
      1200
    );
    expect(agg.getAggregated().state).toBe('waiting_user');
    expect(agg.getAggregated().activeSessionCount).toBe(2);
  });

  it('classifies tool subcategories accurately', () => {
    const agg = new SessionAggregator();
    const cases: Array<[string, string]> = [
      ['edit_file', 'coding'],
      ['run_command', 'running'],
      ['read_file', 'reading'],
      ['search_web', 'searching'],
      ['ask_question', 'waiting_user'],
      ['custom_unknown', 'working']
    ];

    for (const [tool, expected] of cases) {
      agg.handleEvent(
        { hookEventName: 'PreToolUse', conversationId: 'c1', toolCall: { name: tool } },
        1000
      );
      expect(agg.getAggregated().state).toBe(expected);
    }
  });

  it('upgrades long tool call to waiting_user_maybe after timeout and clears on PostToolUse', () => {
    const agg = new SessionAggregator({ waitingMaybeTimeoutMs: 15_000 });
    agg.handleEvent(
      { hookEventName: 'PreToolUse', conversationId: 'c1', toolCall: { name: 'run_command' } },
      1000
    );
    expect(agg.tick(15_999)).toEqual([]);
    expect(agg.getAggregated().state).toBe('running');

    const signals = agg.tick(16_000);
    expect(signals[0]?.type).toBe('waiting_user_maybe');
    expect(agg.getAggregated().state).toBe('waiting_user_maybe');

    agg.handleEvent(
      { hookEventName: 'PostToolUse', conversationId: 'c1', toolCall: { name: 'run_command' } },
      17_000
    );
    expect(agg.getAggregated().state).toBe('thinking');
  });

  it('triggers celebrate / celebrate_big and returns to idle after 4s', () => {
    const agg = new SessionAggregator({ celebrateMs: 4000, celebrateBigTurnThresholdMs: 180_000 });
    agg.handleEvent({ hookEventName: 'PreInvocation', conversationId: 'c1' }, 1000);
    const sig1 = agg.handleEvent(
      { hookEventName: 'Stop', conversationId: 'c1', terminationReason: 'NO_TOOL_CALL' },
      31_000
    );
    expect(sig1?.type).toBe('turn_done');
    expect(agg.getAggregated().state).toBe('celebrate');

    agg.tick(35_000);
    expect(agg.getAggregated().state).toBe('idle');

    // Long turn >= 3 minutes
    agg.handleEvent({ hookEventName: 'PreInvocation', conversationId: 'c1' }, 40_000);
    const sig2 = agg.handleEvent(
      { hookEventName: 'Stop', conversationId: 'c1', terminationReason: 'NO_TOOL_CALL' },
      225_000
    );
    expect(sig2?.type === 'turn_done' && sig2.state).toBe('celebrate_big');
    expect(agg.getAggregated().state).toBe('celebrate_big');
  });

  it('triggers error for 6s on PostToolUse error and recovers to idle', () => {
    const agg = new SessionAggregator({ errorMs: 6000 });
    agg.handleEvent(
      {
        hookEventName: 'PostToolUse',
        conversationId: 'c1',
        toolCall: { name: 'run_command' },
        error: 'exit status 1'
      },
      1000
    );
    expect(agg.getAggregated().state).toBe('error');
    agg.tick(7000);
    expect(agg.getAggregated().state).toBe('idle');
  });

  it('handles sleep, wake, drag, poke combos, and petted interactions', () => {
    const sm = new PetStateMachine(0, { sleepAfterMs: 600_000, wakeMs: 2500 });
    sm.tick(600_000);
    expect(sm.getSnapshot().state).toBe('sleep');
    expect(sm.getSnapshot().pose).toBe('sleep');

    // Wake by poke
    const wakeRes = sm.handleInteraction('poke', 601_000);
    expect(wakeRes.wokeFromSleep).toBe(true);
    expect(wakeRes.snapshot.state).toBe('wake');

    // Drag forces dangle_surprised
    const dragStart = sm.handleInteraction('drag_start', 604_000);
    expect(dragStart.snapshot.pose).toBe('dangle');
    expect(dragStart.snapshot.expr).toBe('surprised');
    const dragEnd = sm.handleInteraction('drag_end', 604_500);
    expect(dragEnd.snapshot.pose).toBe('idle');

    // Poke combo: 5 -> poked_many(pout), 10 -> angry
    let lastInteraction: string | null = null;
    let snap = sm.getSnapshot();
    for (let i = 1; i <= 10; i++) {
      const res = sm.handleInteraction('poke', 605_000 + i * 100);
      lastInteraction = res.interaction;
      snap = res.snapshot;
      if (i === 5) {
        expect(lastInteraction).toBe('poked_many');
        expect(snap.expr).toBe('pout');
      }
    }
    expect(lastInteraction).toBe('angry');
    expect(snap.pose).toBe('angry');

    // Petting resets combo and yields heart_shy on idle
    const petRes = sm.handleInteraction('pet', 607_000);
    expect(petRes.interaction).toBe('petted');
    expect(petRes.snapshot.pose).toBe('heart');
    expect(petRes.snapshot.expr).toBe('shy');
  });

  it('supports timed manual demo pose override and auto-recovers to idle or hook activity', () => {
    const sm = new PetStateMachine(0);
    const demo = sm.setManualPose('smug', 'smug', '得意叉腰', 1000, 4500);
    expect(demo.pose).toBe('smug');
    expect(demo.expr).toBe('smug');
    expect(demo.tooltipText).toContain('得意叉腰');

    expect(sm.tick(5499).pose).toBe('smug');
    const expired = sm.tick(5500);
    expect(sm.getManualPose()).toBeNull();
    expect(expired.pose).toBe('idle');

    sm.setManualPose('heart', 'shy', '害羞比心', 6000, 4500);
    const back = sm.notifyHookActivity(7000);
    expect(sm.getManualPose()).toBeNull();
    expect(back.pose).toBe('idle');
  });

  it('reports first connection via consumeJustConnected even without SessionStart', () => {
    const agg = new SessionAggregator();
    agg.handleEvent({ hookEventName: 'PreInvocation', conversationId: 'conv-resume' }, 1000);
    expect(agg.consumeJustConnected()).toBe(true);
    expect(agg.consumeJustConnected()).toBe(false);

    agg.handleEvent({ hookEventName: 'PreToolUse', conversationId: 'conv-resume', toolCall: { name: 'read_file' } }, 1200);
    expect(agg.consumeJustConnected()).toBe(false);
  });
});
