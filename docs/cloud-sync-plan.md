# 泰蛋通行证、多端同步与成就生态规划

> 目标：在**零固定服务器成本、免国内 ICP 备案、支持国内网络直连**的前提下，基于现有 Cloudflare Pages 基础设施接入轻量账号体系、多端增量同步、匿名数据统计与线上活动成就系统。

## 1. 设计原则与约束

- **离线优先（Local-First）**：Rust 端本地 `usage.json` 与 `settings.json` 仍为单一事实来源。未开启云同步、断网或服务不可用时，桌宠、统计、成就领取与本地 ZIP 备份行为保持 100% 不变。
- **免费且免备案**：复用现有 `site/` 的 Cloudflare Pages Functions + D1（5 GB 存储 / 每日 500 万次读 / 10 万次写免费）+ R2（10 GB 免流量费）；通过绑定普通海外域名（无需国内 ICP 备案）规避 `*.pages.dev` 在国内的访问波动。
- **零注册门槛**：优先采用「**泰蛋通行证卡片 + 同步口令**」免注册接入，兼容 macOS 未签名包与 Windows 便携版 ZIP（不依赖浏览器自定义协议回调）；后续按需绑定邮箱用于换机找回。
- **隐私红线**：严格延续 `privacyPasswordGuard` 与 `usage.enabled` 的知情同意设计。绝不上传具体按键字符、窗口标题、本地路径或非公开播放记录，遥测仅采集匿名脱敏汇总指标。

## 2. 总体架构

```text
桌面端 (Tauri v2 · macOS / Windows)
  ├── 本地事实源：usage.json / settings.json / keyring 凭证
  ├── 增量同步模块 (src-tauri/src/sync/)
  └── 匿名遥测上报 (按日低频汇总)
          │
          ▼ HTTPS (自定义海外域名 api.<domain>)
Cloudflare Pages Functions (site/functions/api/)
  ├── /api/telemetry          匿名版本与功能分布汇总
  ├── /api/passport/*         通行证签发、口令登录、令牌刷新
  ├── /api/sync/*             增量拉取与提交（日统计 / 成就 / 收藏 / 外观方案）
  ├── /api/auth/email/*       可选邮箱绑定与 6 位数字验证码找回 (Resend)
  └── /api/events/*           云端活动目录与兑换码核验
          │
          ├──► Cloudflare D1  账号、设备、分设备日统计、成就、收藏、方案
          └──► Cloudflare R2  活动限定部件包与公开资源
          │
          ▼
官网与在线工坊 (site/)
  └── 只读公开「泰蛋成就墙」名片页 (/u/<shareCode>)
```

## 3. 核心模块设计

### 3.1 泰蛋通行证与同步口令

1. **一键开启**：用户在设置页「我的」点击开启云同步，客户端调用 `POST /api/passport/create` 创建匿名 `user_id`，返回短期 `access_token`、长期 `refresh_token` 与人类可读的同步口令（格式示例：`TAENG-7K9P-3M2Q`）。
2. **通行证卡片**：前端使用 Canvas 渲染暖奶油风格的**泰蛋通行证 PNG 卡片**（含当前 3D 泰蛋头像、自定义昵称、同步口令与二维码），支持一键保存图片或复制口令。
3. **安全存储**：
   - 服务端数据库仅保存同步口令的高强度哈希（如 Argon2id / PBKDF2-SHA256）与刷新令牌哈希，不存明文口令。
   - 桌面端令牌由 Rust 侧通过 `keyring` crate 存入系统钥匙串（macOS Keychain / Windows Credential Manager），不明文写入 `settings.json`。
4. **跨设备接入**：新设备输入同步口令（或导入通行证卡片二维码）调用 `/api/passport/redeem` 换取新设备的令牌并触发首次双向合并。

### 3.2 多端数据同步与冲突合并

基于 `src-tauri/src/usage.rs`、`src-tauri/src/achievements.rs` 与 `src-tauri/src/profiles.rs` 的现有结构，按数据类型采用不同的无冲突合并规则：

| 数据域 | 现有本地落点 | 云端主键 / 粒度 | 多端合并策略 |
| --- | --- | --- | --- |
| **每日使用统计** | `usage.json -> days` | `(user_id, device_id, date)` | 同设备同日取 `MAX`（防重复上报）；跨设备汇总与成就判定时按 `date` 对各设备求和（`SUM`），避免同日双端覆盖 |
| **成就解锁记录** | `usage.json -> unlocked` | `(user_id, achievement_id)` | 双向取并集，相同 ID 保留最早的 `unlocked_on` |
| **已领取收藏** | `usage.json -> collection` | `(user_id, reward_id)` | 双向取并集，相同 ID 保留最早的 `claimed_at`（沿用现有 `restore_backup` 规则） |
| **外观与常用方案** | `settings.json -> desk_profiles` 等 | `(user_id)` + `updated_at` | 仅同步云端白名单字段（`activePreset`、`slots`、`tints`、`deskProfiles`、`language`、`theme`、`soundProfile`），按版本号/时间戳合并 |
| **本机独占配置** | `settings.json` | 不上传 | `x`、`y`、`displayId`、`scale`、`skinDirectory`、`globalInputEnabled` 等保持本机独立，避免多屏错位 |

- **同步时机**：应用启动、退出前、手动点击「立即同步」，以及每 20 分钟检查 `dirty` 标志位触发静默增量同步。

