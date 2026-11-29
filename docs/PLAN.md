# Taenggeu Pet 复刻 KuroCat 模式总体方案计划（细化版）

> 目标：在全新仓库 `taenggeu-pet` 中，彻底抛弃旧版 `Project/taenggeu` 的 2D 精灵架构包袱，参考 `references/kurocat` 的成熟 3D + Tauri v2 模式，打造具有**立体键盘互动、隐私防偷窥、智能降耗与完整分块工坊生态**的泰蛋 3D 桌面宠物。

---

## 1. 核心决策与技术基线

| 维度 | 确定方案 |
| --- | --- |
| **形象继承与重塑** | 保留泰蛋标志性蛋形轮廓、奶黄碎裂蛋壳、黑豆眼 `ω` 嘴及烤蛋衍生气质；升级为 Three.js Toon 3D 模型（[character-design-3d.md](character-design-3d.md)） |
| **工程架构** | Tauri v2 + Rust 原生壳 + Vite + TypeScript + Three.js，彻底前后端状态解耦（[architecture-blueprint.md](architecture-blueprint.md)） |
| **平台与权限** | macOS 优先落地（兼容 Windows 抽象）；全局键鼠联动设为**可选开关 + 优雅权限引导 + 无权限平滑降级** |
| **系统实用特性** | 系统级密码框防偷窥（泰蛋捂眼）+ 全屏/游戏检测自动降帧节能 |
| **扩展生态** | 完整分块皮肤与饰品工作坊（8 大插槽、独立 3D 工坊编辑器、`.taengpack` 校验脚手架与导入导出，见 [workshop-spec.md](workshop-spec.md)） |
| **暂缓模块** | OBS 透明源与 AI/MCP 服务端首期不纳入，但通过单向事件总线与标准化 JSON Schema 保留扩展接口 |

---

## 2. 分阶段实施计划与验收标准

### Phase 0：对标梳理与规范落地
- [x] 创建独立仓库 `taenggeu-pet` 并引入 `references/kurocat`
- [x] 完成 3D 泰蛋美术规范、系统架构蓝图与分块工坊规范
- [ ] 阅读 `references/kurocat` 中 `input_hook.rs`、`privacy.rs`、`game_detect.rs`、`macos_window.rs` 的关键实现细节，沉淀为 `docs/adr/` 决策记录
- [x] 在 `workshop/schemas/` 编写 `pack-manifest.schema.json`、`part.schema.json`、`preset.schema.json`（已配合 `scripts/validate-workshop-pack.mjs` 与 `skins/presets/official-starter/` 验证通过）

**阶段验收**：Schema 可独立校验示例穿搭 JSON（已验证 `pnpm validate:pack skins/presets/official-starter`）；`docs/adr/` 决策记录待补齐。

---

### Phase 1：Tauri v2 透明桌面壳与可选权限底座
- [x] 初始化 `package.json`、`tsconfig.json`、`vite.config.ts` 与 `src-tauri/`（Tauri v2 + Rust，已通过 `cargo check`）
- [x] 编写透明置顶无边框窗口（`pet` 主窗口）、多屏幕边界保护、边缘吸附、托盘菜单与 macOS 全局键鼠监听/权限探测模块（`src-tauri/src/{lib,config,tray,platform/*,input/*}.rs`）
- [ ] 在真实 Tauri 桌面容器（`pnpm tauri dev`）下完成 macOS 透明置顶、点击穿透恢复、多屏拖拽吸附与辅助功能权限授权实机联调验收

**阶段验收**：应用可在 macOS 稳定透明置顶、拖拽贴边、开启穿透后通过托盘恢复；开启全局键鼠开关后能实时向前端派发标准化按键/鼠标事件流。

---

