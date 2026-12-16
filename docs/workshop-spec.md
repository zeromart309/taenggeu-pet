# Taenggeu 3D 分块皮肤与饰品工作坊规范

本规范定义 `taenggeu-pet` 的**完整分块工坊生态**：涵盖插槽定义、性能预算、创意包 `.taengpack` 结构、独立可视化编辑器流程以及安全校验规则。

---

## 1. 六大分块插槽体系（Modular Slots）

所有部件统一基于 `TaenggeuRoot` 局部坐标系定义（参考 [character-design-3d.md](character-design-3d.md)）：

| 插槽 ID | 名称 | 资产形式 | 默认占位 / 核心能力 |
| --- | --- | --- | --- |
| `body_finish` | 蛋体材质与涂装 | 官方固定涂装 | 仅支持生蛋纯白（`fresh-ivory`）与烤蛋焦糖（`baked-caramel`）两款官方涂装，不开放自定义调色 |
| `shell` | 蛋壳/下身外衣 | 程序化调色 / `.glb` 替换件 | 经典奶黄锯齿碎裂壳、焦糖烤壳，支持工坊调色盘自定义着色 |
| `face` | 五官表情组 | Blender `Slot_Face` 表情网格 | 覆盖 `idle`, `closed`, `happy`, `cozy`, `surprised`, `shy`, `grumpy` 7 款官方表情 |
| `headwear` | 头饰 | `.glb` 挂件（`Anchor_HeadTop`） | 波点头巾帽、汗蒸房羊角毛巾帽、贝雷帽、兔耳发箍 |
| `eyewear` | 眼部饰品 | `.glb` 挂件（`Anchor_EyeBridge`） | 圆框金丝眼镜、酷黑墨镜、音符荧光镜 |
| `keyboard` | 立体键盘套件 | 配色方案 JSON / `.glb` 键帽组 | 支持 `65%` / `75%` / `108%` 布局与轴体敲击音包 |

---

## 2. 创意包结构与 `manifest.json` 约定

工坊创意包支持**文件夹开发态**与 **`.taengpack` 分发包（本质为标准 ZIP 归档）**两种形式：

```text
taenggeu-baked-studio/
├── manifest.json             # 包元信息、版本兼容声明、包含的部件与推荐预设
├── preview.png               # 缩略图（512×512 PNG/WebP，用于工坊列表卡片）
├── parts/
│   ├── shell-caramel-crust/
│   │   ├── part.json         # 插槽 ID、挂点偏移/旋转/缩放、可染色通道定义
│   │   └── model.glb         # GLB 二进制模型（仅内嵌或引用包内相对贴图）
│   └── headwear-studio-cans/
│       ├── part.json
│       └── model.glb
└── presets/
    └── baked-late-night.json # 一键应用的跨插槽穿搭方案
```

### `manifest.json` 核心字段草案

```json
{
  "$schema": "../../workshop/schemas/pack-manifest.schema.json",
  "schemaVersion": "1.0.0",
  "packId": "taenggeu.baked-studio",
  "name": "烤蛋深夜录音室",
  "author": "taenggeu-community",
  "version": "1.0.0",
  "engineMinVersion": "0.1.0",
  "tags": ["baked-egg", "music", "cozy"],
  "parts": [
    {
      "partId": "shell-caramel-crust",
      "slot": "shell",
      "entry": "parts/shell-caramel-crust/part.json"
    },
    {
      "partId": "headwear-studio-cans",
      "slot": "headwear",
      "entry": "parts/headwear-studio-cans/part.json"
    }
  ],
  "presets": [
    "presets/baked-late-night.json"
  ]
}
```

### `part.json` 核心字段草案

```json
{
  "partId": "headwear-studio-cans",
  "slot": "headwear",
  "displayName": "监听耳机",
  "model": "model.glb",
  "transform": {
    "position": [0, 0.02, 0],
    "rotationDeg": [0, 0, 0],
    "scale": [1, 1, 1]
  },
  "tintChannels": [
    { "id": "primary", "label": "耳罩主色", "materialName": "EarCup", "defaultHex": "#F6D365" },
    { "id": "accent", "label": "金属骨架", "materialName": "BandMetal", "defaultHex": "#2B2523" }
  ]
}
```

---

### 内置眼镜的装配和染色

- 在 Blender 中用 `BRIDGE = (0, front(0, 1.016) - 0.082, 1.016)` 作为局部原点。当前导出的 glTF 坐标约为 `(0, 1.016, 0.372675)`。墨镜位于额头，冬日眼镜按左右眼标记定位。款式间的高度、弧度和镜腿长度差异都在建模时处理。
- 将独立 GLB 的根节点以零位移、零旋转、单位缩放挂到 `BodyGroup/Anchor_EyeBridge`。它跟随站坐、倾斜和离地补偿，七组表情在同级 `Slot_Face` 内切换。生成时用 `verify_fit` 检查原皮和裸装烤蛋的身体、全部面部网格及蛋壳，再用工坊正面和斜视角检查遮挡。
- 在官方包登记 `part.json` 和 manifest，在 `src/workshop/catalog.ts` 注册 `eyewear`、`modelUrl` 和通道。每个可染部位使用独立的命名材质，`tintChannels[].materialName` 与 GLB 精确匹配，未匹配的材质保持原色。参考 `winter-glasses` 的 `frame` 和 `lens`。镜片透明度由模型固定，工坊只改颜色。
- 套装在 preset 的 `slots.eyewear` 中引用部件 ID。奖励部件在 `rewards.json` 中关联成就，工坊按整套所需部件检查领取状态。新增款式需补齐四语名称、说明和通道标签。

