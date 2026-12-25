# Cloudflare Pages 与 D1 云同步运维手册

本分支只做本地验证。下列远端步骤供获授权人员使用。M2/M3 只依赖 Pages Functions、D1 和系统钥匙串。R2 未开通时仍可同步。旧版邮箱原型、活动和公开页位于 `site/prototypes`，禁止把该目录复制到 Functions 或静态输出。

## 环境隔离模板

以 `site/wrangler.toml` 和 `scripts/publish-release.py` 的绑定校验为准。每次变更记录以下字段，禁止填写密钥值。

| 核对项 | Preview | Production |
| --- | --- | --- |
| Pages 项目与分支 | taenggeu-pet，非 main 预览分支 | taenggeu-pet，main |
| DB 绑定 | taenggeu-sync-preview | taenggeu-sync-prod |
| 数据 | 临时测试账号、合成数据 | 真实账号，禁止复制到预览 |
| Secret 类型 | SYNC_JWT_SECRET、SYNC_LOOKUP_SECRET 各自为 secret_text | 同名 secret_text，独立随机值 |
| 普通变量 | SYNC_ALLOWED_ORIGINS、ALLOW_DEV_EMAIL_ECHO=false | 同名变量，禁止验证码回显 |
| 变更记录 | 归档 SHA、配置哈希、部署 ID、DB ID、恢复点、迁移清单、验收人 | 独立记录全部字段 |

两个环境的 JWT 与查找密钥各至少 32 随机字节。只在 Pages 对应环境设置。不要把密钥放入 TOML、构建输出、工单或终端日志。换 JWT 会令旧 access 失效，须验证 refresh。查找密钥决定口令索引，不可直接替换。上线前完成双读、新写、新索引回填和未迁移账号重签演练。密钥泄漏时停写、吊销会话、通知受影响用户并重签。

官网正式域名为 `https://taenggeu.zeromart.cc.cd`。旧域名 `https://taenggeu-pet.pages.dev` 作为旧客户端更新与同步兼容入口保留，新旧域名同时指向同一生产部署。`[env.preview.vars]` 与 `[env.production.vars]` 的 `SYNC_ALLOWED_ORIGINS` 均设为 `https://taenggeu.zeromart.cc.cd,https://taenggeu-pet.pages.dev`；Functions 代码内默认 CORS 白名单同时包含两者以及 Tauri 本地源。

## 发布归档与防覆盖

1. 只接受包含 c6da003 同等配置及发布校验的 CI 源码归档。发布脚本从解包归档读取配置，当前工作树无法修复旧归档。旧 v0.7.1 归档不得直接重发。禁止额外 wrangler.json、wrangler.jsonc 或 .wrangler/deploy/config.json 覆盖。
2. 在归档根目录执行 `python3 -B scripts/test_publish_release.py` 和 `shasum -a 256 site/wrangler.toml`。对比获批提交对应文件的 SHA-256。发布流程必须先通过 verify_pages_config 与 dry-run。禁止绕过校验。发布脚本不会执行数据库迁移。
3. 每次部署后复核部署 ID、分支、来源提交和配置哈希。核对 Pages 实际生效的 DB UUID、环境变量与部署前记录，比较同一导出格式、排序后的无密钥配置哈希。分别检查 Preview 和 Production 的两个密钥仍为 secret_text，禁止输出值。任一不符则停止放量并回滚。配置文件字节哈希与远端配置投影哈希应分别留档。

## 备份和迁移

本次新增 `0003_portrait.sql`，为 users 增加非空 portrait 字段，已有账号默认使用 `classic-fresh-taenggeu`。新库按 0001_cloud_sync.sql、0002_session_limits.sql、0003_portrait.sql 顺序迁移，现有库只应用待执行项。先核实字段和迁移记录，再上线读取头像的资料与导出接口。0002 将原型会话刷新时间置零，清空旧邮箱绑定与验证码。旧短口令需要重签，存量真实账号须先评估转换与恢复，禁止直接套用空库流程。

在隔离临时目录复制 migrations 并准备仅含本地占位 DB 的 Wrangler 配置，使用相同的 migrations_dir。以下命令只操作本地。

