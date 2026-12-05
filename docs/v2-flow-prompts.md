# Antigravity Pet v2 — Google Flow (`omni_1_2_flash`) 提示词库与调用规范

> 本文件专为 **Google Flow (`omni_1_2_flash`) 首尾帧模式 (`i2v` + `initial_frame` + `end_frame`)** 定制，仅包含最稳、抽卡成本最低的 **`A → A` 单段闭环动作**（复杂持续循环态如睡觉/敲代码/阅读暂缓，后续观察完 `dsh-pet` 体验后再决策）。

---

## 1. Google Flow 首尾帧最优提示词铁律（与国内豆包/可灵的关键区别）

1. **优先英文提示词**：Google Flow（Veo / Omni）对英文电影机位词和 2D 动画动力学词的遵循度明显高于中文。
2. **不要重复堆砌外貌和服装描述**：首尾帧像素已经给模型看过了，再大段描述“蓝紫渐变波浪长发、深蓝露肩上衣、白袜厚底鞋”反而容易跟原图像素打架导致细节重绘漂移。**把 80% 篇幅留给纯粹的动作过程与节奏（kinetics & pacing）**。
3. **显式锁死机位、纯绿背景与静音**：
   - 必须显式关闭运镜（`Static locked-off tripod camera, fixed frame, zero pan, zero zoom`）；
   - 必须锁死绿幕与无影（`Solid uniform #00FF00 chroma key green screen background stays completely frozen, flat lighting, no floor shadow`）；
   - **必须显式静音/闭嘴**（`Silent, no dialogue, no lip movement, no sound effects`），否则 Flow 会默认脑补配音并强行让角色张嘴乱说话。
4. **禁用 `creative-director` 润色工具**：调用 `gflow_generate_video` 时 **绝对不要传 `tools: [{"name": "creative-director"}]`**，否则它会自动加电影运镜、立体光影和背景氛围，直接毁掉纯绿幕和静态机位。
5. **75 分工程兜底放行**：`omni_1_2_flash` 首尾帧为软条件引导，只要**动作可爱、脸和异色瞳没崩、没切出画幅**即可直接放行，微偏移/绿幕偏色/首尾几像素差由本地 `step02–step04` 与前端 180ms crossfade 吞掉。

---

## 2. `gflow` MCP 标准调用参数模板

- **固定首尾帧底图**（`initial_frame` 与 `end_frame` 传同一张）：
  `c:\Users\24402\Antigravity\antigravity-pet\character\v2_refs\gemini_pure_chibi_flow_16x9.png`
- **推荐参数**：
  ```json
  {
    "mode": "i2v",
    "model": "omni_1_2_flash",
    "aspect": "16:9",
    "duration": 5,
    "count": 1,
    "initial_frame": "c:\\Users\\24402\\Antigravity\\antigravity-pet\\character\\v2_refs\\gemini_pure_chibi_flow_16x9.png",
    "end_frame": "c:\\Users\\24402\\Antigravity\\antigravity-pet\\character\\v2_refs\\gemini_pure_chibi_flow_16x9.png",
    "prompt": "<下方任意一条英文提示词>"
  }
  ```
- **避坑提醒**：
  - `mode="i2v"` 时**不可**同时传 `reference_images` 或 `reference_entities`（互斥，会报错）；
  - `omni_1_2_flash` 带 `end_frame` 时 `duration` 支持 `3–10` 秒，**强烈推荐 `4–6` 秒**（短时长角色最稳、抽卡成功率最高）；
  - **禁止**对失败的模糊扣费任务自动重发（遵守 `gflow` `reconcile` 规则）。

---

## 3. 固定前后缀结构（已内嵌到下方每条即用提示词中）

- **固定头**：`Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged.`
- **固定尾**：`Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.`

---

## 4. MVP 10 条即用单段动作提示词（全 `A → A`，按推荐优先级排序）