### 3.3 可选邮箱绑定与 6 位验证码找回

- 在通行证卡片下方提供非强制的「绑定邮箱防丢失」入口，覆盖 QQ 邮箱、163、iCloud、Gmail 等国内常见邮箱。
- 使用 **Resend 免费额度**（每月 3,000 封、每日 100 封）搭配自定义域名配置 SPF / DKIM 发信。
- 桌面端内置 6 位数字验证码输入框，避免邮件外链拦截与系统浏览器回跳问题；接口限制单邮箱 60 秒频控、验证码 10 分钟有效、最多错误 5 次。

### 3.4 匿名数据收集

- 在 `site/functions/api/telemetry.js` 提供轻量匿名上报，遵循独立开关（默认透明说明、可随时关闭）。
- 仅记录聚合维度：`app_version`、`os`、`arch`、`locale`、是否开启关键功能（全局输入/听歌/专注/云同步）、内置预设热度与更新结果状态。
- 数据按日聚合落盘至 D1 `telemetry_daily` 表，不记录个人身份与敏感设备指纹。

### 3.5 成就与收集系统升级

1. **云端活动目录热更新**：在现有 11 项编译期内置成就之外，支持从 Cloudflare 拉取带签名的 `events.json` 活动清单与 R2 限定部件，实现生日/专辑回归/季节限定活动免发版上新。
2. **补齐成就支线**：对照 [achievements.md](achievements.md) 补齐工坊创作支线（首次保存方案、首次导出 `.taengpack`、自定义配色）与互动支线（四区抚摸、连戳鼓气、专注连胜）及套装全收集里程碑。
3. **分层防刷校验**：本地离线照常即时弹礼花解锁；同步时服务端对日增量做合理上限校验（如单日时长 ≤ 86,400 秒）。纪念日或限时稀缺徽章支持通过**活动兑换码**由服务端直接签发至 `collection`。
4. **官网公开成就墙**：在 `site/` 新增只读名片页 `/u/<shareCode>`，用户主动开启公开开关后可展示陪伴天数、已解锁徽章与 3D 穿搭快照。

## 4. 分阶段里程碑（M1–M5）

### M1：Cloudflare D1 底座与匿名统计（内部基建）
- **目标**：完成 D1 建表、自定义海外域名国内直连验证与匿名埋点接口。
- **文件边界**：`site/wrangler.toml`、`site/migrations/`、`site/functions/api/telemetry.js`。
- **验收标准**：`wrangler pages dev` 本地读写通过；生产自定义域名在国内网络直连稳定；匿名上报仅含脱敏汇总字段。

### M2：「泰蛋通行证」卡片与同步口令（v0.7.1）
- **目标**：实现匿名通行证签发、通行证 PNG 卡片渲染导出、口令跨端登录与钥匙串存储。
- **文件边界**：`site/functions/api/passport/`、`src-tauri/src/sync/`、`src-tauri/Cargo.toml`、`src/app/myTaenggeu.ts`、`settings.html`、`src/i18n/desktop.ts`。
- **验收标准**：macOS 与 Windows 便携版均可一键生成通行证、保存卡片图并凭口令绑定同一账号；断网时不阻塞主流程；四语文案完整。

### M3：Rust 端离线优先增量同步（v0.7.1）
- **目标**：实现按设备分桶的日汇总求和、成就/收藏并集最早时间合并、外观与方案跨端同步。
- **文件边界**：`src-tauri/src/usage.rs`、`src-tauri/src/profiles.rs`、`src-tauri/src/config.rs`、`src-tauri/src/sync/`、`site/functions/api/sync/`。
- **验收标准**：两台设备同日分别打字与专注后同步，数据正确累加不覆盖；清空统计仍保留已领取收藏；本机窗口坐标与权限设置不被覆盖；现有本地 ZIP 备份与恢复保持兼容。

### M4：可选邮箱绑定与 6 位验证码找回（v0.7.2）
- **目标**：为通行证增加可选邮箱绑定与换机验证码登录能力。
- **文件边界**：`site/functions/api/auth/`、`src-tauri/src/sync/`、`src/app/myTaenggeu.ts`、`settings.html`。
- **验收标准**：QQ 邮箱、163 邮箱与 Gmail 均可正常收信；频控与错误次数限制生效；老通行证用户无需强制绑邮箱即可继续同步。

### M5：云端活动成就、支线补齐与官网成就墙（v0.8.0）
- **目标**：支持云端 `events.json` 动态活动与兑换码领奖，补齐工坊/互动成就支线，上线官网公开名片页。
- **文件边界**：`src-tauri/src/achievements.rs`、`src/workshop/rewards.json`、`src/app/badges.ts`、`site/functions/api/events/`、`site/`、`docs/achievements.md`。
- **验收标准**：无需发新安装包即可下发测试活动成就并完成领取；兑换码幂等签发；官网名片页默认关闭，主动开启后可正确渲染 3D 穿搭与徽章墙。

## 5. 前置准备清单

- [ ] 确认现有 Cloudflare 账号已启用 D1 与 Pages Functions 绑定。
- [ ] 准备一个用于 API 加速与发信的海外自定义域名，托管至 Cloudflare DNS（无需国内 ICP 备案）。
- [ ] M4 阶段注册 Resend 免费账号并配置域名 SPF / DKIM 记录。
