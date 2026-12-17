# 桌面更新与原目录升级验收

## 2026-12-17 排查

基线 `7f2112f`。设置页确认后调用 `install_available_update({ expectedVersion })`，Rust 在独占更新任务内重新拉取清单，核对版本和本机安装类型。原来命令失败与进度事件都被设置页折叠为“无法安装更新”。可以确定这个提示无法区分失败阶段。缺少报错当时的日志，无法确认那一次失败是网络、权限、文件占用还是其他原因。

- [在线清单](https://taenggeu-pet.pages.dev/releases/latest.json) 当时为 v0.5.0。实取 Universal 更新归档、x64 NSIS、便携 ZIP，三份 SHA-256 均匹配。两个 Darwin 架构指向同一归档。使用临时 Rust 程序、Tauri mock runtime、真实 v0.4.1 副本的内嵌公钥与当前版本，走锁定插件的 restore_update、verify、install，临时包升级至 v0.5.0，codesign 严格校验通过。未启动真实桌宠或重启。agent-browser 用模拟 IPC 验证设置页提交 0.5.0、显示中文 SHA-256 失败、恢复操作。
- 旧版只要可写、签名公钥及签名版本仍匹配，就可沿用 macOS 更新协议。保持两个 Darwin 条目、原始 URL 和签名版本。未配置密钥、只读卷或应用转移状态请从官网下载 DMG，退出后复制到可写的应用目录。不可通过关闭验签解决。
- Windows 发布工作流只打 x64 NSIS，另有便携 ZIP。自定义更新链只用 HTTPS 和 SHA-256，未提供 Windows minisign 或 Authenticode 保证。保留 v0.4.1、v0.5.0 使用的 /TAENGUPDATE、PID、nonce、UpdateReady 交接，已安装普通权限客户端可尝试直接升级。旧客户端在启动新版安装器之前的失败不能靠新包修复。可先普通权限重开，仍失败就退出托盘并运行官网下载的 setup.exe 覆盖。v0.1.0 走手动迁移，便携版手动换包。
- 日志在 Tauri app_log_dir 下的 cursor.log 和 cursor.previous.log，记录时间、应用版本、阶段和有限错误码。安装命令与进度事件只发固定错误码，避免记录路径、原始异常、URL、授权参数或 nonce。默认只对临时网络失败、超时和 502–504 重试一次。Windows 交接后由辅助进程负责重启与提示。
- 锁定 Tauri 2.13.0、CLI 2.12.6、updater 2.14.1。对照 [CLI 源模板](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.6/crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi)、[安装器文档](https://v2.tauri.app/distribute/windows-installer/) 和 [更新器文档](https://v2.tauri.app/plugin/updater/)。本项目替换了上游维护页、CheckIfAppIsRunning 与 /UPDATE 逻辑。自定义模板以 user 启动，HKCU 原目录免提权，HKLM 从注册记录重读可信路径并通过 runas 请求 UAC。受保护的新目录选择所有用户，在管理员阶段选择路径。拒绝向提权子进程透传普通用户指定的任意目录。不把受保护的 HKCU 旧记录静默迁移为 HKLM。权限异常应修复原目录权限再重试。
- 临时只读浅克隆 Clash Verge Rev `0faba1a2ab9ab29a32f6be8a0919368180d8cf03`。[依赖锁](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/Cargo.lock) 中 Tauri 2.13.1、updater 2.14.1，[CLI](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/package.json) 为 2.13.1。[Windows 配置](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/src-tauri/tauri.windows.conf.json) 固定 perMachine NSIS，[自定义模板](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/src-tauri/packages/windows/installer.nsi) 使用 [预构建生成的 core-hashes.nsh](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/scripts/prebuild.mjs)。[更新配置](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/src-tauri/tauri.conf.json) 使用 passive 和多个端点，[Rust 流程](https://github.com/clash-verge-rev/clash-verge-rev/blob/0faba1a2ab9ab29a32f6be8a0919368180d8cf03/src-tauri/src/core/updater.rs) 复核版本、复用已验证缓存并调用插件安装。没有执行该仓库脚本。泰蛋保留双范围、普通权限重启和现有协议。手动升级只处理同会话、同路径、唯一锁定实例，旧版按 [RM_UNIQUE_PROCESS 注册](https://learn.microsoft.com/en-us/windows/win32/api/restartmanager/nf-restartmanager-rmregisterresources)，不按进程名强杀。

## Windows 验收

在一次性 Windows x64 环境调用 scripts/windows-installer-smoke.ps1，提供 InstallerPath、LegacyInstallerPath 和 Version。默认管理员模式覆盖新装、锁主程序、锁卸载器、错误 PID、旧版自定义目录、保留用户文件、不安全目录和受保护目录。加入 -InteractiveUpgrade 验证取消、带进程升级和实际辅助进程重启。此测试模拟 Rust 发出握手及退出许可。再从普通用户终端加同一开关验证 UAC 拒绝和批准。手动补测其他用户实例、占用超时后释放并重试、便携版、真实旧客户端直接更新。

本轮 macOS 主机以已校验的 v0.5.0 便携 EXE 作载荷编译新 NSIS 模板成功，独立 Windows Rust 更新模块交叉检查通过。完整交叉构建缺 llvm-rc。未在 Windows 执行冒烟、PowerShell 或 UAC。文件通过同目录暂存后分别替换，主程序最后提交。两个文件和注册表没有跨资源事务，提交中断时应从同一安装包修复原目录。
