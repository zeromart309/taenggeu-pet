# Taenggeu Pet 项目进度与下一阶段规划

> 目标：基于 2.5D/3D + Tauri v2 桌面宠物架构，打造**官方周边质感泰蛋桌面打字伴侣与 `TAENG-GEU STUDIO` 皮肤工坊生态**。

---

## 1. 当前阶段成果与进度总结（v0.4 Milestone）

| 模块 | 当前状态 | 关键交付与代码落点 |
| --- | --- | --- |
| **3D 角色与周边外设体系** | 已完成 | Blender 5.2.1 LTS 产出 3 套校准蛋身基模（`taenggeu-fresh`、`taenggeu-baked-egg`、`taenggeu-baked-naked`，含站/坐双姿态脚部与 7 款官方表情）、4 套独立部件（`yellow-jagged-shell`、`polka-dot-cap`、`round-sunglasses`、`sauna-yangmeori`）及无表情圆润后掌锯齿鼠标 `taenggeu-mouse.glb`（[scripts/blender/README.md](../scripts/blender/README.md)） |
| **2.5D / 3D 双引擎与互动状态机** | 已完成 | `Taenggeu25DScene` + `TaenggeuArt25D` 与 `TaenggeuScene` + `KeyboardStage` + `CuteMouse` + `PetStateMachine`：支持视线跟随、双眨眼、晃鼠惊讶、连戳鼓气 `💢`、拖拽惯性、站/坐姿切换与双轴体音效；已修正各相态（含捂眼/打盹）蛋形保真与 3D Fresh 原皮官方乳白/奶黄校色 |
| **TAENG-GEU STUDIO 皮肤工坊** | 已完成 | 极简周边化 UI（[workshop.html](../workshop.html)）、双向聚焦配色定制（[src/app/workshopMain.ts](../src/app/workshopMain.ts)）、7 款表情试戴、键盘/鼠标 `65%–145%` 独立缩放、`.json` / `.taengpack` 皮肤导出与导入闭环 |
| **Tauri 原生基础模块** | 待实机联调 | Rust 侧已编写窗口/托盘/键鼠 Hook/隐私/全屏降耗模块（`src-tauri/src/`），macOS 实机闭环与 Windows/Linux 跨平台及更新发布流待推进 |

---

## 2. 分阶段任务清单（Milestone Checklist）

### 已完成（v0.4 收尾）
- [x] 建立仓库规范、Schema 校验（`workshop/schemas/` + `scripts/validate-workshop-pack.mjs`）与任务协作规范（[AGENTS.md](../AGENTS.md)）
- [x] 完成 Blender 5.2.1 LTS 校准模型与 2.5D 同源轮廓（`eggProfile.json`）、7 款表情及蛋形鼠标
- [x] 修复 2.5D/3D「捂眼」及全部相态的蛋形压扁变形问题，保持官方轮廓零形变
- [x] 校准 3D Fresh 原皮照明、`NeutralToneMapping` 与绒毛材质色彩，消除偏灰现象

### 下一阶段待确认规划：P0（桌面原生闭环）& P3（跨平台、签名与更新基础设施）

#### P0：macOS 原生桌面闭环与操控细节
- [ ] **P0-1 窗口缩放、透明度与穿透临时拖动**：前端开放 `scale`（20%–150%）与透明度控制，在开启鼠标穿透时支持 `Option/Alt` 临时拖拽移动（`src/app/` + `src-tauri/src/platform/`）
- [ ] **P0-2 隐私态增强与键盘隐身**：`privacy` 捂眼态彻底屏蔽键盘按压反馈并增加清晰的隐私护眼/遮罩辨识度，与 `sleep` 打盹拉开区分
- [ ] **P0-3 macOS AX 隐私探测熔断与实机 `tauri dev` 验收**：为 `guards/privacy.rs` 增加 AX 超时/退避防卡顿，并用 `pnpm tauri dev` 完成透明置顶、边缘吸附、权限引导、密码框捂眼与全屏降耗真机验收

#### P3：跨平台、打包签名与自动更新
- [ ] **P3-1 Windows / Linux 跨平台底层补全**：落地 `windows_display.rs`、Windows/Linux 全局键鼠 Hook（`input_hook.rs`）、密码框检测（`guards/privacy.rs`）、全屏检测（`guards/game_detect.rs`）与开机自启
- [ ] **P3-2 应用内检查更新与校验**：参考 `kurocat/src-tauri/src/updater.rs` 实现版本检测、SHA-256 校验与托盘更新入口
- [ ] **P3-3 签名脚本与 CI 发布流水线**：提供 `macos-codesign.sh`（跨版本保留辅助功能权限）与 GitHub Actions 多平台构建发布 workflow

#### 后续规划（P1 / P2）
- [ ] **P1**：内置 MCP Server + AI 编程伴侣联动、OBS 原生 Alpha 透明直播源（`/obs.html`）
- [ ] **P2**：#3 毛毯冬日版与汗蒸房官方预设、分区点击反馈、真实轴体采样音包、多语言 i18n（中/韩/英/日）

---

## 3. 工程约束（Handoff Notes）
- **任务确认门禁**：每次开展新任务或通过 Orca 分派 worker 前，先明确任务边界与验证方案并经用户确认。
- **3D 建模规范**：所有 `.glb` 资产必须由本地 Blender 5.2.1 LTS 生成或迭代（`scripts/blender/`），禁止用图像生成工具替代。
- **皮肤部件挂点规范**：皮肤部件挂载在 `BodyGroup` 局部零变换锚点（`Slot_Shell`、`Anchor_HeadTop`、`Anchor_EyeBridge`、`Slot_Face`），动作动画严禁漂移或压扁主体轮廓。