### 01. `01_idle__stand_loop`（主待机呼吸｜推荐 `duration: 6`）
- **用途**：`idle` 主循环（全库最优先验证）
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. Seamless idle loop: the chibi girl breathes gently with a subtle chest and shoulder rise-and-fall, blinks naturally twice with soft eyes, tilts her head slightly to one side at 2 seconds and gently back upright at 4.5 seconds, while her ahoge and fluffy cat tail sway softly. Both feet remain planted at the center with zero drift. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 02. `02_thinking__chin_pose`（歪头思考｜推荐 `duration: 5`）
- **用途**：`thinking` 状态（纯演技无道具，极稳）
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl raises one small hand to tap a finger lightly against her chin and tilts her head thoughtfully. From 1 to 3.8 seconds, she holds the cute pondering pose, blinking slowly while looking slightly upward in concentration as her cat tail swishes slowly. From 3.8 to 5 seconds, she lowers her arm and straightens her head. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 03. `03_waiting__wave_friendly`（元气挥手呼唤｜推荐 `duration: 5`）
- **用途**：`waiting_user` / `wake` 状态
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl brightens with an eager smile and raises one arm to wave toward the viewer. From 1 to 3.8 seconds, she waves her small hand cheerfully side to side in a friendly greeting, her cat ears twitching happily and her cat tail wagging gently while her feet stay planted in place. From 3.8 to 5 seconds, she lowers her arm smoothly. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 04. `04_celebrate__cheer_jump`（开心小跳欢呼｜推荐 `duration: 5`）
- **用途**：`celebrate` / `celebrate_big` 状态
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.8 seconds, the chibi girl bends her knees slightly in joyful anticipation. From 0.8 to 3.2 seconds, she does a light, modest happy hop straight up in place, raising both small arms upward in cheer with joyful closed-eye happy smile and lively bouncing hair and cat tail—keeping her ahoge and fingertips well below the top edge. From 3.2 to 5 seconds, she lands softly on the exact same spot, opens her eyes smiling, and lowers both arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 05. `05_error__flustered_sigh`（慌张捂脸/扶额叹气｜推荐 `duration: 5`）
- **用途**：`error` 状态（无特效无文字，纯情绪表演）
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl looks startled and flustered, raising both small hands to press gently against her cheeks with worried wide eyes and drooping cat ears. From 1 to 3.6 seconds, she shakes her head slightly side to side in cute panic and lets her shoulders slump in a tiny tired sigh, her cat tail drooping gently. From 3.6 to 5 seconds, she steadies herself, lifts her posture, and lowers both hands. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 06. `06_petted__shy_happy`（摸头害羞甜笑｜推荐 `duration: 5`）
- **用途**：`petted` 摸头交互
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, soft pink blush blooms on the chibi girl's cheeks as she closes her eyes into happy curved arcs and tucks her shoulders slightly. From 1 to 3.8 seconds, she clasps both small hands happily near her chest and sways gently left and right in bashful delight, her cat ears flattening slightly in comfort and her cat tail wagging happily. From 3.8 to 5 seconds, she opens her eyes and relaxes her arms back down. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 07. `07_poked__startled_look`（轻戳一激灵｜推荐 `duration: 4`）
- **用途**：`poked` 单击戳一戳交互
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.7 seconds, the chibi girl reacts to a gentle poke with a quick cute startle: her shoulders pop up slightly, her eyes widen in brief surprise, her cat ears perk straight up, and her ahoge flicks. From 0.7 to 2.8 seconds, she blinks twice with a curious playful look toward the viewer and gives a tiny twitch of her cat tail. From 2.8 to 4 seconds, her expression softens back into a calm smile. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 08. `08_angry__pout_stomp`（连戳傲娇正面叉腰跺脚｜推荐 `duration: 5`）
- **用途**：`angry` / `poked_many` 连戳生气交互
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. Keeping her body and face oriented straight forward directly toward the viewer the entire time with zero sideways turning: from 0 to 0.9 seconds, the chibi girl furrows her brows, puffs her cheeks into a fierce cute pout, and plants both small hands firmly on her hips while glaring straight ahead. From 0.9 to 3.6 seconds, facing squarely front, she gives two crisp, energetic little stomps straight down in place (alternating right then left foot) toward the viewer as her cat ears perk stiffly and her fluffy cat tail lashes briskly behind her, body staying strictly centered with zero horizontal drift. From 3.6 to 5 seconds, her expression softens, she relaxes her puffed cheeks, and smoothly lowers both arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 09. `09_idle__stretch_yawn`（大伸懒腰打哈欠｜推荐 `duration: 6`）
- **用途**：`stretch` / `yawn` 待机小动作
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1.5 seconds, the chibi girl slowly raises both small arms overhead to stretch comfortably. From 1.5 to 4.2 seconds, she holds a cozy full-body stretch with eyes gently closed and a cute little yawn, arching slightly while keeping her fingertips and ahoge well inside the upper green margin, her cat tail curling softly. From 4.2 to 6 seconds, she lowers both arms, blinks awake softly, and settles back into place. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 10. `10_idle__twirl_360`（拎裙原地轻盈转圈｜推荐 `duration: 6`）
- **用途**：招牌待机彩蛋动作
- **Prompt（直接复制）**：
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl playfully pinches the sides of her skirt with a bright smile. From 1 to 4.5 seconds, she performs one smooth, graceful 360-degree spin strictly in place around her center foot axis, her wavy blue-to-purple hair, skirt frills, and fluffy cat tail flaring gently with the rotation, zero horizontal drift. From 4.5 to 6 seconds, she faces front again, releases her skirt gently, and settles with a happy wink-and-smile. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

