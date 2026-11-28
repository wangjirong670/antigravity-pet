# Gemini 娘 Q 版 · 生图规格书 v2

> v2 变更：吸收第一版样图反馈。全部按本规格重新生成。

## 1. 硬性规格

| 项 | 规格 |
|---|---|
| 画布 | 768 × 1024 px（3:4），**所有图一致** |
| 背景 | 纯白 `#FFFFFF`，或**真**透明底（**不能是画出来的棋盘格**） |
| 站位 | 正面、全身，身体中线在 x = 384；鞋底在 y ≈ 980；上方留出耳朵和呆毛的空间 |
| 坐姿 / 蜷坐 | 最低的着地点（臀部或鞋底）同样落在 y ≈ 980；**不画凳子**，或者凳子完整入画 |
| 比例 | 2.5 头身，**头部大小在全部图里保持一致**（以定妆图为准，叠在一起比） |
| 镜像 | **禁止镜像翻转** |
| 异色瞳 | **画面左侧红、右侧黄** |
| 发饰 | 大四角星发饰**始终在画面右侧** |
| 尾巴 | **蓝 → 紫**渐变（不要粉色） |
| **特效** | **不画任何特效和符号**：不要 `!?`、`⚠`、`zzz`、闪光星星、全息屏幕或键盘（特效全部由程序绘制） |
| 道具 | 角色**手里拿着的实体道具**可以画（书、放大镜、平板终端），但必须在画布内 |
| 文件名 | `姿势_表情.png`，例如 `idle_smile.png` |

## 2. 生产顺序

1. **定妆**：生成 `idle_smile`，迭代到满意。以三视图和主视觉作为参考图。
2. **姿势**：以定妆图作为角色参考，逐个生成其余姿势的「主表情」图。
3. **表情**：在每个姿势图上**只局部重绘脸部**，得到表情差分和闭眼帧。
4. 交付到 `character/raw_q/`，抠图、对齐、导出由脚本完成。

## 3. 角色基底提示词（每张都带上）

```
chibi, 2.5 head-to-body ratio, full body, front view, centered, plain white background,
1girl, cat ears, long wavy blue-to-purple gradient hair, twin hair buns, ahoge,
heterochromia: right eye red, left eye yellow (red eye on viewer's left),
large iridescent four-pointed star hair ornament on her left side (viewer's right),
dark navy and purple halter crop top with white panel and star emblem, bare shoulders,
detached wide sleeves (navy outside, white frilled cuffs) with star charms,
navy mini skirt with white frills, gold chain belt with star charms, thigh strap,
blue-to-purple gradient fluffy cat tail, white loose leg warmers, chunky navy platform shoes with iridescent soles,
clean lineart, soft cel shading, anime style, consistent character design, no effects, no symbols
```
负面提示词：
```
mirrored, flipped, wrong eye colors, star ornament on viewer's left, pink tail,
sparkles, effect lines, exclamation mark, question mark, zzz, hologram, floating screen, speech bubble,
checkerboard background, chair, extra limbs, cropped, cut off feet, background scenery, text, watermark, realistic
```

## 4. 表情提示（局部重绘用）

| id | 表情提示 |
|---|---|
| `smile` | gentle natural smile |
| `calm` | calm neutral expression, soft eyes |
| `closed` | eyes closed, relaxed mouth（眨眼帧 / 睡觉） |
| `closed_smile` | eyes closed happily, big open smile ^_^ |
| `surprised` | surprised, wide eyes, small open mouth |
| `shy` | blushing, shy smile, eyes looking aside |
| `pout` | puffed cheeks, pouting |
| `aggrieved` | teary eyes, wobbly frown |
| `serious` | focused serious expression |
| `smug` | smug grin, half-lidded eyes, cat mouth :3 |
| `angry` | angry, furrowed brows |
| `panic` | panicked, teary, mouth open wavy |

## 5. 姿势清单（32 张）

| 分组 | 文件 | 姿势提示 | 用于（状态） |
|---|---|---|---|
| 核心 | `idle_smile` ⭐定妆 | standing relaxed, hands lightly clasped in front | idle |
| | `idle_calm` / `idle_closed` / `idle_aggrieved` / `idle_shy` / `idle_pout` / `idle_surprised` | 同上（局部重绘脸） | idle / 眨眼 / 摸头 / 连戳 |
| | `wake_smile` | waking up, one arm stretched up waving, other hand rubbing eye, one leg lifted | wake |
| | `thinking_serious` / `thinking_closed` | one finger on chin, other palm open at side, thinking | thinking |
| | `coding_serious` / `coding_closed` | holding a slim tablet keyboard with one arm, typing with other hand | coding（改文件） |
| | `running_serious` / `running_closed` | holding a small terminal tablet facing viewer, excited | running（跑命令） |
| | `waiting_user_surprised` / `waiting_user_aggrieved` | one hand raised waving at viewer, other hand on chest, calling out | waiting_user |
| | `error_panic` | both hands on cheeks, flustered | error |
| | `celebrate_closed_smile` | both arms raised high in cheer | celebrate |
| | `sleep_closed` | sitting curled up hugging knees, head resting, asleep | sleep |
| | `dangle_surprised` | lifted by the back of collar, legs dangling, arms limp | 拖拽 |
| 工具细分 | `reading_serious` / `reading_closed` | holding an open book in both hands, reading | reading（读文件） |
| | `searching_serious` / `searching_closed` | holding a magnifying glass up to one eye | searching（搜索） |
| idle 小动作 | `stretch_closed` | stretching both arms up overhead | idle 小动作 |
| | `yawn_closed` | yawning, one hand covering mouth | idle 小动作 / 睡前 |
| | `tail_smile` | hugging her own fluffy tail in front of her | idle 小动作 |
| | `star_toss_smile` | tossing a small four-pointed star charm upward, looking at it | idle 小动作 |
| | `sit_calm` / `sit_closed` | sitting on the ground, legs stretched forward | idle 小动作 |
| 情绪 | `smug_smug` | hands on hips, chest out, proud | celebrate_big |
| | `angry_angry` | stomping one foot, fists clenched | 被戳太狠 |
| | `heart_shy` | making a heart shape with both hands | 摸头 / 彩蛋 |

计数：核心 19 + 工具细分 4 + idle 小动作 6 + 情绪 3 = **32**

## 6. 交付前 QA 清单

- [ ] 画布 768×1024；背景纯白或**真**透明（用看图软件检查，不是棋盘格像素）
- [ ] 异色瞳：画面左红、右黄
- [ ] 大星饰在画面右侧
- [ ] 尾巴蓝 → 紫，没有粉色
- [ ] 没有任何特效和符号
- [ ] 头部大小与定妆图一致
- [ ] 着地点在 y ≈ 980 附近
- [ ] 同一姿势的表情差分之间，除了脸以外没有像素变化
- [ ] 缩到 160px 高度时还能看清表情和姿势
