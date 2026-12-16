# Taenggeu v4 模型与验收

原皮蛋默认使用常规 8cm 造型，与裸装及全装烤蛋共享同一蛋身网格、脚部比例、壳口和工坊锚点。GLB 使用归一化尺寸，8cm 是实物版本名称。冠顶以 Kakao「굿모닝~」直立表情校准，Blender 使用 [蛋身轮廓数据](egg-profile.json)。从冠顶至蛋身底部测量，在 10%、15%、21%、27% 处的目标宽度分别为最宽处的 55%、68%、76%、83%，蛋身最宽处在 56%。下腹控制点和工坊配件定位延用常规款校准。

## 重建

从项目根目录运行。需要 Blender 5.2.1 LTS、系统 Python 3 的 Pillow 和 NumPy，以及 `references/official-taenggeu/product-angles/` 下的官方照片。

```sh
/opt/homebrew/bin/blender -b -t 10 --python-exit-code 1 -P scripts/blender/generate_taenggeu.py
python3 scripts/blender/calibrate_reference.py --measure
```

第一条命令重建 11 个 GLB（3 个基模、7 个配件和 1 个桌面鼠标）、Cycles PNG 和一张叠图，并同步官方入门预设的六件配件。只生成桌面鼠标及其渲染时，在 Blender 命令末尾加 `-- --mouse-only`。只生成听歌耳机时加 `-- --headphones-only`。只生成角色和配件时加 `-- --character-only`。跳过渲染时使用 `-- --models-only`，也可以组合为 `-- --mouse-only --models-only`。第二条命令输出从脚底到冠顶的逐百分点轮廓宽度。

| GLB | 三角面 / 上限 | 装配点 |
| --- | ---: | --- |
| [常规原皮蛋](../../assets/models/taenggeu-fresh.glb) | 21,712 / 22,000 | `TaenggeuRoot` |
| [全装烤蛋](../../assets/models/taenggeu-baked-egg.glb) | 34,000 / 34,000 | `TaenggeuRoot` |
| [裸装烤蛋](../../assets/models/taenggeu-baked-naked.glb) | 21,712 / 22,000 | `TaenggeuRoot` |
| 奶黄锯齿壳 [常规](../../assets/models/parts/yellow-jagged-shell.glb) | 5,152 / 8,000 | `Slot_Shell` |
| 波点壳帽 [常规](../../assets/models/parts/polka-dot-cap.glb) | 7,260 / 8,000 | `Anchor_HeadTop` |
| [冬日椭圆眼镜](../../assets/models/parts/winter-glasses.glb) | 5,364 / 8,000 | `Anchor_EyeBridge` |
| 黑圆墨镜 [常规](../../assets/models/parts/round-sunglasses.glb) | 5,028 / 6,000 | `Anchor_EyeBridge` |
| 汗蒸房羊角毛巾帽 [常规](../../assets/models/parts/sauna-yangmeori.glb) | 7,744 / 8,000 | `Anchor_HeadTop` |
| [听歌耳机](../../assets/models/parts/music-headphones.glb) | 3,860 / 8,000 | `Anchor_HeadTop` |
| [桌面蛋形鼠标](../../assets/models/parts/taenggeu-mouse.glb) | 7,146 / 7,500 | `TaenggeuMouseRoot` |

工坊部件以单位变换挂入对应插槽。换壳时隐藏 `Slot_Shell` 下的原有壳网格，再把新壳挂入仍可见的插槽节点。全装烤蛋已内置波点壳帽和墨镜。需要独立更换时使用裸装烤蛋，或先隐藏对应锚点下的内置配件。GLB 使用 +Y 向上、+Z 朝前。

三种基模均保留 `TaenggeuRoot → BodyGroup → BodyMesh / Slot_Shell / Slot_Face / Anchor_HeadTop / Anchor_EyeBridge`。三种基模的手爪网格与手持锚点计数均为 0。毛巾帽以分割细化后的蛋身表面为基准，`PileUV` 使用内嵌毛圈法线纹理。表情以细分后的蛋身表面为定位基准，刺绣与腮红的底边贴入绒面。Blender 回读后按位置合并 UV 接缝的顶点，验证所有网格的边和顶点均为闭合流形。随后用 BVH 检查毛巾帽、波点壳帽和墨镜与蛋身、面部及底壳的间隙，并检查全装烤蛋的镜腿与壳帽配合。毛巾帽的最小间隙为 0.00237 归一化单位。

## 桌面蛋形鼠标

