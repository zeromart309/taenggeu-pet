# Taenggeu v3 模型与验收

原皮蛋默认使用常规 8cm 造型，与裸装及全装烤蛋共享同一蛋身网格、脚部比例、壳口和工坊锚点。30cm 公仔独立保留更宽、更矮的轮廓。GLB 使用归一化尺寸，8cm 和 30cm 是实物版本名称。

## 重建

从项目根目录运行。需要 Blender 5.2.1 LTS、系统 Python 3 的 Pillow 和 NumPy，以及 `references/official-taenggeu/product-angles/` 下的官方照片。

```sh
/opt/homebrew/bin/blender -b -t 10 --python-exit-code 1 -P scripts/blender/generate_taenggeu.py
python3 scripts/blender/calibrate_reference.py --measure
```

第一条命令重建七个 GLB、十张 Cycles PNG 和一张叠图。只更新模型时，在 Blender 命令末尾加 `-- --models-only`。第二条命令输出从脚底到冠顶的逐百分点轮廓宽度。

| GLB | 三角面 / 上限 | 装配点 |
| --- | ---: | --- |
| [常规原皮蛋](../../assets/models/taenggeu-fresh.glb) | 19,148 / 20,000 | `TaenggeuRoot` |
| [Giant 30cm](../../assets/models/taenggeu-giant-30cm.glb) | 19,052 / 20,000 | `TaenggeuRoot` |
| [全装烤蛋](../../assets/models/taenggeu-baked-egg.glb) | 31,368 / 32,000 | `TaenggeuRoot` |
| [裸装烤蛋](../../assets/models/taenggeu-baked-naked.glb) | 19,148 / 20,000 | `TaenggeuRoot` |
| [奶黄锯齿壳](../../assets/models/parts/yellow-jagged-shell.glb) | 5,152 / 8,000 | `Slot_Shell` |
| [波点壳帽](../../assets/models/parts/polka-dot-cap.glb) | 7,252 / 8,000 | `Anchor_HeadTop` |
| [黑圆墨镜](../../assets/models/parts/round-sunglasses.glb) | 4,968 / 6,000 | `Anchor_EyeBridge` |

工坊部件的根节点用单位变换挂入对应插槽。奶黄底壳按 8cm 蛋身设计。坐标系为 +Y 向上、+Z 朝前。七个 GLB 都通过了 Blender 回读。左右小爪默认收在蛋身内。全装烤蛋可隐藏两个配件锚点下的子网格来露出额前晒痕，裸装 GLB 已预先移除配件。晒痕和烤蛋底色使用内嵌 UV 纹理。

## 官方照片与定量验收

[照片、正交渲染及轮廓叠图](../../assets/concept/renders/comparison-1to1-overlay.png)

| 对照 | 照片轮廓（宽 × 高） | 照片高宽比 | 模型高宽比 | IoU | 行宽平均误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 常规原皮蛋 / Step 1 | 328 × 381 | 1.162 | 1.194 | 97.4% | 1.7% |
| 全装烤蛋 / `baked_1.jpg` | 465 × 556 | 1.196 | 1.192 | 95.4% | 3.5% |
| Giant 30cm 正面 | 422 × 453 | 1.073 | 1.073 | 98.3% | 0.9% |
| Giant 30cm 背面 | 424 × 449 | 1.059 | 1.073 | 97.1% | 1.9% |

用官方白背景商品照的色差提取轮廓，排除常规款的挂环。叠图在保留各自高宽比的前提下，对齐顶点、脚底与轮廓水平轴。IoU 为轮廓交集面积除以并集面积。模型体深根据现有角度推定。

常规蛋身冠顶和躯干按 `baked_2.jpg` Step 1 逐行取样，帽和墨镜组装按 Step 4 与 `baked_1.jpg` 对照。Step 1 双眼间距 94 px，约为整套宽度的 **28.7%**，外翘点分别位于裁剪图中的 (107,142) 和 (228,137)，猫嘴中心 (170,183)，右下泪痣 (235,180)。晒痕的双镜片中心是 (120,57) 和 (214,57)。`sm_baked_4.jpg` 用来复核常规鲜蛋的脸、壳和脚。后侧壳线及脚底接触参考 `30cm_doll_2.png` 及 `baked_3.jpg`，去掉了 v2 中间下垂的点状支撑。照片中的壳底呈圆弧，脚底保持同一落地平面。

| 版本 | 正面 | 3/4 | 侧面 | 背面 |
| --- | --- | --- | --- | --- |
| 常规原皮蛋 | [PNG](../../assets/concept/renders/taenggeu-fresh-front.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-three-quarter.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-side.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-back.png) |
| 全装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-egg-front.png) | [PNG](../../assets/concept/renders/taenggeu-baked-egg-three-quarter.png) | | |
| 裸装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-front.png) | | | |
| Giant 30cm | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-front.png) | | | [PNG](../../assets/concept/renders/taenggeu-giant-30cm-back.png) |

[常规原皮蛋打字姿势](../../assets/concept/renders/taenggeu-fresh-typing-pose.png)
