# Taenggeu Pet 系统架构蓝图

本架构采用模块化 3D + Tauri v2 桌面宠物设计，严格拆分渲染、物理状态、窗口平台适配与工坊装配边界，并为**分块创意工坊**与**可选权限降级**提供清晰隔离。

---

## 1. 核心架构分层与模块职责

围绕高帧率透明桌宠与可定制皮肤工坊，整体拆分为以下核心模块：

| 模块路径 | 核心职责 | 设计要点 |
| --- | --- | --- |
| `src/engine/scene/TaenggeuScene.ts` & `KeyboardStage3D` | Three.js 场景、`Spring1D`/`Spring3D` 弹簧物理、双手追键、3D 键帽动画与气泡粒子 | 将场景渲染、骨骼挂点、弹簧物理、粒子系统与插槽装配解耦 |
| `src/engine/shaders/` & `src/skins/` | Taenggeu Toon / 烤蛋渐变着色器与分块皮肤配置 | 通过 JSON Schema 驱动的分块插槽装配器统一管理材质与部件 |
| `src-tauri/src/lib.rs` & `macos_window.rs` | 拖拽边界留白防丢失、多屏联合边界保护、窗口透明置顶与穿透 | 抽象 `PlatformAdapter` trait，优先打磨 macOS，Windows 同步保留边界接口 |
| `src-tauri/src/input_hook.rs` & `mac_keycodes.rs` | 全局键鼠事件捕获与 macOS 键码映射 | 支持**运行时权限状态机与热切换**：未授权时进入 `LocalFallbackMode`，授权后无缝激活全局联动 |
| `src-tauri/src/privacy.rs` | macOS `IsSecureEventInputEnabled` / `AXSecureTextField` 检测 | 独立 `PrivacyGuardService`，触发时自动进入 `PrivacyShield` 遮眼保护状态 |
| `src-tauri/src/game_detect.rs` | 全屏/游戏进程检测降耗 | 独立 `PowerWatchdog`，与动画循环帧率调度器解耦 |
| `src-tauri/src/workshop.rs` | 皮肤列表枚举与路径安全校验 | 完整 `WorkshopService`：支持 `.taengpack` 解压校验、面数/贴图门禁、跨包混搭预设存储 |

---

## 2. 目录与代码分层规划（待初始化）

### 前端工程 `src/`
```text
src/
├── app/
│   ├── petMain.ts              # 桌面宠物主窗口入口（无多余 UI，极致轻量化）
│   └── workshopMain.ts         # 独立工坊编辑器窗口入口（多窗口共享内核）
├── engine/
│   ├── scene/
│   │   ├── TaenggeuScene.ts    # Three.js 渲染器、多视角相机、动态帧率调度（节能降帧）
│   │   ├── TaenggeuRig.ts      # 泰蛋骨架、程序化几何体与 GLB 替换接口
│   │   ├── KeyboardStage.ts    # 3D 键盘（65%/75%/108%）、鼠标与触控板舞台
│   │   └── ParticleFx.ts       # 敲键气泡、爱心、Zzz、害羞等轻量 3D 粒子
│   ├── physics/
│   │   └── springs.ts          # Spring1D / Spring3D 与双手目标追键插值
│   └── shaders/
│       └── taengToon.ts        # 泰蛋柔光卡通着色器（支持烤蛋焦糖渐变与可染色通道）
├── state/
│   ├── petStateMachine.ts      # 状态优先级仲裁（Privacy > Drag > Typing/Click > Idle/Sleep）
│   └── activityBridge.ts       # Tauri Event 订阅（与具体来源解耦，未来可扩展外部源）
├── workshop/
│   ├── slotAssembler.ts        # 7 大插槽动态挂载、卸载与 GPU 资源回收（dispose）
│   ├── gltfLoader.ts           # GLB/GLTF 安全加载与节点对齐校验
│   ├── packSchema.ts           # TypeScript 类型与运行时校验（与 workshop/schemas 对齐）
│   └── presets.ts              # 内置首批泰蛋官方预设组合
└── ui/
    ├── permissionBanner.ts     # 仅在用户开启联动但未授权时轻提示引导
    └── workshop/               # 工坊编辑器 UI（插槽选择器、调色盘、动作试播、导出）
```

### 原生后端 `src-tauri/src/`
```text
src-tauri/src/
├── lib.rs                      # Tauri Builder、多窗口管理（pet / workshop）、IPC Commands
├── config.rs                   # 原子 JSON 配置持久化（窗口位置、缩放、权限开关、当前穿搭）
├── tray.rs                     # 原生系统托盘（显示/隐藏、穿透、键鼠联动开关、打开工坊、重置位置）
├── platform/
│   ├── mod.rs                  # PlatformAdapter 抽象
│   ├── macos_window.rs         # macOS 透明合成、穿透、NSScreen 多屏边界恢复
│   └── windows_display.rs      # Windows 多屏与窗口适配预留
├── input/
│   ├── mod.rs                  # 可热启停的输入监听控制器
│   ├── permission.rs           # macOS Accessibility / Input Monitoring 检测与系统设置直达
│   ├── input_hook.rs           # 全局键鼠采样（仅派发按键区/键码视觉映射信号，不落盘日志）
│   └── mac_keycodes.rs         # macOS 键码 -> 标准键盘布局 ID 映射
├── guards/
│   ├── privacy.rs              # 密码框安全输入检测
│   └── game_detect.rs          # 全屏/游戏进程检测
└── workshop/
    ├── manager.rs              # 本地工坊库扫描、默认预设、混搭方案读写
    └── archive.rs              # `.taengpack` 导入解压（Zip Slip 防护）与导出打包
```

---

## 3. 核心状态优先级与降级机制

### 状态仲裁优先级（从高到低）
1. **Paused / Hidden**：托盘暂停或隐藏时停止一切动画更新与全局监听采样。
2. **Privacy Guard（密码防偷窥）**：一旦检测到安全输入焦点，强制进入「捂眼闭眼」姿态并屏蔽键盘视觉高亮，**不受普通按键打断**。
3. **Direct Drag（用户拖拽宠物）**：实时跟随光标与屏幕边缘吸附，释放后持久化相对显示器的安全坐标。
4. **Input Reaction（键鼠联动）**：仅当「联动开关开启 且 系统权限已就绪」时响应全局键鼠；否则仅响应宠物窗口内的直接点击互动。
5. **Power Save（全屏/游戏节能）**：全屏时切换为低帧率（如 `12fps`）或轻度打盹姿态；退出全屏后即时恢复目标帧率（`60fps`）。
6. **Autonomous Idle（待机微动作）**：呼吸、眨眼、随机张望与小幅晃动。

### 权限优雅引导流程
```text
用户开启「全局键鼠联动」
   ├── macOS 检测已授权 ──> 立即启动 InputHook，进入全功能打字联动
   └── 未授权 ──> 不崩溃、不反复系统弹窗骚扰
                   ├── 托盘状态显示「联动待授权（点击前往设置）」
                   ├── 宠物窗口可展示一次轻量化引导条（支持一键跳转系统隐私设置 & 暂不开启）
                   └── 此时依然保持完整 3D 展示、拖拽、点击互动与工坊换装体验
```