### Phase 2：3D 泰蛋原型、立体键盘与多视角引擎
- [x] 完成官方照片校准的 Blender 5.2.1 LTS `.glb` 模型体系：常规 8cm `taenggeu-fresh.glb`、`taenggeu-baked-egg.glb`、`taenggeu-baked-naked.glb`、巨大 30cm `taenggeu-giant-30cm.glb` 及分块部件（`yellow-jagged-shell.glb`、`polka-dot-cap.glb`、`round-sunglasses.glb`）
- [x] 实现 `Spring1D` / `Spring3D` 物理引擎、`TaenggeuScene` 3D 场景与 `GLTF/GLB` 加载挂载、`KeyboardStage` 65%/75%/108% 立体键盘与鼠标同步、4 套预设视角与 `PetStateMachine` 状态机
- [x] 支持浏览器独立预览模式（`src/platform/bridge.ts` Mock/Browser Bridge，`http://127.0.0.1:1420/`）
- [ ] 完成真实全局键盘输入事件驱动桌面 `pet` 窗口的端到端敲击压测与性能优化（确认无异常抖动与多余开销）

**阶段验收**：打字时泰蛋双手准确拍击对应区域 3D 键帽、蛋身有 Q 弹物理响应、无明显 CPU/GPU 异常抖动。

---

### Phase 3：密码框防偷窥与智能降耗
- [x] 在 Rust 端编写 `src-tauri/src/guards/{privacy,game_detect}.rs` 检测框架，并在前端接入捂眼（`privacy`）与节能（`powersave`）动作触发预览
- [ ] 在 macOS 实机验证密码输入框（`IsSecureEventInputEnabled` / `AXSecureTextField`）可靠捂眼与离开延时恢复
- [ ] 在 macOS 实机验证全屏视频/游戏焦点检测降帧生效，并检查 `PlatformAdapter` Windows 平台路径兼容编译

**阶段验收**：在系统密码框/终端输入密码时泰蛋可靠捂眼；进入全屏视频或游戏时帧率与功耗显著下降。

---

### Phase 4：完整分块皮肤与饰品工坊生态
- [x] 开发独立工坊页面（`workshop.html` + `src/app/workshopMain.ts` + `src/workshop/catalog.ts`）：3D 自由轨道视角、居中视口自适应、8 大插槽切换、预设切换、深浅舞台切换、全部动作状态试播
- [x] 编写 Rust 侧 `.taengpack` 导入/导出与安全路径校验（`src-tauri/src/workshop/mod.rs`）与 CLI 包校验器（`scripts/validate-workshop-pack.mjs`）
- [ ] 完成工坊调色盘染色、挂件偏移微调向 3D 场景的完整实时写回与持久化，以及 Tauri 桌面端 `.taengpack` 导出→校验→导入闭环实机验证
- [ ] 补齐官方预设与对应独立 3D 部件资产（当前内置 3 套预设：`classic-fresh-taenggeu`、`baked-egg-official`、`giant-30cm-taenggeu`；`concert-stage` / `late-night-coder` 及羊角毛巾帽/应援手灯/小夜灯 GLB 待后续由 Codex Blender 管线生成并接入）

**阶段验收**：用户可在工坊中自由混搭部件、微调颜色与挂件位置、一键测试捂眼/打字等动作、导出 `.taengpack` 并可在另一本地库校验后成功导入使用。

---

## 3. 当前接力约束与环境说明（Handoff Notes）

- **3D 建模红线**：所有 `.glb` 模型必须由本地 **Codex + Blender 5.2.1 LTS** 生成或迭代（脚本位于 `scripts/blender/`），禁止用图像生成工具替代 3D 模型导出。
- **最近一次已验证基线**：
  - `pnpm typecheck && pnpm build`：通过。
  - `pnpm validate:pack skins/presets/official-starter`：通过（`ok: true`）。
  - 浏览器预览（`http://127.0.0.1:1420/` 与 `http://127.0.0.1:1420/workshop.html`）：零控制台错误，工坊 3D 画布（泰蛋 + 键盘 + 鼠标）已完成视口与 `OrbitControls` 居中修复。
- **建议下一步优先级**：
  1. 启动 `pnpm tauri dev` 做真实 macOS 透明桌面宠物联调（窗口透明/置顶/穿透/托盘/工坊联动）。
  2. 实机验证 macOS 辅助功能全局键鼠监听、密码框防偷窥、全屏降帧与 `.taengpack` 导入导出闭环。
  3. 按需要补齐工坊染色/偏移写回与 `docs/adr/` 决策记录。
