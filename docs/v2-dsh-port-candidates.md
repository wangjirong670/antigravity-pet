# Antigravity Pet v2 — `dsh-pet` 高成功率动作移植清单（Google Flow `omni_1_2_flash`）

> 本文档从 `dsh-pet` 的 108 条 10 秒动作提示词中，结合 [AGENTS.md](file:///c:/Users/24402/Antigravity/antigravity-pet/AGENTS.md) 与 [v2-flow-prompts.md](file:///c:/Users/24402/Antigravity/antigravity-pet/docs/v2-flow-prompts.md) 的 v2 规范，筛选出**最容易稳定移植到纯 Q 版 Gemini 娘（~2.4 头身、猫耳、呆毛、蓝紫双丸子波浪长发、左红右黄异色瞳、右侧四角星发饰、蓝紫渐变蓬松猫尾）**的 **14 条单段 `A → A` 动作**。
>
> - **严格排除**：`v2-flow-prompts.md` 已覆盖的 `01–10` MVP 动作、多段持续态（睡觉/读书/写代码 `enter/loop/exit`）、复杂大道具、多角色/小动物、节日大餐桌、大量文字气泡、以及鲸鱼专属设定（已统一替换为**蓬松猫尾**或**四角星挂坠**）。
> - **调用规范**：沿用 `v2-flow-prompts.md` 的固定 `initial_frame` + `end_frame`（`gemini_pure_chibi_flow_16x9.png`）、`duration: 4–6`、禁用 `creative-director`。

---

## 1. 精选移植总览表（Tier A × 10 + Tier B × 4）

| # | 原 `dsh-pet` 动作 | 适配 Gemini 娘 Clip ID | 映射状态 / 动作 (`types.ts`) | Tier | 推荐时长 | 为什么好移植（Flow 稳点） |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| 11 | 点击回应-挠痒咯咯笑 | `11_idle__tickle_giggle` | `InteractionState: 'petted'` / `'poked'` | **A** | `5s` | 纯肢体缩肩、扭腰与闭眼偷笑，零道具、双脚锁死原点 |
| 12 | 打瞌睡被惊醒 | `12_idle__doze_startle` | `PetState: 'sleep'` / `'wake'` / `'waiting_user_maybe'` | **A** | `5s` | 小鸡啄米点头 + 一激灵睁眼竖耳，纯表情与头部节奏，极稳 |
| 13 | 悠闲哼歌 | `13_idle__hum_sway` | `PetState: 'idle'` / `'celebrate'` | **A** | `5s` | 去掉飘浮音符粒子，保留闭嘴轻晃、打拍子与猫尾摇摆，抠像零噪点 |
| 14 | 东张西望 | `14_searching__look_around` | `PetState: 'searching'` / `'waiting_user_maybe'` | **A** | `5s` | 改为 `A → A` 对称回正：手搭凉棚左望→右望→回正，直接补齐 `searching` |
| 15 | 女仆屈膝礼仪 | `15_idle__curtsy_bow` | `PetState: 'wake'` / `'waiting_user'` | **A** | `5s` | 去掉围裙改为轻捏褶裙两侧做礼貌屈膝礼，重心上下幅度可控 |
| 16 | 用鲸鱼尾巴拍打地面 | `16_idle__tail_swish_pat` | `IdleActionId: 'tail'` / `'angry'` | **A** | `5s` | 鲸尾替换为**蓬松猫尾**，抱胸微鼓嘴+猫尾左右轻拍，精准补齐 `tail` |
| 17 | 原地左转奔跑 / 踏步 | `17_running__sprint_in_place` | `PetState: 'running'` / `'working'` | **A** | `5s` | 去掉复杂 135° 绊倒，收敛为正前倾原地小碎步慢跑，稳稳补齐 `running` |
| 18 | 碰撞回应-眩晕扶额 | `18_error__dizzy_facepalm` | `PetState: 'error'` / `InteractionState: 'dragged'` | **A** | `5s` | 去掉绕头金星/汗珠特效，保留晕眩晃头+单手扶额+甩头清醒，零穿模 |
| 19 | 原地重力下蹲压缩 | `19_idle__squish_bounce` | `InteractionState: 'poked'` / `IdleActionId: 'sit'` | **A** | `4s` | Q 版极佳的 Squash & Stretch：原地蹲缩成一团再 Q 弹起身 |
| 20 | 可爱宅舞 / 摇摆舞 | `20_idle__idol_sway_dance` | `PetState: 'celebrate_big'` / `'celebrate'` | **A** | `6s` | 浓缩为 6 秒：胸前比心歪头 + 轻快原地小弹跳 + wink 收尾，无飞吻破嘴型风险 |
| 21 | 工作状态-忙碌点按 | `21_coding__air_typing` | `PetState: 'coding'` / `'working'` | **B** | `5s` | 去掉实体电脑与 4 旋转图标，改为身前**虚空键盘高速盲打**，极稳补齐 `coding` |
| 22 | 原地专心玩魔方 | `22_idle__star_charm_play` | `IdleActionId: 'star_toss'` / `'thinking'` | **B** | `5s` | 魔方替换为**单颗小发光四角星挂坠**：掌心浮现→轻抛接住→消散，精准补齐 `star_toss` |
| 23 | 吃 Token | `23_celebrate__eat_token` | `PetState: 'celebrate'` / `'working'` | **B** | `5s` | 浓缩为**单颗蓝色发光小 Token**：面前浮现→捧起咬一口幸福鼓腮→满足收手 |
| 24 | 鲸鱼吐泡泡特效 | `24_idle__blow_bubbles` | `PetState: 'idle'` / `'waiting_user_maybe'` | **B** | `5s` | 轻吹 2–3 颗半透明小泡泡在安全区内缓缓飘起消散，纯洁可爱且不挡脸 |

---

## 2. 即用英文提示词（Google Flow `omni_1_2_flash`）

> 以下每条均已内嵌 [v2-flow-prompts.md](file:///c:/Users/24402/Antigravity/antigravity-pet/docs/v2-flow-prompts.md) 的**固定头**与**固定尾**，不重复堆砌外貌服饰描述，80% 篇幅聚焦动作动力学与时间节奏，且强制闭嘴静音。

### 11. `11_idle__tickle_giggle`（挠痒咯咯笑｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl reacts as if lightly tickled at her waist: her shoulders hunch up, her eyes squeeze into happy curved arcs, and a playful closed-mouth giggle grin appears. From 1 to 3.6 seconds, she twists her torso playfully side to side in place with bobbing shoulders and a wagging cat tail, keeping one small hand near her waist while both feet stay planted at the center. From 3.6 to 5 seconds, she straightens up, gives a cheeky wink, and lowers her hand. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 12. `12_idle__doze_startle`（打瞌睡惊醒｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 2.4 seconds, the chibi girl fights off sleepiness: her eyelids droop heavily and her head nods downward twice in slow cute bobs while her ahoge and cat tail droop slightly. From 2.4 to 3.3 seconds, she suddenly jolts awake with a quick electric startle—her head snaps up, her eyes pop wide open, her cat ears perk straight up, and her ahoge springs upright well below the top margin. From 3.3 to 5 seconds, she blinks bashfully, raises one hand briefly to pat the back of her head, then lowers her arm smoothly. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 13. `13_idle__hum_sway`（悠闲哼歌轻晃｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl closes her eyes into soft happy crescents with a gentle closed-mouth smile and raises both small hands slightly in front of her chest. From 1 to 3.8 seconds, she sways her head and upper body smoothly left and right to an upbeat inner rhythm, tapping her fingers lightly in the air while her ahoge and fluffy cat tail swing cheerfully in time, both feet anchored in place. From 3.8 to 5 seconds, her swaying slows down, she opens her eyes softly, and lowers both hands. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 14. `14_searching__look_around`（东张西望搜寻｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl raises one small hand to shade her brow in a cute scouting gesture and turns her head to look curiously toward the left. From 1 to 2.5 seconds, she leans slightly forward while peering left with attentive heterochromatic eyes, her cat tail swaying gently for balance. From 2.5 to 4 seconds, she pivots her upper body and head smoothly toward the right to scan the other side curiously, keeping both feet planted at the center. From 4 to 5 seconds, she turns back to face front and lowers her hand. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 15. `15_idle__curtsy_bow`（拎裙优雅屈膝礼｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl smiles warmly and lightly pinches the sides of her skirt with both small hands. From 1 to 3.5 seconds, she bends her knees gently and dips her upper body slightly forward in a polite, graceful chibi curtsy bow while keeping her feet centered well above the bottom margin and her cat tail curling neatly behind her. From 3.5 to 5 seconds, she rises smoothly back to full height and releases her skirt gently to her sides. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 16. `16_idle__tail_swish_pat`（抱胸摇猫尾轻拍｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl folds both small arms across her chest and puffs a mild, cute pout with slightly narrowed eyes. From 1 to 3.8 seconds, she holds the cross-armed pose while her fluffy blue-to-purple cat tail swings prominently out behind her, swishing and tapping rhythmically side to side in impatience as her cat ears twitch, her feet staying completely still at the center. From 3.8 to 5 seconds, her expression softens, her cat tail settles calmly behind her, and she unfolds her arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 17. `17_running__sprint_in_place`（元气原地小跑｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.8 seconds, the chibi girl leans slightly forward with determined bright eyes and bends both arms at her sides in a ready-to-run posture. From 0.8 to 3.8 seconds, she performs a brisk, energetic in-place jog strictly anchored at the center point—alternating light high steps in place and pumping her bent arms back and forth while her hair, ahoge, and cat tail bounce rhythmically with zero horizontal drift. From 3.8 to 5 seconds, she slows her steps to a stop, straightens her posture, and relaxes her arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 18. `18_error__dizzy_facepalm`（晕眩晃头扶额｜Tier A｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl wobbles slightly in place as if bumped, squeezing her eyes shut with a dizzy grimace and raising one small hand to press against her forehead. From 1 to 3.6 seconds, she sways her head slowly left and right in cute dizziness with her knees slightly bent and cat ears drooping, keeping both feet planted at the center. From 3.6 to 5 seconds, she lowers her hand, gives her head a quick brisk shake to clear the cobwebs, and blinks her eyes back into clear focus. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 19. `19_idle__squish_bounce`（Q弹下蹲压缩回弹｜Tier A｜`duration: 4`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1.2 seconds, the chibi girl squishes straight down into a compact, cute low crouch in place—bending both knees deeply, tucking her arms close to her sides, and widening her eyes in comical surprise while keeping her feet planted well above the bottom margin. From 1.2 to 2.4 seconds, she holds the squished crouch with a tiny quiver of her cat ears and ahoge. From 2.4 to 4 seconds, she springs smoothly back up to full standing height with a happy blink and relaxes her arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 20. `20_idle__idol_sway_dance`（元气比心小宅舞｜Tier A｜`duration: 6`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1.5 seconds, the chibi girl brings both small hands together in front of her chest to form a cute little heart gesture while tilting her head playfully left and right with a bright smile. From 1.5 to 4.2 seconds, she does two light rhythmic bounces in place, swinging her arms cheerfully side to side in sync with her swaying cat tail and bouncing hair, strictly anchored at the center with zero horizontal drift. From 4.2 to 6 seconds, she strikes a cute wink-and-smile finish and smoothly lowers both arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 21. `21_coding__air_typing`（虚空键盘高速敲码｜Tier B｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 0.9 seconds, the chibi girl leans slightly forward with focused eyes and raises both small hands to hover at waist-to-chest height over an invisible keyboard in front of her. From 0.9 to 3.8 seconds, her fingers tap rapidly and crisply in alternating rhythm in mid-air as if typing fast code, her shoulders bobbing subtly and her cat tail swaying gently in concentration while she looks down at her hands. From 3.8 to 5 seconds, she gives one satisfied nod, straightens her posture, and lowers both arms. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 22. `22_idle__star_charm_play`（轻抛发光四角星｜Tier B｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl cups both hands in front of her chest as a single tiny glowing golden four-pointed star charm softly materializes between her palms. From 1 to 3.6 seconds, she gently tosses the small star charm a few inches upward in front of her, tracks it with sparkling excited eyes, and catches it neatly back in her hands while staying well inside the frame. From 3.6 to 5 seconds, the tiny star charm fades away completely into nothing as she smiles softly and lowers her hands. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 23. `23_celebrate__eat_token`（开心吃掉小 Token｜Tier B｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1.2 seconds, a single tiny glowing translucent cyan-blue gem Token softly materializes in front of the chibi girl's chest; her eyes light up as she scoops it gently with both small hands. From 1.2 to 3.6 seconds, she pops the tiny Token into her mouth, puffs her cheeks slightly in a cute chewing motion, and sways happily with blissful curved eyes and a wagging cat tail. From 3.6 to 5 seconds, she swallows happily with a satisfied closed-mouth smile and lowers both hands. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

### 24. `24_idle__blow_bubbles`（轻吹半透明小泡泡｜Tier B｜`duration: 5`）
```text
Static locked-off tripod camera, fixed frame, zero pan, zero zoom. 2D traditional cel-shaded anime animation, clean outlines, flat lighting, no floor shadow. Solid uniform #00FF00 chroma key green screen background stays completely frozen. Keep the chibi character's exact design, proportions, heterochromatic eyes, and centered foot anchor unchanged. From 0 to 1 second, the chibi girl leans slightly forward and purses her lips gently in a cute blowing pose. From 1 to 3.6 seconds, two or three small translucent iridescent bubbles drift gently upward from in front of her toward the upper center—staying well inside the green margin—while she straightens up and watches them float with a soft smile and gently swaying cat tail. From 3.6 to 5 seconds, the bubbles pop and fade away completely before reaching the edge, leaving the frame clean. Stay fully inside the frame with generous green margin. Smoothly return to the exact resting standing pose of the end frame. Silent, no dialogue, no lip movement, no sound effects.
```

---

## 3. 明确跳过的 `dsh-pet` 分类（Skip List）

以下类别在 `omni_1_2_flash` 单段首尾帧模式下**抽卡失败率高、绿幕抠像风险大或与 Gemini 娘人设不符**，已主动跳过：

1. **节日美食与大道具类（约 25+ 条）**
   - 如 `吃月饼 / 吃粽子 / 吃汤圆 / 吃饺子 / 涮火锅 / 吃大闸蟹 / 吃西瓜 / 装点圣诞树 / 堆雪人 / 骑木马 / 荡秋千 / 舞狮头 / 放风筝 / 放烟花`。
   - **跳过原因**：4–6 秒内很难把复杂大道具“无→有→无”稳定收干净，极易在首尾帧残留物体、遮挡角色或超出安全边界。
2. **多角色 / 小动物 / 粒子群聚类（约 10+ 条）**
   - 如 `撸猫 / 动物环绕 / 蝴蝶蜜蜂环绕头顶开花 / 变鸽子 / 蓝鲸现世 / 被落叶淹没`。
   - **跳过原因**：多生物交互容易在 Q 版小画幅中发生肢体穿模或画风崩坏，且飘散粒子（落叶/花瓣/蜂蝶）会显著拉低绿幕自动抠像边缘质量。
3. **对话气泡 / 文字 / 清晰说话口型类（约 10+ 条）**
   - 如 `深度思考碎碎念 / 碎碎念-发呆碎碎念 / 碎碎念-对屏碎碎念 / 写福字`。
   - **跳过原因**：Google Flow 对画面内汉字与文字气泡支持极差（容易出现乱码），且“说话口型”会诱发模型自动生成配音或怪异张嘴。桌面台词已有独立的原生气泡调度系统，无需写死在视频里。
4. **特定财务/余额状态与长耗时杂技道具类（约 15+ 条）**
   - 如 `余额-钱袋满溢~分文不剩`（6 条）、`下五子棋 / 抽陀螺 / 踢毽子 / 三球抛接 / 扑克魔术 / 小提琴演奏 / 玩水枪 / 照镜子`。
   - **跳过原因**：与 Antigravity 编程助手状态机关联度低，且细小高速道具（扑克牌、三球、琴弓、水流）在 24fps 540p 下容易糊成拖影或抠像丢失。
5. **已被 `v2-flow-prompts.md` 覆盖或属于多段持续态的动作**
   - `待机呼吸休闲 / 点击回应-元气挥手 / 开心跃动 / 害羞惊讶 / 傲娇生气 / 超大伸懒腰 / 360度旋转`（已在 `01–10`）；`原地小憩沉眠`（属多段循环态）。