鼠标采用无五官的圆润卵石造型。奶黄蛋壳紧贴后跟（glTF −Z，Blender +Y），沿纵向覆盖 28.7%（Blender Y 约 +0.07148 至 +0.16590）。朝点击端的壳口保留五个 V 形尖峰和圆滑倒角，裂口深度参数为 2.02 至 2.38 弧度，后盖外壁相对基准轮廓隆起 0.0029，壳口与奶白主体之间留有 0.0007 的细缝。GLB 采用 `KeyboardStage` 局部单位，共 7,146 个三角形，宽、高、长约为 0.27936 × 0.15300 × 0.32890。回读的 glTF 世界坐标范围为 X [−0.13968, 0.13968]、Y [0, 0.15300]、Z [−0.16590, 0.16300]。主体橡胶底面与后盖均贴合 Y = 0，点击端朝 +Z。

`TaenggeuMouseRoot` 下有且仅有以下六个网格节点。

| 直接子节点 | 用途 |
| --- | --- |
| `MouseDome`、`MouseShell` | 奶白主体（含橡胶底面）和奶黄后掌蛋壳 |
| `MouseLeftBtn`、`MouseRightBtn` | 分别位于 +X 和 −X，沿局部 −Y 平移，最大行程 0.008 |
| `MouseWheel`、`MouseWheelWell` | 蛋黄滚轮和固定凹槽，滚轮以轮心为原点，绕局部 X 轴旋转 |

生成器回读 GLB，验证六个网格均为闭合流形，尺寸与底面高度符合约定。BVH 验证后盖与主体、左右键及滚轮均无相交，并检查左右键各自 0.008 行程内与主体、蛋壳及其他网格的间隙，也检查滚轮旋转时的间隙。[Cycles 3/4 渲染](../../assets/concept/renders/taenggeu-mouse-three-quarter.png) · [Cycles 俯视渲染](../../assets/concept/renders/taenggeu-mouse-top.png)

## 官方照片与定量验收

[照片、正交渲染及轮廓叠图](../../assets/concept/renders/comparison-1to1-overlay.png)

| 对照 | 照片轮廓（宽 × 高） | 照片高宽比 | 模型高宽比 | IoU | 行宽平均误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 常规原皮蛋 / Step 1 | 328 × 381 | 1.162 | 1.232 | 95.5036% | 3.3513% |
| 全装烤蛋 / `baked_1.jpg` | 465 × 556 | 1.196 | 1.187 | 94.5829% | 4.2368% |
| 裸装烤蛋 / 常规 Step 1 轮廓 | 328 × 381 | 1.162 | 1.232 | 95.5036% | 3.3513% |

用官方白背景商品照的色差提取轮廓，排除常规款的挂环。叠图在保留各自高宽比的前提下，对齐顶点、脚底与轮廓水平轴。IoU 为轮廓交集面积除以并集面积。蛋身横截面的前后半径为左右半径的 0.95 倍。正、背面共用表情轮廓的冠顶宽度和商品照校准的下腹宽度，侧面与 3/4 渲染用于复核体深和脚尖露出比例。

下腹和五官定位参考 `baked_2.jpg` Step 1。帽和墨镜组装按 Step 4 与 `baked_1.jpg` 对照。Step 1 双眼间距 94 px，约为整套宽度的 **28.7%**，外翘点分别位于裁剪图中的 (107,142) 和 (228,137)，猫嘴中心 (170,183)，右下泪痣 (235,180)。晒痕的双镜片中心是 (120,57) 和 (214,57)。`sm_baked_4.jpg` 用来复核常规鲜蛋的脸、壳和脚。后侧壳线及脚底接触参考 `baked_3.jpg`，去掉了 v2 中间下垂的点状支撑。照片中的壳底呈圆弧，脚底保持同一落地平面。

| 版本 | 正面 | 3/4 | 侧面 | 背面 |
| --- | --- | --- | --- | --- |
| 常规原皮蛋 | [PNG](../../assets/concept/renders/taenggeu-fresh-front.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-three-quarter.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-side.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-back.png) |
| 全装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-egg-front.png) | [PNG](../../assets/concept/renders/taenggeu-baked-egg-three-quarter.png) | | |
| 裸装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-front.png) | | | |

### Kakao 与 Canvas 对照

[表情参考、渲染和轮廓叠图](../../assets/concept/renders/comparison-kakao-contours.png)。遮罩排除阴影，沿中心轴与脚底对齐，等比缩放至相同高度。表情遮罩由逐行描线提取，Canvas 和 Blender 遮罩取透明渲染的 Alpha。

| Canvas 站姿 | 与 Kakao「굿모닝~」IoU | 与同款 Blender 正面 IoU |
| --- | ---: | ---: |
| Fresh | 93.90% | 98.63% |
| Baked Egg | 95.52% | 98.35% |

