# Taenggeu Pet 项目进度与下一阶段规划

> 目标：基于 3D + Tauri v2 桌面宠物架构，打造**官方周边质感泰蛋桌面打字伴侣与 `TAENG-GEU STUDIO` 皮肤工坊生态**。

---

## 1. 当前阶段成果与进度总结

| 模块 | 当前状态 | 关键交付与代码落点 |
| --- | --- | --- |
| **3D 角色与周边外设体系** | 已完成 | Blender 5.2.1 LTS 产出 3 套校准蛋身基模（`taenggeu-fresh`、`taenggeu-baked-egg`、`taenggeu-baked-naked`，含站/坐双姿态脚部与 10 款官方表情和专注表情）、4 套独立部件（`yellow-jagged-shell`、`polka-dot-cap`、`round-sunglasses`、`sauna-yangmeori`）及无表情圆润后掌锯齿鼠标 `taenggeu-mouse.glb`（[scripts/blender/README.md](../scripts/blender/README.md)） |
| **3D 引擎与互动状态机** | 已完成 | `TaenggeuScene` + `KeyboardStage` + `CuteMouse` + `PetStateMachine`：支持视线跟随、双眨眼、晃鼠惊讶、连戳鼓气 `💢`、拖拽惯性、站/坐姿切换与双轴体音效；已修正各相态（含捂眼/打盹）蛋形保真与 3D Fresh 原皮官方乳白/奶黄校色 |
| **TAENG-GEU STUDIO 皮肤工坊** | 已完成 | 极简周边化 UI（[workshop.html](../workshop.html)）、双向聚焦配色定制（[src/app/workshopMain.ts](../src/app/workshopMain.ts)）、11 款表情试戴、键盘/鼠标 `65%–145%` 独立缩放、`.json` / `.taengpack` 皮肤导出与导入闭环 |
| **原生桌面与分发** | 双平台已交付，部分场景待实机验收 | macOS Universal 与 Windows x64 支持托盘、全局输入、隐私保护、安装与更新。详见[发布手册](RELEASE.md) |
| **v0.4.0 数据与陪伴** | 已发布 | 本地备份、外观方案、统计、六项成就与听歌联动 |
| **v0.4.1 输入与窗口** | 功能已完成 | [键鼠反馈与位置控制](#v041桌宠输入反馈与窗口控制) · [更新说明](releases/v0.4.1.zh-CN.md) |
| **v0.5.0 外观与互动** | 准备发布 | [暖奶油设置中心、八套官方皮肤、四区互动、专注与听歌联动](#v050-外观与互动) · [更新说明](releases/v0.5.0.zh-CN.md) |

---

## 2. 分阶段任务清单（Milestone Checklist）

### 已完成
- [x] 建立仓库规范、Schema 校验（`workshop/schemas/` + `scripts/validate-workshop-pack.mjs`）与任务协作规范（[AGENTS.md](../AGENTS.md)）
- [x] 完成 Blender 5.2.1 LTS 校准模型与蛋形轮廓（`scripts/blender/egg-profile.json`）、10 款表情及蛋形鼠标
- [x] 修复 3D「捂眼」及全部相态的蛋形压扁变形问题，保持官方轮廓零形变
- [x] 校准 3D Fresh 原皮照明、`NeutralToneMapping` 与绒毛材质色彩，消除偏灰现象

### 桌面与分发基础

勾选表示该项所述的实现或验证已完成。实机验收单独列出，CI 通过仅覆盖对应自动化场景。

#### P0：macOS 原生桌面闭环与操控细节
- [x] **P0-1 窗口缩放、透明度与穿透临时拖动**：开放 `scale`（40%–160%）、`opacity`（30%–100%）与 `fpsCap`（30/60 FPS）热更新，并在开启鼠标穿透时支持按住 `Option` 临时拖拽解锁（`src/app/` + `src-tauri/`）
- [x] **P0-2 隐私态增强与键盘隐身**：`privacy` 捂眼态彻底清除并静默 3D 键盘与鼠标高亮反馈，保持蛋形零变形且不叠加额外遮罩（[src/app/petMain.ts](../src/app/petMain.ts) + 3D 舞台）
- [x] **P0-3 macOS AX 隐私探测熔断与 `tauri dev` 实机联调**：为 [src-tauri/src/guards/privacy.rs](../src-tauri/src/guards/privacy.rs) 增加 50ms AX 超时与指数退避熔断；实机运行 `pnpm tauri dev` 并修复 [src-tauri/src/input/input_hook.rs](../src-tauri/src/input/input_hook.rs) 中 `CFRunLoopRunInMode(kCFRunLoopCommonModes)` 导致 100% CPU 空转的问题，确认 `NSStatusWindowLevel` 浮窗正常驻留。
- [ ] 在真实密码输入框复核隐私状态切换和输入反馈清理。

#### P3：跨平台、打包签名与自动更新
- [x] **P3-1 Windows 跨平台底层补全**：已实现 [windows_display.rs](../src-tauri/src/platform/windows_display.rs)、[win_autostart.rs](../src-tauri/src/win_autostart.rs)、以及 [input_hook.rs](../src-tauri/src/input/input_hook.rs) / [privacy.rs](../src-tauri/src/guards/privacy.rs) / [game_detect.rs](../src-tauri/src/guards/game_detect.rs) 的 `#[cfg(windows)]` 分支与接线。
- [x] **P3-2 应用内检查更新与校验**：已实现并接入 [updater.rs](../src-tauri/src/updater.rs)（语义化版本比较、HTTPS + SHA-256 校验下载、后台静默巡检与托盘「检查更新」入口）
- [x] **P3-3 签名脚本与 CI 打包**：保留 [macOS 签名脚本](../scripts/macos-codesign.sh)，[GitHub Actions 工作流](../.github/workflows/release.yml)支持正式版本标签触发、手动构建和收集 macOS Universal 与 Windows x64 artifacts。

#### 泰蛋光标皮肤

- [x] 设置和托盘可启用泰蛋光标。设置支持独立预设、跟随桌宠皮肤、大小和预览。
- [x] macOS 原生穿透浮层保留系统指针，支持密码与全屏护盾，设置可导出 Mousecape `.cape`。
- [x] Windows 生成 `.cur` / `.ani`，支持保留系统文本光标，以及主动关闭、退出、异常重启和卸载时恢复。
- [x] 共用 2.5D 直立泰蛋绘制。Windows 烘焙 17 项光标角色，设置可逐项预览，macOS 伴随响应点击、拖动、打字和长时间静置。
- [x] Windows 光标启用前做原生加载检测，动态格式不可用时回退静态帧，设置可导出本地诊断日志。
- [x] 光标刷新失败后尝试静态方案，拆分注册表恢复与指针刷新诊断。
- [ ] 实机验收多显示器跟随、输入与全屏护盾、Mousecape 导入，以及 Windows 替换和恢复全流程。

#### TaenggeuPet v0.1.0 独立首发与网站

- [x] 独立站点包含互动首页、下载页和在线皮肤工坊，使用 `pnpm build:site` 输出至 `dist-site/`。
- [x] 应用默认从 Cloudflare Pages 的 `/releases/latest.json` 检查更新，与下载页共用 [清单生成脚本](../scripts/generate-release-manifest.mjs)的输出。
- [x] 编写 [发布手册](RELEASE.md)，覆盖 macOS ad-hoc 签名、Windows x64 NSIS、Pages 静态首发与后续公开发行仓。
- [x] 官网生产部署至 [taenggeu-pet.pages.dev](https://taenggeu-pet.pages.dev/)，首页、下载页、在线工坊及清单接口已验证。
- [x] 在 Pages 同时发布 macOS Universal、Windows x64 安装包和 v0.1.0 更新清单，逐包验证线上 SHA-256。
- [x] 在独立 [GitHub 公开发行仓](https://github.com/zeromart309/taenggeu-pet-releases/releases/tag/v0.1.0) 发布相同附件。
- [ ] 评估 CNB、AtomGit 或 OSS，配置国内镜像，验证匿名下载及 `TAENGGEU_UPDATE_URL` 镜像更新。
- [ ] 在干净的 macOS 和 Windows 环境验收首次安装、权限与升级。


#### v0.2.0：Windows 安装体验与桌面应用内更新

- [x] Windows NSIS 默认仅当前用户安装，用户选择所有用户时请求 UAC。复用泰蛋图标，安装器支持简体中文、英语、韩语和日语，默认使用 Windows 语言并允许自选。
- [x] Windows 已安装版支持查看更新、确认安装、校验 SHA-256、覆盖升级和重启，保留安装范围、安装位置和用户设置。
- [x] macOS 支持应用内下载、验证发布签名、替换应用并重启。
- [ ] 在 macOS 验证安装位置不可写时的下载回退。
- [x] Windows x64 便携版复用安装包的同一次编译，发布独立 ZIP、SHA-256 和运行说明。便携版可检查版本并手动下载新版。
- [x] 官网、GitHub Release 和应用共用中文与英文发布说明。校验版本号、Git Tag、安装包和清单一致。
- [x] 正式 tag 触发双平台构建，发布命令按 CI run 校验产物并支持重跑。
- [ ] 在 Actions 单独对比 macOS 完整缓存与仅依赖缓存，记录两种策略的冷、热耗时。
- [x] 优化 GitHub Actions 的 Rust 缓存及并行构建。[旧版基线](https://github.com/zeromart309/taenggeu-pet/actions/runs/47293903386) 用时 18 分 59 秒。[冷缓存](https://github.com/zeromart309/taenggeu-pet/actions/runs/47328262363) 10 分 06 秒，[热缓存](https://github.com/zeromart309/taenggeu-pet/actions/runs/47329797985) 3 分 53 秒，三个 Rust 缓存均命中。
- [x] 在本机用隔离包验证 macOS 签名更新、覆盖安装和重启。从 0.1.99 升级到 0.2.0 后，同证书签名的测试包保留了辅助功能与输入监控授权。
- [x] 验收 GitHub CI 的 Universal macOS 签名产物、更新归档签名和内嵌公钥。
- [ ] 验收从 v0.1.0 ad-hoc 包迁移后的 macOS 授权行为。
- [x] 在 Windows x64 CI 验收当前用户静默安装、保留 v0.1.0 自定义目录的覆盖升级和卸载清理。
- [ ] 在 Windows 上验收交互式 UAC、应用内安装后重启和便携版普通权限启动。

#### Windows 安装路径、托盘图标与设置

- [x] 全用户安装通过 UAC 后可选择受保护的本地目录。Windows CI 已验证默认目录、自定义目录、重装保持路径与卸载清理。
- [x] 托盘图标沿用 App 母版的无描边白蛋、金黄蛋壳和弧形高光。
- [x] 设置平时收起更新说明，在安装或下载确认时显示，检测到已安装版本变更后显示一次。
- [x] Windows 设置与托盘提供手动请求 UAC 的管理员重启入口。
- [x] 外观设置可选皮肤目录、打开目录或恢复默认。可复制原自定义皮肤，保留源文件。
- [x] 互动设置支持全屏自动隐藏，独立于全屏节能和手动隐藏。
- [x] 外观设置可调整键鼠间距（50%–175%），3D 即时更新，100% 保留原始布局。
- [x] 桌宠、工坊和官网试玩统一为 3D。旧版渲染模式字段不再影响启动。
- [x] 设置与工坊共用十个可点选的 3D 机位，桌宠右键菜单可直达并显示当前机位。
- [ ] 实机复核 Windows UAC 批准、取消和替代凭据，Windows 全屏切换，以及两端实际升级后的更新说明。

#### v0.4.1：桌宠输入反馈与窗口控制

- [x] 互动设置可独立切换鼠标点击提示、按键字符气泡和键盘水平摆放。气泡跟随皮肤颜色，隐私状态会立即清除气泡。
- [x] 桌宠右键菜单和托盘提供位置锁定／解锁及手动隐藏。通过托盘恢复显示，手动隐藏与全屏自动隐藏分别处理。
- [x] macOS 实机验证托盘隐藏／显示、全屏自动隐藏及退出后恢复。进入全屏前手动隐藏的桌宠在退出全屏后仍保持隐藏。 系统事件自动化验证了 Option 临时拖动、位置锁定，以及重启恢复拖动后的坐标。
- [x] 键鼠气泡改为 3D 键帽与鼠标模型动态锚点队列（键盘最多 5 个、鼠标最多 3 个并带错落上浮动画），常用大键（`Space`/`Enter`/`Backspace`/`Del`）支持四语显示；macOS 补全鼠标中键点击提示，设置页同步「锁定位置」开关，macOS 拖拽收尾增加超时保护。
- [x] 组合键合并显示，单按修饰键不弹气泡，连续同键或同按钮聚合计数。滚轮方向箭头可独立开启，滚动与中键按压在滚轮中心触发星芒。
- [x] 浏览器同屏对比按键与滚轮反馈，两者共用金色上浮粒子。
- [ ] 在 macOS 和 Windows 原生窗口复核组合键、连击聚合、中键和滚轮反馈，验证隐私状态下无气泡或粒子残留。
- [ ] 在 Windows 验证位置锁定、拖动后重启恢复与托盘隐藏。

#### v0.6.0 成就与收藏

- [x] 八枚常规成就与三枚隐藏专辑徽章，保留旧收藏。开启使用统计后记录番茄钟完成次数，开启听歌联动后累计匹配的泰妍专辑或曲目播放时长，满 15 秒解锁。
- [x] 在「我的」和工坊展示徽章与线索，桌宠排队播放暖金礼花与领取提示，浏览器工作台支持模拟解锁。

#### v0.5.0 外观与互动

- [x] 设置中心与工坊统一外观，八套官方预设支持实时预览、切换和成就领取。
- [x] 合并四区互动、六种新表情、随机动作、机械键盘音包、专注计时与三类健康提醒。
- [x] 播放器事件驱动普通音符和泰妍彩蛋，计时贴纸与听歌贴纸上下排列。
- [ ] 实机试玩原生窗口拖动与抚摸、播放器切换和生产环境成就门禁。

#### 桌面设置与交互修复

- [x] 桌面右键菜单使用系统原生弹出菜单，由系统按屏幕可用区域摆放。浏览器预览菜单按实际尺寸避让窗口边缘。
- [x] 独立设置窗口提供系统、浅色和深色主题，覆盖外观、输入、隐私与性能。
- [x] 宠物、键盘、鼠标独立缩放，整体窗口大小单独调整。
- [x] 内置皮肤统一显示「常规水煮蛋」和「墨镜烤蛋」。

#### 四语界面与分组设置

- [x] 桌面设置按「外观／互动／系统」分组，支持键盘切换和深浅色。
- [x] 设置、桌宠、原生菜单和皮肤工坊支持简体中文、英语、韩语、日语，可跟随系统或手动选择。
- [x] 官网首页、下载页和在线工坊共用语言偏好。发布说明和自定义皮肤名称保留作者原文。

#### v0.4.0：本地数据、使用统计与听歌状态

- [x] 保存上一份有效设置。配置无法读取时回退，并在设置页提示恢复。
- [x] 将桌面工坊自定义预设从旧 WebView 存储迁移到本地文件，自动保存与恢复未应用草稿。
- [x] 「设置 → 系统 → 数据与备份」支持导出、预览和恢复偏好、预设、草稿及皮肤包。遇到不同内容的同名皮肤包时保留现有文件，并在确认前显示冲突。
- [x] 「设置 → 互动 → 使用统计」可开启本地每日汇总，查看今日、近七天和累计的陪伴时长、按键及点击次数。统计可清空，可选择随备份导出。
- [x] 新增默认关闭的实验性实时节拍律动。macOS 14.2+ 使用系统音频 Process Tap，Windows 使用 WASAPI 回环。仅在听歌时本地分析，不保存音频，无信号时回到 100 BPM。双平台真实设备验收待完成。
- [x] 监听受支持播放器的播放状态。macOS 支持 Music 应用，Windows 使用系统媒体会话的音乐类型。耳机使用 Blender 生成的模型，工坊可直接预览，隐私状态优先。
- [ ] 实机验收 macOS 与 Windows 的跨机备份还原、全局键鼠计数和播放器启停联动。

#### 个人配置与陪伴成就

- [x] 设置新增「我的」，合并统计和备份入口，提供七日趋势和当前外观。
- [x] 支持保存、切换和删除桌面外观方案，方案随备份迁移。
- [x] 提供六项陪伴成就，进度来自本地统计，旧统计可回算解锁日期。
- [x] 按[成就与解锁规划](achievements.md)加入可领取奖励、收藏和工坊中的解锁预览。

#### 云同步、泰蛋通行证与成就生态（基于已发布的 v0.7.1，尚未发布）

详细架构与接口设计见[云同步与泰蛋通行证规划](cloud-sync-plan.md)。

- [x] **M1 本地验证**。预览与生产 D1 分离，发布归档校验绑定，数据库迁移顺序为 0001、0002、0003（头像）。匿名遥测独立选择并默认关闭。见 [Cloudflare 运维手册](cloud-sync-ops.md)。
- [x] **M2 本地实现**。四语通行证与 PNG、系统钥匙串、重签作废旧卡、设备吊销、全端退出、云端 JSON 与二次确认删除。
- [x] **M3 本地实现**。本机日桶取最大值、跨设备求和、成就收藏取最早时间、清空和 ZIP 恢复防重、外观白名单与方案版本冲突保护。自动同步独立选择，持久化队列按 20 日推进，启动拉取、6 小时合并、UTC 日上限与退避。
- [ ] **M1–M3 发布门槛**。预览联调、限额告警演练、密钥轮换、备份恢复与删除重放、合规及 Mac/Windows 双设备钥匙串实测。M4/M5 原型隔离，当前同步无需 R2。
- [x] **通行证邮箱注册本地验证**。新客户端填写昵称和邮箱即可领证，旧客户端可省略邮箱。已模拟验证独立 PNG 纪念卡、邮箱找回、更正邮箱后重签及旧会话失效。真实投递与线上 D1 待验。
- [ ] **M4 发信与找回**。确认发信子域和服务端授权，验收真实投递及双平台注册。邮箱找回仍为原型，保留口令登录。
- [ ] **M5（v0.8.0）**：验签活动、校验 R2 部件、限次兑换，补齐工坊与互动支线。成就墙默认关闭，可撤回，公开数据范围见上方规划。

#### 后续规划（P1 / P2）
- [ ] **P1**：内置 MCP Server + AI 编程伴侣联动、OBS 原生 Alpha 透明直播源（`/obs.html`）
- [ ] **P2**：#3 毛毯冬日版与汗蒸房官方预设、分区点击反馈、真实轴体采样音包

---

## 3. 工程约束（Handoff Notes）
- **任务确认门禁**：每次开展新任务或通过 Orca 分派 worker 前，先明确任务边界与验证方案并经用户确认。
- **3D 建模规范**：所有 `.glb` 资产必须由本地 Blender 5.2.1 LTS 生成或迭代（`scripts/blender/`），禁止用图像生成工具替代。
- **皮肤部件挂点规范**：皮肤部件挂载在 `BodyGroup` 局部零变换锚点（`Slot_Shell`、`Anchor_HeadTop`、`Anchor_EyeBridge`、`Slot_Face`），动作动画严禁漂移或压扁主体轮廓。