---

## 5. 老 WebP 迁移重做 11 条（清零剩余 11 条旧 WebP，19/19 全量纯 Q 化）

> 编号 `11–19` 均为高成功率 `A → A` 单段闭环（零复杂道具穿模）；`20_sleep__01_enter` 仅传首帧 `A` 落到闭眼站立打瞌睡末帧 `B`，再抽其末帧 PNG 作 `21_sleep__02_exit` 的 `initial_frame` 实现 `B → A` 无缝接力。

### 11. `11_searching__look_around`（查探张望｜`duration: 5`｜替代 `05_action__inspect_magnifying_glass`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.9 seconds, the chibi girl leans slightly forward curiously and raises one small hand above her eyebrows in a cute searching visor gesture. From 0.9 to 3.8 seconds, keeping her feet planted at center, she peers attentively to the left, then smoothly sweeps her curious gaze to the right as if searching for clues, her cat ears twitching alertly and her cat tail swaying lightly. From 3.8 to 5 seconds, she straightens up with a soft smile and lowers her hand. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 12. `12_running__status_check`（专注运行核查｜`duration: 5`｜替代 `05_action__check_tablet`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.9 seconds, the chibi girl focuses intently straight ahead and raises one small hand in front of her chest. From 0.9 to 3.7 seconds, she makes two neat, crisp tapping and swiping motions in the air in front of her as if checking live progress with no floating objects or UI, blinking attentively, then gives a satisfied confident nod with a tiny cheerful fist pump. From 3.7 to 5 seconds, she relaxes her hand smoothly back to her side. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 13. `13_waiting_sad__call_droop`（呼唤后委屈低落｜`duration: 5`｜替代 `06_emote__call_then_sad`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1.4 seconds, the chibi girl eagerly raises one small hand and gives two hopeful little waves forward to call for attention. From 1.4 to 3.7 seconds, receiving no reply, she lowers her arm, her cat ears droop downward, her eyes turn puppy-sad with a tiny pout, and she bows her head slightly with slumped shoulders and a drooping cat tail. From 3.7 to 5 seconds, she perks her head and ears back up with a gentle smile. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 14. `14_coding__01_enter`（敲代码入场打气｜`duration: 4`｜替代 `02_coding__01_enter_from_stand`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.8 seconds, the chibi girl perks up enthusiastically with determined sparkling eyes and lifts both small hands into cute clenched fists near her chest. From 0.8 to 2.9 seconds, she gives an energetic little double fist pump in place to fire herself up for coding, her cat ears perking sharply and her cat tail swishing briskly, feet firmly planted at center. From 2.9 to 4 seconds, she relaxes her hands down smoothly while keeping a focused smile. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 15. `15_coding__02_loop`（敲代码虚空打字循环｜`duration: 5`｜替代 `02_coding__02_loop`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. Seamless energetic coding loop: from 0 to 0.7 seconds, the chibi girl leans slightly forward with focused determined eyes and raises both small hands to chest height. From 0.7 to 4.3 seconds, she enthusiastically mimics rapid air-typing with alternating little hand and finger movements in front of her (no keyboard or props), bobbing her head gently to the typing rhythm while blinking intently and wagging her cat tail steadily, feet planted strictly at center. From 4.3 to 5 seconds, she lowers both hands smoothly back to rest. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 16. `16_coding__03_exit`（敲代码擦汗收工｜`duration: 4`｜替代 `02_coding__03_exit_to_stand`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.9 seconds, the chibi girl lets out a relieved relaxed sigh and raises one small hand gently to her forehead. From 0.9 to 2.8 seconds, she playfully wipes her brow with happy closed curved eyes and a proud satisfied smile, her shoulders relaxing and her cat tail swaying lazily. From 2.8 to 4 seconds, she opens her eyes smiling and lowers her arm smoothly. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 17. `17_reading__01_enter`（阅读入场专注｜`duration: 4`｜替代 `03_reading__01_enter_from_stand`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.9 seconds, the chibi girl perks up curiously with wide attentive eyes and brings both small hands gently together near her chest. From 0.9 to 2.9 seconds, she leans slightly forward with a scholarly curious tilt of her head, blinking attentively as if opening a document to study (no book or props), her cat ears angled forward attentively. From 2.9 to 4 seconds, she straightens gently and lowers both hands. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 18. `18_reading__02_loop`（阅读扫读点头循环｜`duration: 5`｜替代 `03_reading__02_loop`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. Seamless calm reading loop: from 0 to 0.7 seconds, the chibi girl clasps both small hands lightly in front of her waist with a calm studious expression. From 0.7 to 4.3 seconds, she gazes slightly downward and scans her eyes smoothly left to right as if reading carefully (no book or props), giving two gentle thoughtful nods while blinking softly as her cat tail sways slowly, feet firmly planted at center. From 4.3 to 5 seconds, she looks back forward and relaxes her hands. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 19. `19_reading__03_exit`（阅读恍然大悟｜`duration: 4`｜替代 `03_reading__03_exit_to_stand`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.9 seconds, the chibi girl's eyes light up brightly in sudden realization with a delighted smile. From 0.9 to 2.8 seconds, she gives one cute joyful little clap of both small hands in front of her chest and nods happily as if she just understood everything, her ahoge bouncing and cat tail wagging cheerfully. From 2.8 to 4 seconds, she smoothly lowers both arms back to her sides. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 20. `20_sleep__01_enter`（犯困揉眼进入站立闭眼打瞌睡｜`duration: 5`｜**仅传 `initial_frame=A`，不传 `end_frame`**｜替代 `04_sleep__01_enter_from_stand`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1.6 seconds, the chibi girl grows sleepy, gently raises one small hand to rub her eye with heavy drooping eyelids, and lets out a quiet tiny yawn. From 1.6 to 3.6 seconds, she lowers her arm, closes both eyes peacefully, tilts her head slightly downward in a cozy standing doze, her cat ears drooping softly and her hands resting quietly at her sides while both feet stay planted at center. From 3.6 to 5 seconds, she remains completely still and peacefully asleep standing in place with eyes gently closed and soft calm expression, ready to hold the final frame. Stay fully inside the frame with generous green margin. Silent, no dialogue, no lip movement, no sound effects.
```

### 21. `21_sleep__02_exit`（惊醒睁眼高举伸懒腰｜`duration: 5`｜**`initial_frame` = `20` 末帧 PNG，`end_frame` = `A`**｜替代 `04_sleep__02_exit_to_stand`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. Starting from the peaceful eyes-closed standing doze of the first frame: from 0 to 1 second, the chibi girl wakes up with a cute little blink, lifting her head and perking her cat ears up. From 1 to 3.4 seconds, she raises both small arms overhead into a cozy happy morning stretch with a refreshed smile while keeping her fingertips and ahoge well inside the upper green margin, her cat tail curling happily and feet planted strictly at center. From 3.4 to 5 seconds, she lowers both arms smoothly and settles alertly with a bright cheerful smile. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```