## 站姿与坐姿

`FootLeft`、`FootRight` 与 `SitFootLeft`、`SitFootRight` 都直接挂在 `TaenggeuRoot` 下，脚底位于 glTF 的 Y=0。站姿的脚居中托住蛋身，坐姿的短脚参考 `mood_lamp_1.png`，向前伸出底壳。坐姿脚的节点附带 `extras.hiddenByDefault = true`。

切换为坐姿时隐藏站姿脚、显示坐姿脚，并将 `BodyGroup.position.y` 设为 `-TaenggeuRoot.extras.sitDrop`。切回站姿时恢复默认可见性及 `BodyGroup.position.y = 0`。`sitDrop` 取底壳应用修改器后的最低顶点高度，常规原皮蛋、全装烤蛋和裸装烤蛋为 0.08441455，单位为未缩放的 GLB 模型单位。生成器回读三个基模并验证壳底与脚掌落在地面，同时用 BVH 验证坐姿脚向前露出、与底壳贴合且接缝没有共面三角形。

| 版本 | 坐姿侧面 | 坐姿 3/4 |
| --- | --- | --- |
| 常规原皮蛋 | [PNG](../../assets/concept/renders/taenggeu-fresh-sitting-side.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-sitting-three-quarter.png) |
| 全装烤蛋 | | [PNG](../../assets/concept/renders/taenggeu-baked-egg-sitting-three-quarter.png) |
| 裸装烤蛋 | | [PNG](../../assets/concept/renders/taenggeu-baked-naked-sitting-three-quarter.png) |

## 动态表情

三种基模的 `Slot_Face` 包含 `Expr_Idle`、`Expr_Closed`、`Expr_Happy`、`Expr_Cozy`、`Expr_Surprised`、`Expr_Shy`、`Expr_Grumpy` 七组表情，依据 `emoticon_pack_1.jpg` 和 `video-frames/teaser_1950768_sheet.jpg` 制作。另有 Face Spin Figure 的 `Expr_Heart`、`Expr_BrokenHeart`、`Expr_Sad`，以及专注动作的 `Expr_Focused`、喝水提醒的 `Expr_Thirsty` 和两拍吞咽的 `Expr_Gulp`，共十三组。默认显示待机脸与独立的 `SignatureMole`，其他表情与独立的 `CheekBlushLeft`、`CheekBlushRight` 由实时场景控制。GLB 的 `hiddenByDefault` 节点属性记录初始可见性。

| 版本 | 闭眼 | 开心与腮红 |
| --- | --- | --- |
| 常规原皮蛋 | [PNG](../../assets/concept/renders/taenggeu-fresh-closed.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-happy.png) |
| 裸装烤蛋 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-closed.png) | [PNG](../../assets/concept/renders/taenggeu-baked-naked-happy.png) |

| 原皮蛋表情 | Cycles 渲染 |
| --- | --- |
| `Expr_Cozy` · 弯眼与猫嘴 | [PNG](../../assets/concept/renders/taenggeu-fresh-cozy.png) |
| `Expr_Surprised` · 圆眼与小圆嘴 | [PNG](../../assets/concept/renders/taenggeu-fresh-surprised.png) |
| `Expr_Shy` · 低垂眯眼、波浪嘴与腮红 | [PNG](../../assets/concept/renders/taenggeu-fresh-shy.png) |
| `Expr_Grumpy` · 内斜眼与锯齿嘴 | [PNG](../../assets/concept/renders/taenggeu-fresh-grumpy.png) |

## 配件装配回读渲染

| 装配 | 正面 | 3/4 |
| --- | --- | --- |
| 原皮蛋 + 羊角毛巾帽 | [PNG](../../assets/concept/renders/taenggeu-fresh-sauna-yangmeori-front.png) | [PNG](../../assets/concept/renders/taenggeu-fresh-sauna-yangmeori-three-quarter.png) |
| 裸装烤蛋 + 羊角毛巾帽 | [PNG](../../assets/concept/renders/taenggeu-baked-naked-sauna-yangmeori-front.png) | [PNG](../../assets/concept/renders/taenggeu-baked-naked-sauna-yangmeori-three-quarter.png) |
| 原皮蛋 + 模块化奶黄壳 + 黑圆墨镜 / 波点壳帽 | | [墨镜](../../assets/concept/renders/taenggeu-fresh-round-sunglasses-three-quarter.png) · [壳帽](../../assets/concept/renders/taenggeu-fresh-polka-dot-cap-three-quarter.png) |
