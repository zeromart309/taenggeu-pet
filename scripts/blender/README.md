# Taenggeu v4 模型与验收

原皮蛋默认使用常规 8cm 造型，与裸装及全装烤蛋共享同一蛋身网格、脚部比例、壳口和工坊锚点。30cm 公仔独立保留更宽、更矮的轮廓。GLB 使用归一化尺寸，8cm 和 30cm 是实物版本名称。

## 重建

从项目根目录运行。需要 Blender 5.2.1 LTS、系统 Python 3 的 Pillow 和 NumPy，以及 `references/official-taenggeu/product-angles/` 下的官方照片。

```sh
/opt/homebrew/bin/blender -b -t 10 --python-exit-code 1 -P scripts/blender/generate_taenggeu.py
python3 scripts/blender/calibrate_reference.py --measure
```

第一条命令重建 13 个 GLB、27 张 Cycles PNG 和一张叠图，并同步官方入门预设的三件常规配件。只更新 GLB 时，在 Blender 命令末尾加 `-- --models-only`。第二条命令输出从脚底到冠顶的逐百分点轮廓宽度。

| GLB | 三角面 / 上限 | 装配点 |
| --- | ---: | --- |
| [常规原皮蛋](../../assets/models/taenggeu-fresh.glb) | 19,004 / 20,000 | `TaenggeuRoot` |
| [Giant 30cm](../../assets/models/taenggeu-giant-30cm.glb) | 18,908 / 20,000 | `TaenggeuRoot` |
| [全装烤蛋](../../assets/models/taenggeu-baked-egg.glb) | 31,224 / 32,000 | `TaenggeuRoot` |
| [裸装烤蛋](../../assets/models/taenggeu-baked-naked.glb) | 19,004 / 20,000 | `TaenggeuRoot` |
| 奶黄锯齿壳 [常规](../../assets/models/parts/yellow-jagged-shell.glb) · [Giant](../../assets/models/parts/yellow-jagged-shell-giant.glb) | 5,152 / 8,000 · 5,056 / 8,000 | `Slot_Shell` |
| 波点壳帽 [常规](../../assets/models/parts/polka-dot-cap.glb) · [Giant](../../assets/models/parts/polka-dot-cap-giant.glb) | 7,252 / 8,000 · 7,264 / 8,000 | `Anchor_HeadTop` |
| 黑圆墨镜 [常规](../../assets/models/parts/round-sunglasses.glb) · [Giant](../../assets/models/parts/round-sunglasses-giant.glb) | 4,968 / 6,000 · 4,968 / 6,000 | `Anchor_EyeBridge` |
| 汗蒸房羊角毛巾帽 [常规](../../assets/models/parts/sauna-yangmeori.glb) · [Giant](../../assets/models/parts/sauna-yangmeori-giant.glb) | 6,712 / 8,000 · 6,712 / 8,000 | `Anchor_HeadTop` |
| [迷你气氛灯](../../assets/models/parts/mood-lamp.glb) | 6,456 / 8,000 | 场景地面 |

工坊部件以单位变换挂入对应插槽。在 `TaenggeuScene.ts` 中为 Giant 30cm 选用 `-giant.glb`。换壳时隐藏 `Slot_Shell` 下的原有壳网格，再把新壳挂入仍可见的插槽节点。全装烤蛋已内置波点壳帽和墨镜。需要独立更换时使用裸装烤蛋，或先隐藏对应锚点下的内置配件。`MoodLampPart` 可直接放置在场景地面，将原程序灯的 Y 偏移由 `0.22` 改为 `0`。GLB 使用 +Y 向上、+Z 朝前。

四种基模均保留 `TaenggeuRoot → BodyGroup → BodyMesh / Slot_Shell / Slot_Face / Anchor_HeadTop / Anchor_EyeBridge`，两只脚位于 `TaenggeuRoot` 下，脚底位于 Y=0。四种基模的手爪网格与手持锚点计数均为 0。毛巾帽以分割细化后的蛋身表面为基准，`PileUV` 使用内嵌毛圈法线纹理。Blender 回读检测确认毛巾帽与墨镜均不与蛋身和面部网格相交。两种毛巾帽的最小间隙约 0.0024 归一化单位。底壳和常规波点壳帽的内衬保留少量与蛋身重合的区域，外观通过装配渲染检查。

## 官方照片与定量验收

[照片、正交渲染及轮廓叠图](../../assets/concept/renders/comparison-1to1-overlay.png)

