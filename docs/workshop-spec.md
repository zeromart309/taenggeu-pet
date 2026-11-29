# Taenggeu 3D 分块皮肤与饰品工作坊规范

本规范定义 `taenggeu-pet` 的**完整分块工坊生态**：涵盖插槽定义、性能预算、创意包 `.taengpack` 结构、独立可视化编辑器流程以及安全校验规则。

---

## 1. 八大分块插槽体系（Modular Slots）

所有部件统一基于 `TaenggeuRoot` 局部坐标系定义（参考 [character-design-3d.md](character-design-3d.md)）：

| 插槽 ID | 名称 | 资产形式 | 默认占位 / 核心能力 |
| --- | --- | --- | --- |
| `body_finish` | 蛋体材质与涂装 | Shader 参数 / 表面贴图 | 象牙白、烤蛋微焦渐变、果冻半透、珍珠釉 |
| `shell` | 蛋壳/下身外衣 | 程序化参数 / `.glb` 替换件 | 经典奶黄锯齿碎裂壳、焦糖烤壳、卫衣下摆、应援蝴蝶结围裙 |
| `face` | 五官表情组 | 图集（PNG/WebP）或程序化参数 | 须覆盖 `idle`, `blink`, `typing`, `squint`, `happy`, `sleep`, `privacy` 7 态 |
| `headwear` | 头饰 | `.glb` 挂件（`Anchor_HeadTop`） | 贝雷帽、兔耳发箍、迷你皇冠、头戴式耳机、煎蛋发卡 |
| `eyewear` | 眼部饰品 | `.glb` 挂件（`Anchor_EyeBridge`） | 圆框金丝眼镜、酷黑墨镜、音符荧光镜 |
| `hand_prop` | 手部/周身道具 | `.glb` 挂件（左手/右手/悬浮） | 复古话筒、应援棒、迷你咖啡杯、小吉他 |
| `keyboard` | 立体键盘套件 | 配色方案 JSON / `.glb` 键帽组 | 支持 `65%` / `75%` / `108%` 布局与轴体敲击音包 |
| `desk_decor` | 桌面摆件 | `.glb` 挂件（`Anchor_DeskLeft`/`Right`） | 迷你台灯、黑胶唱片机、奶油蛋糕、应援立牌 |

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

## 3. 工坊校验脚手架与性能安全门禁

桌面宠物长期常驻后台，所有工坊创意包在导入或 CI 检查（`scripts/validate-workshop-pack`）时必须通过以下硬性门禁：

1. **安全与路径规范**：
   - 禁止路径穿越（`..`、绝对路径、符号链接）与外部网络 URL 贴图引用。
   - `.glb` 中禁止包含可执行脚本或未知扩展节点。
2. **性能预算（建议上限）**：
   - 单饰品部件（`headwear` / `eyewear` / `hand_prop` / `desk_decor`）：`<= 8,000` 三角面。
   - 主体/蛋壳/键盘套件（`shell` / `keyboard`）：`<= 20,000` 三角面。
   - 单张贴图分辨率：`<= 1024 × 1024 px`；单包解压后总体积：`<= 15 MB`。
3. **Rig 兼容性检查**：
   - 校验所需插槽名称合法、`face` 表情图集（如使用）是否包含必需状态键。

---

## 4. 独立工坊编辑器窗口工作流

工坊编辑器作为一个独立非透明窗口（可从托盘菜单「打开泰蛋工坊」唤起），具备以下四大功能区：

1. **中央 3D 预览舞台**：支持鼠标轨道旋转/缩放、背景明暗切换（亮色桌面/暗色桌面模拟）、以及一键测试 `Idle / Typing / Happy / Privacy捂眼 / Sleep` 动画状态。
2. **左侧插槽拼装栏**：按 8 大插槽浏览内置与导入部件，支持跨创意包混搭与一键恢复默认。
3. **右侧参数微调面板**：调色盘（修改 `tintChannels`）、挂件微调偏移滑块（Fine-tune Offset/Scale）、键盘布局与视角绑定。
4. **顶部包管理栏**：拖拽或选择 `.taengpack` 导入（自动跑校验报告并提示失败原因）、保存为本地穿搭预设、一键打包导出当前自制方案为 `.taengpack`。

---

## 5. 首批官方内置泰蛋主题预设（基于官方实物图校准）

1. **`classic-fresh-taenggeu`（官方常规公仔尺寸 Fresh 泰蛋 · 默认）**：参考 `8cm` 常规公仔比例（与烤蛋同比例基底：`H/W ≈ 1.15–1.20:1`），纯白软绒蛋身 + 奶油黄锯齿蛋壳底边 + 小短脚 + 翘眼角黑豆眼 / `ω` 嘴 / 右眼下黑痣 + 奶油白 65% 立体机械键盘。
2. **`baked-egg-official`（官方 #1 烤蛋 Baked Egg ver.）**：焦糖烘烤渐变蛋身（脱帽态带额头墨镜晒痕彩蛋）+ 深焦糖锯齿底壳 + **奶黄波点头巾帽（带下巴系带结）** + **黑圆框墨镜** + 暖木色键盘。
3. **`giant-30cm-taenggeu`（30CM 巨大圆胖限定态）**：基于官方 `#14 30CM DOLL` 实物比例（`H/W ≈ 1.075:1` 更宽矮圆润的抱枕团子体态），作为独立体型/纪念形态供工坊切换。
4. **`doll-blanket-cozy`（官方 #3 毛毯冬日版）**：头顶可拆奶黄锯齿蛋壳帽 + 披裹奶白小毛毯（`shell` 替换件）+ 暖色桌面。
5. **`sauna-yangmeori`（汗蒸房羊角毛巾衍生套）**：烤蛋涂装 + 汗蒸房羊角毛巾帽（`headwear`）+ 暖木汗蒸桌垫，作为社区/衍生工坊代表套装。