```sh
wrangler d1 migrations apply DB --local
wrangler d1 migrations list DB --local
wrangler d1 execute DB --local --command 'PRAGMA foreign_key_check; PRAGMA table_info(users); SELECT name FROM d1_migrations'
```

远端操作前进入归档的 site 目录，先核对账号、项目和 DB UUID。默认绑定指向预览，远端始终显式指定环境。记录 D1 Time Travel 恢复点与 UTC 时间，导出到受控的加密存储，记录校验和，限制访问并配置到期销毁。目标保留上限 30 天，核对实际计划的恢复窗口。先在隔离库演练恢复并核对外键、用户数与日桶，再迁移。以下只示例预览。

```sh
wrangler d1 migrations list DB --env preview --remote
wrangler d1 time-travel info taenggeu-sync-preview --env preview
wrangler d1 export DB --env preview --remote --output "$SECURE_BACKUP_PATH"
wrangler d1 migrations apply DB --env preview --remote
wrangler d1 migrations list DB --env preview --remote
wrangler d1 execute DB --env preview --remote --command 'PRAGMA foreign_key_check; PRAGMA table_info(users); SELECT name FROM d1_migrations'
```

生产另行审批，重新备份并明确使用 production 和 taenggeu-sync-prod。不得复用预览恢复点或测试数据。

## 通行证注册与找回发信