| 对照 | 照片轮廓（宽 × 高） | 照片高宽比 | 模型高宽比 | IoU | 行宽平均误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 常规原皮蛋 / Step 1 | 328 × 381 | 1.162 | 1.223 | 97.2% | 1.9% |
| 全装烤蛋 / `baked_1.jpg` | 465 × 556 | 1.196 | 1.192 | 95.6% | 3.4% |
| Giant 30cm 正面 | 422 × 453 | 1.073 | 1.073 | 98.3% | 0.9% |
| Giant 30cm 背面 | 424 × 449 | 1.059 | 1.073 | 97.1% | 1.9% |
| 裸装烤蛋 / 常规 Step 1 轮廓 | 328 × 381 | 1.162 | 1.223 | 97.2% | 1.9% |

用官方白背景商品照的色差提取轮廓，排除常规款的挂环。叠图在保留各自高宽比的前提下，对齐顶点、脚底与轮廓水平轴。IoU 为轮廓交集面积除以并集面积。模型体深根据现有角度推定。

常规蛋身冠顶和躯干按 `baked_2.jpg` Step 1 逐行取样，帽和墨镜组装按 Step 4 与 `baked_1.jpg` 对照。Step 1 双眼间距 94 px，约为整套宽度的 **28.7%**，外翘点分别位于裁剪图中的 (107,142) 和 (228,137)，猫嘴中心 (170,183)，右下泪痣 (235,180)。晒痕的双镜片中心是 (120,57) 和 (214,57)。`sm_baked_4.jpg` 用来复核常规鲜蛋的脸、壳和脚。后侧壳线及脚底接触参考 `30cm_doll_2.png` 及 `baked_3.jpg`，去掉了 v2 中间下垂的点状支撑。照片中的壳底呈圆弧，脚底保持同一落地平面。

| 版本 | 正面 | 3/4 | 侧面 | 背面 |
| --- | --- | --- | --- | --- |
| 常规原皮蛋 | [PNG](../../assets/concept/renders/taenggeu-fresh-front.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-three-quarter.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-side.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-back.png) |
| 全装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-egg-front.png) | [PNG](../../assets/concept/renders/taenggeu-baked-egg-three-quarter.png) | | |
| 裸装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-front.png) | | | |
| Giant 30cm | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-front.png) | | | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-back.png) |

## 动态表情

四种基模的 `Slot_Face` 包含 `Expr_Idle`、`Expr_Closed`、`Expr_Happy` 三组表情，依据 `emoticon_pack_1.jpg` 和 `video-frames/teaser_1950768_sheet.jpg` 制作。默认显示待机脸与独立的 `SignatureMole`，其他表情与两颊腮红由实时场景控制。GLB 的 `hiddenByDefault` 节点属性记录初始可见性。

| 版本 | 闭眼 | 开心与腮红 |
| --- | --- | --- |
| 常规原皮蛋 | [PNG](../../assets/concept/renders/taenggeu-fresh-closed.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-happy.png) |
| 裸装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-closed.png) | [PNG](../../assets/concept/renders/taenggeu-baked-naked-happy.png) |
| Giant 30cm | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-closed.png) | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-happy.png) |

## 配件装配回读渲染

| 装配 | 正面 | 3/4 |
| --- | --- | --- |
| 原皮蛋 + 羊角毛巾帽 | [PNG](../../assets/concept/renders/taenggeu-fresh-sauna-yangmeori-front.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-sauna-yangmeori-three-quarter.png) |
| 裸装烤蛋 + 羊角毛巾帽 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-sauna-yangmeori-front.png) | [PNG](../../assets/concept/renders/taenggeu-baked-naked-sauna-yangmeori-three-quarter.png) |
| Giant + 羊角毛巾帽 | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-sauna-yangmeori-giant-front.png) | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-sauna-yangmeori-giant-three-quarter.png) |
| 原皮蛋 + 模块化奶黄壳 + 黑圆墨镜 / 波点壳帽 | | [墨镜](../../assets/concept/renders/taenggeu-fresh-round-sunglasses-three-quarter.png) · [壳帽](../../assets/concept/renders/taenggeu-fresh-polka-dot-cap-three-quarter.png) |
| Giant + 模块化奶黄壳 + 黑圆墨镜 / 波点壳帽 | | [墨镜](../../assets/concept/renders/taenggeu-giant-30cm-round-sunglasses-giant-three-quarter.png) · [壳帽](../../assets/concept/renders/taenggeu-giant-30cm-polka-dot-cap-giant-three-quarter.png) |
| 迷你气氛灯 | [PNG](../../assets/concept/renders/mood-lamp-front.png) | [PNG](../../assets/concept/renders/mood-lamp-three-quarter.png) |