## 3. 工坊校验脚手架与性能安全门禁

桌面宠物长期常驻后台，所有工坊创意包在导入或 CI 检查（`scripts/validate-workshop-pack`）时必须通过以下硬性门禁：

1. **安全与路径规范**：
   - 禁止路径穿越（`..`、绝对路径、符号链接）与外部网络 URL 贴图引用。
   - `.glb` 中禁止包含可执行脚本或未知扩展节点。
2. **性能预算（建议上限）**：
   - 单饰品部件（`headwear` / `eyewear`）：`<= 8,000` 三角面。
   - 主体/蛋壳/键盘套件（`shell` / `keyboard`）：`<= 20,000` 三角面。
   - 单张贴图分辨率：`<= 1024 × 1024 px`；单包解压后总体积：`<= 15 MB`。
3. **Rig 兼容性与动作零偏移规范（Zero-Drift Spec）**：
   - 基模层级固定为 `TaenggeuRoot → BodyGroup → { BodyMesh, Slot_Shell, Slot_Face, Anchor_HeadTop, Anchor_EyeBridge }`，双脚（`FootLeft/Right`、`SitFootLeft/Right`）直挂 `TaenggeuRoot` 并保持脚底贴地 `Y = 0`。
   - **饰品/蛋壳零偏移挂点**：所有外部或内置 `headwear` / `eyewear` / `shell` 部件必须以本地零变换 `(0,0,0)` 挂载到对应锚点，严禁在运行时脱离 `BodyGroup` 局部坐标系；`BodyGroup` 在坐姿前倾时同步执行地面防穿模补偿，保证底层蛋壳与双脚关系稳定。
   - **五官眼部居中枢轴**：眨眼与视线跟随动画围绕每只眼睛自身的局部包围盒中心执行切向微移与压扁（禁止绕蛋体原点 `(0,0,0)` 旋转或缩放），确保 `EyeLeft/Right`、`SignatureMole` 与腮红在任意状态下均紧贴蛋面不漂移。
   - 校验所需插槽名称合法、`face` 表情节点包含完整状态。

---

## 4. 独立工坊编辑器窗口工作流

工坊编辑器作为一个独立非透明窗口（可从托盘菜单「打开泰蛋工坊」唤起），具备以下四大功能区：

1. **中央 3D 展台**：支持鼠标轨道旋转/缩放、背景深浅切换，以及一键试播 `待机 / 打字 / 摸头 / 捂眼 / 打盹`、7 款表情与 `站姿 / 坐姿 / 自动` 姿态。
2. **左侧皮肤方案与部件栏**：浏览官方与自制皮肤方案，按 6 大插槽浏览部件并支持跨方案混搭与快捷「皮肤构成」跳转。
3. **右侧配色定制与舞台设置**：与左侧选中部件双向聚焦联动，支持蛋壳/头饰/眼镜调色盘与推荐色板、键盘布局、机位、敲击音色及 `65%–145%` 键盘/鼠标独立尺寸缩放。
4. **顶部栏**：一键导出/导入 `.json` 皮肤方案或 `.taengpack` 扩展包（含安全路径与架构校验），并一键「应用到桌面」。

---

## 5. 首批官方内置泰蛋主题预设（基于官方实物图校准）

1. **`classic-fresh-taenggeu`（常规水煮蛋 · 默认）**：纯白软绒蛋身 + 奶油黄锯齿蛋壳底边（支持自由染色）+ 站/坐双姿态小短脚 + 翘眼角黑豆眼 / `ω` 嘴 / 右眼下黑痣 + 奶油白 65% 立体机械键盘。
2. **`baked-egg-official`（墨镜烤蛋）**：焦糖烘烤渐变蛋身（脱帽态带额头墨镜晒痕彩蛋）+ 深焦糖锯齿底壳（支持自由染色）+ **奶黄波点头巾帽（带下巴系带结）** + **黑圆框墨镜** + 暖木色键盘。
3. **`doll-blanket-cozy`（官方 #3 毛毯冬日版）**：头顶可拆奶黄锯齿蛋壳帽 + 披裹奶白小毛毯（`shell` 替换件）+ 暖色桌面。
4. **`sauna-yangmeori`（汗蒸房羊角毛巾衍生套）**：烤蛋涂装 + 汗蒸房羊角毛巾帽（`headwear`）+ 暖木汗蒸桌垫，作为社区/衍生工坊代表套装。