- 桌面注册填写昵称和邮箱。服务端 `POST /api/passport/create` 仍允许旧版省略邮箱，注册不要求验证码，也不标记邮箱已验证。`/api/passport/send-code` 的注册验证码不会开启找回保护。禁止重跑清空邮箱的 0002。
- 找回使用 `POST /api/passport/recover` 和 `/api/passport/recover/verify`。六位码 10 分钟有效，60 秒冷却，五次错误失效。仅向有验证时间且来源为 confirm 或 correct 的地址发码。未知地址、未验证地址和来源不明的历史地址统一接受且不发信。旧找回码失效，重新申请。
- 升级前先核对备份、迁移记录和隔离环境，封停旧找回两个入口并排空旧请求。按顺序仅应用未执行迁移至 0005_email_verification_source.sql，再上线新版 Pages，验证拒绝旧码及补验、找回、更正和同步后开放找回，最后发布桌面端。回滚保留新增列，禁止重新开放旧找回接口。生产需另行授权并确认 Brevo 会话和收件地址。
- 旧找回也曾写入 email_verified_at，0005 只加可空来源列，不回填。用户凭原口令登录，在「账号与同步 → 安全」验证当前邮箱，不影响口令、会话和同步。无邮箱或地址填错走更正并重签。未可信验证且丢失口令的用户无法自助恢复，既有会话本身不足以补验。
- 注册邮件和更正后补发的 PNG 仅含展示卡。新版接口的 `cardSent=true` 表示渠道接受了带附件的请求，不能证明到达收件箱。图片降级为文字或发信失败均返回 false。口令卡仅在用户主动保存时由客户端生成，重签后旧卡失效。
- 在授权的 Pages 服务端环境通过 Secrets 明确设置 `MAIL_PROVIDER`，仅支持以下两种值。缺失、未知或选中渠道未配置时拒绝发送。一次请求只使用一个渠道，失败不自动重试或切换。
  - `brevo` 需要 `BREVO_API_KEY`。使用 [Brevo 事务邮件 API](https://developers.brevo.com/reference/send-transac-email)，固定发件人为「泰蛋通行证 <passport@mail.zeromart.cc.cd>」，收取 `messageId` 仅表示服务已接受请求。
  - `resend` 需要 `RESEND_FROM`（已验证域下的纯邮箱地址）和 `RESEND_API_KEY`（限定域的发送权限）。参见 [Resend Domains](https://resend.com/docs/dashboard/domains/introduction)。
- 生产和预览独立配置，未授权环境留空，禁止测试发件地址、验证码回显、Vite 注入及复用 PassportDEV 配置。核实注册接口日志脱敏和所选渠道的数据处理。只向本人控制的地址试投。无外发回归运行 `node scripts/test-cloud-sync-api.mjs` 和 `node --test scripts/passport/*.test.mjs`。本机配置见 [PassportDEV](../scripts/passport/README.md)。
- 旧口令登录与刷新仍可用。v0.8.0 上传已废弃设置会收到 400，需升级客户端。新版在读取旧配置、账号归档和云端快照时移除废弃值与对应时钟。保留原 API 地址和查找密钥。

## 本地交互回归

在项目根目录使用 Node 24 运行 `node scripts/local-passport.mjs`，另开终端执行 `VITE_PASSPORT_LOCAL=1 npm run dev -- --port 18842 --strictPort`，使用独立浏览器配置访问 `http://127.0.0.1:18842/settings.html#passport`。验证请求目标是本机 18841 后再建测试卡。使用 example.invalid 模拟地址，点击发送后在本机另开 http://127.0.0.1:18841/mock-inbox 查看最新模拟码。该进程拦截全部出站 fetch，不调用邮件服务。该工具默认使用内存 SQLite 和随机临时密钥，重启即丢失测试会话。仅用于本机浏览器回归，勿使用真实数据。正式构建不启用这个开发开关。

## 预览联调与放量

1. 本地先运行 `node scripts/test-cloud-sync-api.mjs`、`cargo test --locked --manifest-path src-tauri/Cargo.toml` 和 `npm run build:site`。检查 dist-site 没有 u.html，部署路由没有 auth/email、events 或 u。确认认证接口 `GET/PATCH /api/passport/profile` 仅用于昵称与头像，未授权读取被拒绝，导出含头像，不提供公开分享。使用 Wrangler Pages 本地服务和独立随机 .dev.vars 联调，禁止指向真实服务。
2. 预览迁移通过后部署兼容版本。两台隔离配置的桌面端在未登录时保存同一预览 HTTPS 地址。核实 TLS、CORS、无重定向、无请求正文和令牌日志。验证统计、同步、遥测默认均关闭，拒绝授权无请求。分别勾选授权，在 A 创卡、B 登录，手动同步后检查两端总量和云端导出。检查 macOS Keychain 与 Windows Credential Manager，拒写不得回落到文件。
3. 合成 41 日数据验证每批上限、重试和当天优先。A 离线清空并新增计数，重启回拉后重复同步，验证 A 的基数只加一次、B 的历史不被 A 重发。验证 429、5xx、UTC 零点、回拨、配额降级及手动独立。检查退出、重签旧卡和所有旧令牌失效、逐台吊销、删除取消与输入 DELETE 后级联清除。用合成账号核对生产无对应记录。
4. 完成真实双平台、网络可达性、隐私与跨境处理验收后再决定生产变更。发布顺序为兼容迁移、Functions、客户端。保留旧版兼容部署 ID。

## 告警、降级和回滚

- 按环境监控 Workers 请求与异常、D1 行读写和存储、429、5xx、延迟与登录失败率。使用 Cloudflare Analytics 与 Notifications 的可用告警，缺少阈值时由独立 Cron Trigger 读取汇总指标并通知值班人。禁止记录原始 IP、昵称、口令、Authorization 和业务正文。上线前演练 5 分钟内 5xx 超过 1% 和配额 80% / 100% 的处置。
- 当前预算信号需人工或外部监控提供。按已用额度最高占比给对应环境设置可选 Pages secret 绑定 SYNC_BUDGET_PERCENT，重新部署生效并复核配置。80 时暂停遥测入库与历史补传，100 时停止自动同步请求处理并返回 Retry-After。手动仍受账号限流。UTC 日重置且恢复有余量后回调至 0。若平台已拒绝请求，优先保护本地队列。上线前安排过期 request_limits、验证码和超 90 日遥测聚合的清理与审计。
- 事故先通过 Cloudflare 规则阻断写入口，保留证据和新的恢复点。回滚到兼容当前 schema 与隔离配置的 Pages 部署，复核绑定、配置哈希及密钥类型。不要逆向运行删除性 SQL。数据损坏时先在独立受限环境恢复演练，按审核窗口恢复目标库，重放删除和吊销清单，核对增量、外键、日桶与活动会话。清单须在发布前建立，缺失时禁止直接开放恢复库。先预览验收，再分批恢复服务。
