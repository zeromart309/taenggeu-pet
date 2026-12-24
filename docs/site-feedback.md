# 官网意见反馈

正式入口为 `/feedback`。在首页和隐私政策的页脚都能找到。无需通行证，首版只收文字和可选邮箱，不支持附件。没有公开读取接口或管理页面。

## 本地验证

- `npm run dev:site` 提供 `http://127.0.0.1:1421/feedback.html`。开发模式明确标注模拟提交，不加载 Turnstile、不保存、不发信。
- `node --test scripts/feedback.test.mjs` 使用内存 SQLite、模拟 Turnstile 和模拟邮件服务，验证迁移、入库、重试、限流和通知异常。
- `npm run build:site` 输出正式前端，必须由 Pages Functions 提供同源 `/api/feedback`。单独静态托管不具备收件能力。

## 发布配置

按预览、生产两个环境分别配置。沿用 site/wrangler.toml 中各自的 DB 绑定，不混用数据库或密钥。

1. 核对 D1 迁移记录。在现有 0001 至 0003 的基础上应用 `site/migrations/0004_feedback.sql`。保留现有 SYNC_LOOKUP_SECRET，用于生成每 15 分钟更新的限流标识，不要为此更换已有密钥。
2. 在 Cloudflare Turnstile 中为目标环境配置允许的主机名。正式站包括 taenggeu.zeromart.cc.cd 和旧域 taenggeu-pet.pages.dev。设置 Pages 的 TURNSTILE_SITE_KEY 和 TURNSTILE_SECRET_KEY，前者通过 GET 公开，后者仅供服务端使用。POST 验证当前主机名和 feedback 动作。缺少配置时拒绝收件。
3. 设置 FEEDBACK_NOTIFY_TO 为站长收件邮箱。沿用通行证发信配置，MAIL_PROVIDER 为 resend 时配置 RESEND_API_KEY 与已验证域名的 RESEND_FROM，为 brevo 时配置 BREVO_API_KEY 并核对固定发件人。配置由 Pages 管理，避免把密钥提交进仓库。
4. 在预览环境验证四语表单、真实挑战和测试反馈入库。验证邮件前确认测试收件人。邮件只含分类和编号，用户填写的邮箱不能作为通知收件地址。生产发布前确认数据保留和人工清理安排。

## 收件与处理

从对应环境的 D1 控制台查看待处理编号，按编号查看内容并标记处理结果。下列问号代表绑定参数。数据可能包含私人信息，勿贴到公开渠道。

```sql
SELECT id, category, datetime(created_at / 1000, 'unixepoch') AS utc, notification
FROM feedback WHERE status = 'open' ORDER BY created_at DESC LIMIT 50;
SELECT message, email, locale FROM feedback WHERE id = ?;
UPDATE feedback SET status = 'resolved' WHERE id = ?;
```

通知状态 pending 表示任务尚未完成，sent 表示服务商已受理，failed 表示发信失败，unconfigured 表示没有有效的收件地址。通知失败不会撤销反馈，也不会自动重发。定期查看待处理队列。反馈独立于账号数据，当前没有自动过期任务。
