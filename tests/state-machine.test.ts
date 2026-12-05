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

    // Enter sleep at 600s -> plays ~5s doze_off with holdLastFrame
    sm.tick(600_000);
    expect(sm.getSnapshot().state).toBe('sleep');
    expect(sm.getSnapshot().clip?.clipId).toBe('02_sleep__01_doze_off');
    expect(sm.getSnapshot().clip?.holdLastFrame).toBe(true);
    const sleepInstanceId = sm.getSnapshot().clip!.instanceId;

    // Mid-sleep < 50% (1s in): waking triggers crisp crossfade directly to idle
    const earlyWake = sm.handleInteraction('poke', 601_000);
    expect(earlyWake.wokeFromSleep).toBe(true);
    expect(earlyWake.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(earlyWake.snapshot.clip?.transition).toBe('crossfade');

    // Go back to sleep and hold last frame cleanly after ~5s
    sm.tick(1_201_000);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_sleep__01_doze_off');
    const holdId = sm.getSnapshot().clip!.instanceId;
    expect(holdId).not.toBe(sleepInstanceId);
    sm.tick(1_207_000);
    expect(sm.getSnapshot().state).toBe('sleep');
    expect(sm.getSnapshot().clip?.clipId).toBe('02_sleep__01_doze_off');
    expect(sm.getSnapshot().clip?.instanceId).toBe(holdId); // frozen on eyes-closed last frame

    // Agent work arrives while sleeping: MUST play full ~5s wake stretch before entering active clip!
    sm.setAggregated(
      { state: 'searching', isConnected: true, activeSessionCount: 1, tooltipText: '检索中' },
      1_210_000
    );
    expect(sm.getSnapshot().state).toBe('wake');
    expect(sm.getSnapshot().clip?.clipId).toBe('02_sleep__02_wake_stretch');

    // Still waking at +4.9s
    sm.tick(1_214_900);
    expect(sm.getSnapshot().clip?.clipId).toBe('02_sleep__02_wake_stretch');

    // At +4.96s wake finishes -> immediately enters visor_search
    sm.tick(1_214_960);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__visor_search');
  });

  it('keeps coding/reading hook states cleanly parked on idle while queueing celebrate and celebrate_big', () => {
    const sm = new PetStateMachine(0);

    // coding & reading preserve hook state/tooltip while intentionally staying on 01_idle__stand_loop
    sm.setAggregated(
      { state: 'coding', isConnected: true, activeSessionCount: 1, tooltipText: '写代码中' },
      1000
    );
    expect(sm.getSnapshot().state).toBe('coding');
    expect(sm.getSnapshot().tooltipText).toBe('写代码中');
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    sm.setAggregated(
      { state: 'reading', isConnected: true, activeSessionCount: 1, tooltipText: '阅读中' },
      2000
    );
    expect(sm.getSnapshot().state).toBe('reading');
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // Active work_oneshot (running -> confirm_cheer) is non-interruptible and plays queued celebrate next
    sm.setAggregated(
      { state: 'running', isConnected: true, activeSessionCount: 1, tooltipText: '运行命令中' },
      3000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__confirm_cheer');

    sm.setAggregated(
      { state: 'celebrate', isConnected: true, activeSessionCount: 1, tooltipText: '完成' },
      4500
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__confirm_cheer');

    // Even if aggregator already returned to idle before confirm_cheer ends, queued celebrate still plays!
    sm.setAggregated(
      { state: 'idle', isConnected: true, activeSessionCount: 0, tooltipText: '待命中' },
      6000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__confirm_cheer');

    sm.tick(7960);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__cheer_jump');

    // After ~5s cheer_jump completes -> back to idle_loop
    sm.tick(12_920);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // celebrate_big triggers sparkle_clap
    sm.setAggregated(
      { state: 'celebrate_big', isConnected: true, activeSessionCount: 1, tooltipText: '大功告成' },
      14_000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__sparkle_clap');
  });

  it('handles C-group waiting cooldown, error sigh, and seamless oneshot replay', () => {
    const sm = new PetStateMachine(0, {
      waitingRepeatMinMs: 10_000,
      waitingRepeatMaxMs: 10_000
    });

    // thinking replays seamlessly with incremented instanceId
    sm.setAggregated(
      { state: 'thinking', isConnected: true, activeSessionCount: 1, tooltipText: '思考中' },
      1000
    );
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__armfold_think');
    const firstThinkId = sm.getSnapshot().clip!.instanceId;
    sm.tick(5960);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__armfold_think');
    expect(sm.getSnapshot().clip!.instanceId).toBeGreaterThan(firstThinkId);

    // waiting_user plays wave_hello (~5s), then rests in idle_loop for 10s before repeating
    sm.setAggregated(
      { state: 'waiting_user', isConnected: true, activeSessionCount: 1, tooltipText: '等你回复' },
      7000
    );
    sm.tick(10_920); // finish current armfold_think -> enter wave_hello
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__wave_hello');

    sm.tick(15_880); // wave_hello ends -> rest in idle_loop
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(25_879);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(25_880); // 10s elapsed -> prompts again
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__wave_hello');

    // waiting_user_maybe -> call_then_droop
    sm.setAggregated(
      { state: 'waiting_user_maybe', isConnected: true, activeSessionCount: 1, tooltipText: '疑似等你' },
      27_000
    );
    sm.tick(30_840);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__call_then_droop');

    // error -> flustered_sigh
    sm.setAggregated(
      { state: 'error', isConnected: true, activeSessionCount: 1, tooltipText: '出错啦' },
      32_000
    );
    sm.tick(35_800);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__flustered_sigh');
  });

  it('handles D-group greeting, removed pet/drag pose switches, and 2-tier settled poke combos', () => {
    const settledEvents: string[] = [];
    const sm = new PetStateMachine(0, {
      pokeSettleMs: 650,
      onPokeSettled: (ev) => settledEvents.push(ev)
    });

    // Startup greeting -> wave_hello (~5s)
    sm.triggerGreeting(100);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__wave_hello');
    sm.tick(5060);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // Pet & drag do NOT switch poses
    expect(sm.handleInteraction('pet', 5100).interaction).toBeNull();
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.handleInteraction('drag_start', 5200);
    expect(sm.getSnapshot().pose).not.toBe('dangle');
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.handleInteraction('drag_end', 5500);

    // 2 pokes -> settles after 650ms -> startled_jump (~4s)
    sm.handleInteraction('poke', 6000);
    sm.handleInteraction('poke', 6200);
    sm.tick(6849);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(6850);
    expect(settledEvents).toEqual(['poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__startled_jump');
    sm.tick(10_850);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 3 pokes -> settles after 650ms -> pout_stomp (~5s)
    sm.handleInteraction('poke', 12_000);
    sm.handleInteraction('poke', 12_150);
    sm.handleInteraction('poke', 12_300);
    sm.tick(12_950);
    expect(settledEvents).toEqual(['poked', 'angry']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__pout_stomp');
  });

  it('draws E-group idle random clips every 30-90s exclusively from the idle pool without repeats', () => {
    const allowed = new Set([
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
    const demo = sm.setManualClip('03_action__cat_knead', '小猫踩奶', 1000, 5000);
    expect(demo.clip?.clipId).toBe('03_action__cat_knead');
    expect(demo.tooltipText).toContain('小猫踩奶');

    expect(sm.tick(5999).clip?.clipId).toBe('03_action__cat_knead');
    const expired = sm.tick(6000);
    expect(sm.getManualPose()).toBeNull();
    expect(expired.clip?.clipId).toBe('01_idle__stand_loop');

    sm.setManualPose('heart', 'shy', '害羞开心撒娇', 8000, 4500);
    const back = sm.notifyHookActivity(9000);
    expect(sm.getManualPose()).toBeNull();
    expect(back.pose).toBe('idle');

    // Chained manual sequence (excited_pump -> idle loop x2 -> wipe_brow -> idle)
    const seqStart = sm.setManualSequence(
      [
        '03_action__excited_pump',
        '01_idle__stand_loop',
        '03_action__wipe_brow'
      ],
      '展示序列',
      10_000
    );
    expect(seqStart.clip?.clipId).toBe('03_action__excited_pump');
    sm.tick(13_960);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(19_920); // still in 2nd loop cycle
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(25_880); // 2 cycles done -> wipe_brow
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__wipe_brow');
    sm.tick(29_840); // wipe_brow done -> idle
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    expect(sm.getManualPose()).toBeNull();
  });

  it('waits for renderer ended/loop_boundary events on manual sequences before fallback grace expires', () => {
    const sm = new PetStateMachine(0, { clipFallbackGraceMs: 2500 });
    sm.setManualSequence(
      [
        '03_action__curious_tilt',
        '01_idle__stand_loop',
        '03_action__sparkle_clap'
      ],
      '序列展示',
      1000,
      2
    );

    // At 5400ms (past nominal 3.96s enter due to video decode time), must NOT prematurely cut
    sm.tick(5400);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__curious_tilt');

    // Renderer reports real end of first clip -> smoothly transitions to loop
    const enterInst = sm.getSnapshot().clip!.instanceId;
    sm.handleClipEvent({
      type: 'ended',
      clipId: '03_action__curious_tilt',
      instanceId: enterInst,
      now: 5500
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    expect(sm.getSnapshot().clip?.transition).toBe('cut');

    // 1st loop boundary keeps playing 2nd loop
    const loopInst = sm.getSnapshot().clip!.instanceId;
    sm.handleClipEvent({
      type: 'loop_boundary',
      clipId: '01_idle__stand_loop',
      instanceId: loopInst,
      now: 11_500
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 2nd loop boundary cleanly advances to final clip
    sm.handleClipEvent({
      type: 'loop_boundary',
      clipId: '01_idle__stand_loop',
      instanceId: loopInst,
      now: 17_500
    });
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__sparkle_clap');
    expect(sm.getSnapshot().clip?.transition).toBe('cut');

    const exitInst = sm.getSnapshot().clip!.instanceId;
    sm.handleClipEvent({
      type: 'ended',
      clipId: '03_action__sparkle_clap',
      instanceId: exitInst,
      now: 21_500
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

    // 1. Interrupt running work_oneshot -> immediately returns to 01_idle__stand_loop, holds idle during 650ms settle,
    // keeps same instanceId on rapid 2nd poke, settles to startled_jump, and resumes running afterward.
    const runningAgg = { state: 'running' as const, isConnected: true, activeSessionCount: 1, tooltipText: '运行命令中' };
    sm.setAggregated(runningAgg, 1000);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__confirm_cheer');

    const poke1 = sm.handleInteraction('poke', 2500);
    expect(poke1.wokeFromSleep).toBe(false);
    expect(poke1.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(poke1.snapshot.clip?.transition).toBe('cut');
    const idleInstanceAfterPoke1 = poke1.snapshot.clip!.instanceId;

    // Periodic Hook polls / ticks during the 650ms settle window must NOT preempt 01_idle__stand_loop
    sm.setAggregated(runningAgg, 2700);
    sm.tick(2700);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    const poke2 = sm.handleInteraction('poke', 2800);
    expect(poke2.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(poke2.snapshot.clip?.instanceId).toBe(idleInstanceAfterPoke1);

    sm.tick(3449);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(3450);
    expect(settledEvents).toEqual(['poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__startled_jump');

    // Once startled_jump (~4s) finishes, live running state resumes cleanly
    sm.tick(7410);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__confirm_cheer');

    // 2. Interrupt searching clip with 3 rapid pokes -> 01_idle__stand_loop -> pout_stomp
    const idleAgg = { state: 'idle' as const, isConnected: true, activeSessionCount: 0, tooltipText: '待命中' };
    sm.setAggregated(idleAgg, 8000);
    sm.tick(12_370); // confirm_cheer finishes -> idle_loop
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    const searchAgg = { state: 'searching' as const, isConnected: true, activeSessionCount: 1, tooltipText: '搜索中' };
    sm.setAggregated(searchAgg, 19_000);
    expect(sm.getSnapshot().clip?.clipId).toBe('03_action__visor_search');

    sm.setAggregated(idleAgg, 20_100);
    const pokeSearch = sm.handleInteraction('poke', 20_200);
    expect(pokeSearch.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    sm.handleInteraction('poke', 20_350);
    sm.handleInteraction('poke', 20_500);
    sm.tick(21_150);
    expect(settledEvents).toEqual(['poked', 'angry']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__pout_stomp');

    // 3. Interrupt poke_oneshot itself while pout_stomp is playing -> 01_idle__stand_loop -> settles to poked
    const pokeInterrupt = sm.handleInteraction('poke', 22_000);
    expect(pokeInterrupt.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(pokeInterrupt.snapshot.interaction).toBeUndefined();
    sm.tick(22_650);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__startled_jump');
    sm.tick(26_650);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 4. Interrupt idle_random_oneshot -> 01_idle__stand_loop -> settles to poked
    sm.tick(56_650);
    expect(sm.getSnapshot().clip?.clipId).not.toBe('01_idle__stand_loop');
    const pokeIdleRand = sm.handleInteraction('poke', 57_000);
    expect(pokeIdleRand.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(57_650);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked', 'poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__startled_jump');
    sm.tick(61_650);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');

    // 5. Interrupt manual_demo -> clears manualOverride and cuts to 01_idle__stand_loop -> 3 pokes -> angry
    sm.setManualClip('04_emote__shy_sway', '害羞开心撒娇', 70_000, 5000);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__shy_sway');
    const pokeManual = sm.handleInteraction('poke', 71_000);
    expect(sm.getManualPose()).toBeNull();
    expect(pokeManual.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    expect(pokeManual.snapshot.tooltipText).toBe('待命中');
    sm.handleInteraction('poke', 71_100);
    sm.handleInteraction('poke', 71_200);
    sm.tick(71_850);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked', 'poked', 'angry']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__pout_stomp');

    // 6. Sleep holding -> poke wakes via wake_stretch (no poke combo); poking again during wake cuts to idle_loop
    sm.tick(77_850);
    expect(sm.getSnapshot().clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(677_850);
    sm.tick(683_850);
    expect(sm.getSnapshot().state).toBe('sleep');
    const wakeRes = sm.handleInteraction('poke', 685_000);
    expect(wakeRes.wokeFromSleep).toBe(true);
    expect(wakeRes.snapshot.clip?.clipId).toBe('02_sleep__02_wake_stretch');
    expect(settledEvents.length).toBe(5);

    const pokeDuringWake = sm.handleInteraction('poke', 685_500);
    expect(pokeDuringWake.wokeFromSleep).toBe(false);
    expect(pokeDuringWake.snapshot.clip?.clipId).toBe('01_idle__stand_loop');
    sm.tick(686_150);
    expect(settledEvents).toEqual(['poked', 'angry', 'poked', 'poked', 'angry', 'poked']);
    expect(sm.getSnapshot().clip?.clipId).toBe('04_emote__startled_jump');
  });
});
