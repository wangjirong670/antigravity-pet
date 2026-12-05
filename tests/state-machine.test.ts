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

  it('handles A-group sleep hold, mid-sleep crossfade vs full wake, and non-interruptible wake', () => {
    const sm = new PetStateMachine(0, { sleepAfterMs: 600_000, sleepMidThresholdMs: 3000 });
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // Enter sleep at 600s -> plays 6s sleep_enter with holdLastFrame
    sm.tick(600_000);
    expect(sm.getSnapshot().state).toBe('sleep');
    expect(sm.getSnapshot().clip?.clipId).toBe('04_sleep__01_enter_from_stand');
    expect(sm.getSnapshot().clip?.holdLastFrame).toBe(true);
    const sleepInstanceId = sm.getSnapshot().clip!.instanceId;

    // Mid-sleep < 50% (1s in): waking triggers crisp crossfade directly to idle
    const earlyWake = sm.handleInteraction('poke', 601_000);
    expect(earlyWake.wokeFromSleep).toBe(true);
    expect(earlyWake.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(earlyWake.snapshot.clip?.transition).toBe('crossfade');

    // Go back to sleep and hold last frame cleanly after 6s
    sm.tick(1_201_000);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_sleep__01_enter_from_stand');
    const holdId = sm.getSnapshot().clip!.instanceId;
    expect(holdId).not.toBe(sleepInstanceId);
    sm.tick(1_207_000);
    expect(sm.getSnapshot().state).toBe('sleep');
    expect(sm.getSnapshot().clip?.clipId).toBe('04_sleep__01_enter_from_stand');
    expect(sm.getSnapshot().clip?.instanceId).toBe(holdId); // frozen on frame 0143

    // Agent work arrives while sleeping: MUST play full ~5s wake before starting coding_cycle!
    sm.setAggregated(
      { state: 'coding', isConnected: true, activeSessionCount: 1, tooltipText: '写代码中' },
      1_210_000
    );
    expect(sm.getSnapshot().state).toBe('wake');
    expect(sm.getSnapshot().clip?.clipId).toBe('04_sleep__02_exit_to_stand');

    // Still waking at +4.9s
    sm.tick(1_214_900);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_sleep__02_exit_to_stand');

    // At +4.96s wake finishes -> immediately enters coding_cycle #1
    sm.tick(1_214_960);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__01_enter_from_stand');
  });

  it('handles B-group coding/reading chains with sticky hold, non-interruptible playback, and queued celebrate', () => {
    const sm = new PetStateMachine(0, { cycleStickyHoldMs: 7000 });

    // Start coding -> #1 enter (4s)
    sm.setAggregated(
      { state: 'coding', isConnected: true, activeSessionCount: 1, tooltipText: '写代码中' },
      1000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__01_enter_from_stand');

    // Brief thinking at 2s does NOT interrupt #1 enter
    sm.setAggregated(
      { state: 'thinking', isConnected: true, activeSessionCount: 1, tooltipText: '思考中' },
      2000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__01_enter_from_stand');

    // #1 finishes at 5s -> sticky hold keeps us in #2 loop because thinking is within 7s
    sm.tick(5000);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__02_loop');
    const loopInstance = sm.getSnapshot().clip!.instanceId;

    // Loop boundary while still in sticky hold -> stays in #2 loop seamlessly
    sm.handleClipEvent({
      type: 'loop_boundary',
      clipId: '02_coding__02_loop',
      instanceId: loopInstance,
      now: 7500
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__02_loop');

    // Task completes with celebrate while seated -> does NOT interrupt loop immediately;
    // waits for loop boundary -> plays #3 exit (4s) -> then plays cheer_jump (4s)
    sm.setAggregated(
      { state: 'celebrate', isConnected: true, activeSessionCount: 1, tooltipText: '完成' },
      8000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__02_loop');

    sm.handleClipEvent({
      type: 'loop_boundary',
      clipId: '02_coding__02_loop',
      instanceId: loopInstance,
      now: 10_580
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__03_exit_to_stand');

    // Even if aggregator already returned to idle before exit finishes, queued celebrate still plays!
    sm.setAggregated(
      { state: 'idle', isConnected: true, activeSessionCount: 0, tooltipText: '待命中' },
      12_500
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__03_exit_to_stand');

    sm.tick(14_580);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__cheer_jump');

    // After ~5s cheer_jump completes -> back to idle_loop
    sm.tick(19_540);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
  });

  it('handles C-group waiting cooldown, error cry, and seamless B-group oneshot replay', () => {
    const sm = new PetStateMachine(0, {
      waitingRepeatMinMs: 10_000,
      waitingRepeatMaxMs: 10_000
    });

    // thinking replays seamlessly with incremented instanceId
    sm.setAggregated(
      { state: 'thinking', isConnected: true, activeSessionCount: 1, tooltipText: '思考中' },
      1000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__think_pose');
    const firstThinkId = sm.getSnapshot().clip!.instanceId;
    sm.tick(5960);
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__think_pose');
    expect(sm.getSnapshot().clip!.instanceId).toBeGreaterThan(firstThinkId);

    // waiting_user plays discover_point (~4s), then rests in idle_loop for 10s before repeating
    sm.setAggregated(
      { state: 'waiting_user', isConnected: true, activeSessionCount: 1, tooltipText: '等你回复' },
      7000
    );
    sm.tick(10_920); // finish current think_pose -> enter discover_point
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');

    sm.tick(14_880); // discover_point ends -> rest in idle_loop
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(24_879);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(24_880); // 10s elapsed -> prompts again
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');

    // waiting_user_maybe -> call_then_sad
    sm.setAggregated(
      { state: 'waiting_user_maybe', isConnected: true, activeSessionCount: 1, tooltipText: '疑似等你' },
      26_000
    );
    sm.tick(28_840);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__call_then_sad');

    // error -> cry_calm
    sm.setAggregated(
      { state: 'error', isConnected: true, activeSessionCount: 1, tooltipText: '出错啦' },
      30_000
    );
    sm.tick(34_840);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__cry_calm');
  });

  it('handles D-group greeting, removed pet/drag pose switches, and 2-tier settled poke combos', () => {
    const settledEvents: string[] = [];
    const sm = new PetStateMachine(0, {
      pokeSettleMs: 650,
      onPokeSettled: (ev) => settledEvents.push(ev)
    });

    // Startup greeting -> wave_friendly (~5s)
    sm.triggerGreeting(100);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__wave_friendly');
    sm.tick(5060);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // Pet & drag do NOT switch poses
    expect(sm.handleInteraction('pet', 5100).interaction).toBeNull();
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.handleInteraction('drag_start', 5200);
    expect(sm.getSnapshot().pose).not.toBe('dangle');
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.handleInteraction('drag_end', 5500);

    // 2 pokes -> settles after 650ms -> discover_point (4s)
    sm.handleInteraction('poke', 6000);
    sm.handleInteraction('poke', 6200);
    sm.tick(6849);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(6850);
    expect(settledEvents).toEqual(['poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');
    sm.tick(10_850);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 3 pokes -> settles after 650ms -> angry_pout_stomp (6s)
    sm.handleInteraction('poke', 12_000);
    sm.handleInteraction('poke', 12_150);
    sm.handleInteraction('poke', 12_300);
    sm.tick(12_950);
    expect(settledEvents).toEqual(['poked', 'angry']);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__angry_pout_stomp');
  });

  it('draws E-group idle random clips every 30-90s exclusively from the 5-clip whitelist without repeats', () => {
    const allowed = new Set([
      '06_emote__tease_giggle_heart',
      '05_action__think_pose',
      '05_action__check_tablet',
      '05_action__inspect_magnifying_glass',
      '06_emote__cheer_jump'
    ]);
    const picked: string[] = [];
    let rngVal = 0.0;
    const sm = new PetStateMachine(0, {
      sleepAfterMs: 10_000_000,
      idleActionMinMs: 30_000,
      idleActionMaxMs: 30_000,
      rng: () => {
        rngVal = (rngVal + 0.37) % 1;
        return rngVal;
      },
      onIdleClip: (c) => picked.push(c)
    });

    let now = 0;
    for (let i = 0; i < 8; i++) {
      now += 30_000;
      sm.tick(now);
      const clipId = sm.getSnapshot().clip!.clipId;
      expect(allowed.has(clipId)).toBe(true);
      now += 6000;
      sm.tick(now);
      expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    }

    expect(picked.length).toBe(8);
    for (let i = 1; i < picked.length; i++) {
      expect(picked[i]).not.toBe(picked[i - 1]);
    }
  });

  it('supports timed manual demo clip/pose override and auto-recovers to idle or hook activity', () => {
    const sm = new PetStateMachine(0);
    const demo = sm.setManualClip('06_emote__tease_giggle_heart', '坏笑→偷笑→比心', 1000, 6000);
    expect(demo.clip?.clipId).toBe('06_emote__tease_giggle_heart');
    expect(demo.tooltipText).toContain('坏笑→偷笑→比心');

    expect(sm.tick(6999).clip?.clipId).toBe('06_emote__tease_giggle_heart');
    const expired = sm.tick(7000);
    expect(sm.getManualPose()).toBeNull();
    expect(expired.clip?.clipId).toBe('01_idle__stand_loop');

    sm.setManualPose('heart', 'shy', '害羞比心', 8000, 4500);
    const back = sm.notifyHookActivity(9000);
    expect(sm.getManualPose()).toBeNull();
    expect(back.pose).toBe('idle');

    // Chained manual sequence (coding: enter -> loop x2 -> exit -> idle)
    const seqStart = sm.setManualSequence(
      [
        '02_coding__01_enter_from_stand',
        '02_coding__02_loop',
        '02_coding__03_exit_to_stand'
      ],
      '敲代码 · 完整链路',
      10_000
    );
    expect(seqStart.clip?.clipId).toBe('02_coding__01_enter_from_stand');
    sm.tick(13_960);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__02_loop');
    sm.tick(18_920); // still in 2nd loop cycle
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__02_loop');
    sm.tick(23_880); // 2 cycles done -> exit
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__03_exit_to_stand');
    sm.tick(27_840); // exit done -> idle
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    expect(sm.getManualPose()).toBeNull();
  });

  it('waits for renderer ended/loop_boundary events on manual sequences before fallback grace expires', () => {
    const sm = new PetStateMachine(0, { clipFallbackGraceMs: 2500 });
    sm.setManualSequence(
      [
        '03_reading__01_enter_from_stand',
        '03_reading__02_loop',
        '03_reading__03_exit_to_stand'
      ],
      '看书 · 完整链路',
      1000,
      2
    );

    // At 5400ms (400ms past nominal 4s enter due to WebP decode time), must NOT prematurely cut
    sm.tick(5400);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_reading__01_enter_from_stand');

    // Renderer reports real end of enter -> smoothly transitions to loop
    const enterInst = sm.getSnapshot().clip!.instanceId;
    sm.handleClipEvent({
      type: 'ended',
      clipId: '03_reading__01_enter_from_stand',
      instanceId: enterInst,
      now: 5500
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('03_reading__02_loop');
    expect(sm.getSnapshot().clip?.transition).toBe('cut');

    // 1st loop boundary keeps playing 2nd loop
    const loopInst = sm.getSnapshot().clip!.instanceId;
    sm.handleClipEvent({
      type: 'loop_boundary',
      clipId: '03_reading__02_loop',
      instanceId: loopInst,
      now: 9900
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('03_reading__02_loop');

    // 2nd loop boundary cleanly advances to exit (no mid-loop cutoff!)
    sm.handleClipEvent({
      type: 'loop_boundary',
      clipId: '03_reading__02_loop',
      instanceId: loopInst,
      now: 14_300
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('03_reading__03_exit_to_stand');
    expect(sm.getSnapshot().clip?.transition).toBe('cut');

    const exitInst = sm.getSnapshot().clip!.instanceId;
    sm.handleClipEvent({
      type: 'ended',
      clipId: '03_reading__03_exit_to_stand',
      instanceId: exitInst,
      now: 18_500
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
  });

  it('reports first connection via consumeJustConnected even without SessionStart', () => {
    const agg = new SessionAggregator();
    agg.handleEvent({ hookEventName: 'PreInvocation', conversationId: 'conv-resume' }, 1000);
    expect(agg.consumeJustConnected()).toBe(true);
    expect(agg.consumeJustConnected()).toBe(false);

    agg.handleEvent({ hookEventName: 'PreToolUse', conversationId: 'conv-resume', toolCall: { name: 'read_file' } }, 1200);
    expect(agg.consumeJustConnected()).toBe(false);
  });

  it('interrupts active non-idle clips to 01_idle__stand_loop immediately on poke and still settles 1~2 vs >=3 combos after 650ms', () => {
    const settledEvents: string[] = [];
    const sm = new PetStateMachine(0, {
      pokeSettleMs: 650,
      idleActionMinMs: 30_000,
      idleActionMaxMs: 30_000,
      sleepAfterMs: 600_000,
      onPokeSettled: (ev) => settledEvents.push(ev)
    });

    // 1. Interrupt coding_loop -> immediately returns to 01_idle__stand_loop, holds idle during 650ms settle,
    // keeps same instanceId on rapid 2nd poke, settles to discover_point, and resumes coding afterward.
    const codingAgg = { state: 'coding' as const, isConnected: true, activeSessionCount: 1, tooltipText: '写代码中' };
    sm.setAggregated(codingAgg, 1000);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__01_enter_from_stand');
    sm.tick(5000);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__02_loop');

    const poke1 = sm.handleInteraction('poke', 5500);
    expect(poke1.wokeFromSleep).toBe(false);
    expect(poke1.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(poke1.snapshot.clip?.transition).toBe('cut');
    const idleInstanceAfterPoke1 = poke1.snapshot.clip!.instanceId;

    // Periodic Hook polls / ticks during the 650ms settle window must NOT preempt 01_idle__stand_loop
    sm.setAggregated(codingAgg, 5700);
    sm.tick(5700);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    const poke2 = sm.handleInteraction('poke', 5800);
    expect(poke2.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(poke2.snapshot.clip?.instanceId).toBe(idleInstanceAfterPoke1);

    sm.tick(6449);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(6450);
    expect(settledEvents).toEqual(['poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');

    // Once discover_point (4s) finishes, live coding state resumes cleanly
    sm.tick(10_450);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_coding__01_enter_from_stand');

    // 2. Interrupt reading_enter / reading_loop with 3 rapid pokes -> 01_idle__stand_loop -> angry_pout_stomp
    const idleAgg = { state: 'idle' as const, isConnected: true, activeSessionCount: 0, tooltipText: '待命中' };
    sm.setAggregated(idleAgg, 11_000);
    sm.tick(14_450); // coding_enter finishes -> exit
    sm.tick(18_450); // coding_exit finishes -> idle_loop
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    const readingAgg = { state: 'reading' as const, isConnected: true, activeSessionCount: 1, tooltipText: '阅读中' };
    sm.setAggregated(readingAgg, 19_000);
    sm.tick(23_000);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_reading__02_loop');

    sm.setAggregated(idleAgg, 23_100);
    const pokeRead = sm.handleInteraction('poke', 23_200);
    expect(pokeRead.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    sm.handleInteraction('poke', 23_350);
    sm.handleInteraction('poke', 23_500);
    sm.tick(24_150);
    expect(settledEvents).toEqual(['poked', 'angry']);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__angry_pout_stomp');

    // 3. Interrupt poke_oneshot itself while angry_pout_stomp is playing -> 01_idle__stand_loop -> settles to poked
    const pokeInterrupt = sm.handleInteraction('poke', 25_000);
    expect(pokeInterrupt.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(pokeInterrupt.snapshot.interaction).toBeUndefined();
    sm.tick(25_650);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');
    sm.tick(29_650);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 4. Interrupt idle_random_oneshot -> 01_idle__stand_loop -> settles to poked
    sm.tick(59_650);
    expect(sm.getSnapshot().clip?.clipId).not.toBe('01_idle__stand_loop');
    const pokeIdleRand = sm.handleInteraction('poke', 60_000);
    expect(pokeIdleRand.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(60_650);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked', 'poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');
    sm.tick(64_650);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 5. Interrupt manual_demo -> clears manualOverride and cuts to 01_idle__stand_loop -> 3 pokes -> angry
    sm.setManualClip('06_emote__tease_giggle_heart', '演示比心', 70_000, 6000);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__tease_giggle_heart');
    const pokeManual = sm.handleInteraction('poke', 71_000);
    expect(sm.getManualPose()).toBeNull();
    expect(pokeManual.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(pokeManual.snapshot.tooltipText).toBe('待命中');
    sm.handleInteraction('poke', 71_100);
    sm.handleInteraction('poke', 71_200);
    sm.tick(71_850);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked', 'poked', 'angry']);
    expect(sm.getSnapshot().clip?.clipId).toBe('06_emote__angry_pout_stomp');

    // 6. Sleep holding -> poke wakes via sleep_exit (no poke combo); poking again during sleep_exit cuts to idle_loop
    sm.tick(77_850);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(677_850);
    sm.tick(683_850);
    expect(sm.getSnapshot().state).toBe('sleep');
    const wakeRes = sm.handleInteraction('poke', 685_000);
    expect(wakeRes.wokeFromSleep).toBe(true);
    expect(wakeRes.snapshot.clip?.clipId).toBe('04_sleep__02_exit_to_stand');
    expect(settledEvents.length).toBe(5);

    const pokeDuringWake = sm.handleInteraction('poke', 685_500);
    expect(pokeDuringWake.wokeFromSleep).toBe(false);
    expect(pokeDuringWake.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(686_150);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked', 'poked', 'angry', 'poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('05_action__discover_point');
  });
});
