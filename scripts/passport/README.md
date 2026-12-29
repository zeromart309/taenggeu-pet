# 通行证开发版 · 124

## 默认模拟模式（15124）

在仓库根目录运行 `node scripts/passport/run.mjs`。需要 Node 24、前端依赖和离线 Rust 构建缓存。启动独立 PassportDEV 后自动打开设置，也可打开[网页验收入口](http://127.0.0.1:15124/settings.html#passport)。仅网页加 `--web`。退出桌宠会停止对应服务。

1. 使用默认名或填写泰蛋名称。可以先跳过邮箱，也可以填写虚构地址如 `egg@example.test`。无需验证码。请自行保存刚签发的私密口令。
2. 展开底部「模拟收件箱」可预览最近十二封邮件、查看验证码或点击 PNG。邮件里的展示卡不能登录。「保存展示卡」可分享。「保存口令卡」只在本机生成包含私密口令的 PNG，切勿分享。已有账号在「安全」内重新输入当前口令并验证后也可保存。重签后请替换旧口令卡。
3. 点「我已保存，继续」。创建、口令登录、找回和更正重签后默认开启自动同步并立即同步，主动关闭会按账号保留；回到「我的」打开「账号与同步 → 安全」，输入当前私密口令，在「更正邮箱并重签」填写另一个虚构地址，获取并提交新地址验证码，保存新口令。若需要展示卡，在继续前点「补发展示卡」，仅重签不会自动补发。
4. 退出后打开「找回口令」，输入更正后的邮箱，使用模拟收件箱里的六位码重签。原邮箱和旧口令不再能找回该账号。收件箱展开时可点「刷新邮件」。

默认入口复用正式设置模块、同步客户端和 Pages 路由，以本机 SQLite、静态资源和模拟 Brevo 响应代替线上服务。通行证会话只在当前页面内存中，重新加载后需登录，不写系统钥匙串。账号和本地随机签名材料在 `~/.local/share/dev.taenggeu.passport124/pages.sqlite`，模拟收件箱在进程内，重启清空。仅供受信本机，所有模拟用户共享收件箱和限流。独立临时测试可运行 `node scripts/passport/run.mjs --web --qa`，端口 15126，数据库仅在内存中。旧实验数据不会迁移或清除。

展示卡使用 [Brevo 事务邮件附件](https://developers.brevo.com/reference/send-transac-email) 的 `attachment[{name,content}]` 和独立 HTML/纯文本。头像以创建时的官方头像为准（默认经典泰蛋），中文字体来自 [Noto Sans CJK SC Medium](https://github.com/notofonts/noto-cjk/blob/main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Medium.otf)，授权见 `site/public/passport-art/OFL.txt`。从仓库根目录执行 `python3 scripts/passport/font.py /path/to/NotoSansCJKsc-Medium.otf`（Pillow）和 `node scripts/passport/portraits.mjs`（ImageMagick）重新生成字形和头像。超出字库分片的字符如部分表情用问号代替，邮箱或口令格式的昵称会替换为 Taenggeu。正式接口在素材读取失败时仅发文字，并返回 cardSent=false。

在全新的 `--web --qa` 服务上打开 `/settings.html#passport`，运行 `qa-sync.js` 检查模拟发信、口令登录、保存卡片和同步。刷新页面后运行 `qa-keepsake.js` 检查无邮箱领证、公开卡、后补邮箱重签和编号稳定性。

## 真实邮件模式（15125）

显式 `--real` 使用同一正式 UI 和 Pages 路由，创建即向填写的邮箱发信，无注册验证码和模拟收件箱。独立 PNG 渲染失败时不发送纯文字替代邮件。

在仓库根目录用本机交互终端选择一个服务。配置命令只写本机文件，不发信。真实模式必须明确指定唯一渠道，切换渠道需重启。发送失败不会改用另一家。

### Brevo

```sh
node scripts/passport/configure.mjs --brevo
node scripts/passport/run.mjs --real --brevo
```

在隐藏提示中填写 Brevo API 密钥，勿填 SMTP 密码。发件人固定为「泰蛋通行证 <passport@mail.zeromart.cc.cd>」。配置保存在 `~/.config/taenggeu-pet/passport-brevo.json`，权限 0600。展示卡以独立 PNG 附件发送。参见 [Brevo 事务邮件接口](https://developers.brevo.com/reference/send-transac-email)。

### Resend

先登录 Resend，在 [API Keys](https://resend.com/api-keys) 创建具有发送权限的密钥。执行下方第一条命令，依次输入发件地址和密钥。

- 没有自有域名时，发件地址只填 `onboarding@resend.dev`。仅本机 PassportDEV 支持此测试地址。[Resend 只允许发给自己的注册邮箱](https://resend.com/docs/guides/neon-integration)，注册、恢复和通知都会发送真实邮件，无法用它换绑至其他邮箱。收件限制由 Resend 执行，本机不会查询你的 Resend 账号。
- 要发给其他人，请在 [Resend Domains](https://resend.com/domains) 验证自有域名，使用该域下的发件地址和限定该域发送权限的密钥。

不要在聊天、命令参数或前端环境变量中填写密钥。

```sh
node scripts/passport/configure.mjs --resend
node scripts/passport/run.mjs --real --resend
```

两个配置项均隐藏输入，保存在仓库外的 `~/.config/taenggeu-pet/passport-mail.json`，权限 0600。原配置文件继续有效。

### 共同注意事项

启动时只读校验所选渠道的文件权限和格式。配置变化需重启。测试发件人仅限自己的 Resend 注册邮箱，限制由服务端执行，启动不会验证密钥或投递。

真实模式独立标识为 `dev.taenggeu.passport124.mail`，只监听 `127.0.0.1:15125`。在[注册页](http://127.0.0.1:15125/settings.html#passport)输入昵称、邮箱，点击创建后保存私密口令，查收邮件附件 `taenggeu-passport-card.png`。注册成功但邮件失败仍会保留账号。数据仅写入该独立目录的 `pages.sqlite`，不迁移或覆盖旧 `real.json`。会话只在页面内存中，勿在此使用正式账号的口令。

无外发回归使用 `node --test scripts/passport/*.test.mjs`，真实模式测试替换了 HTTP 传输。下方为独立模拟模式说明。

## 旧实验版模拟模式（仅 --legacy）

在仓库根目录使用 Node 24、已安装的前端依赖及有离线依赖缓存的 Rust 工具链。

```sh
node scripts/passport/run.mjs --legacy
```

在 macOS 上启动独立调试版。右击新桌宠打开设置，进入「我的」。引导最后一步也可领证，可随时跳过。退出这个桌宠会关闭对应服务。已有的热更新进程无需重启。单独调试网页可在服务关闭后运行 `node scripts/passport/run.mjs --legacy --web`。浏览器可访问 [设置](http://127.0.0.1:15124/settings.html)，同源 [桌宠](http://127.0.0.1:15124/) 可查看佩戴和动作。原生菜单、使用统计、系统能力和详细数据同步需要调试版。

### 旧版试玩步骤

1. 选「领取通行证」，用虚构地址如 `egg@example.test` 发送验证码。在表单里的「模拟收件箱」读取六位码，十分钟内填入并设置昵称、头像。点「显示口令」单独保存。首次领证自动入藏纪念胸针，可在「我的」佩戴、取下。成就册也有首次领证卡片。
2. 「我的」展开 DEV 可看纪念邮件，或在另一浏览器配置文件用同一口令登录。用纪念邮件入口验证邮箱重签。其他设备下次核验时退回游客。普通换绑需要新旧邮箱验证码。原邮箱不可用时要登录、口令和新验证码，可取消等待，或将模拟时间推进 48 小时再核验。
3. 「使用统计」可关闭本机记录。在「我的」展开 DEV，离线后连续点六次 +24h，联网可一次看到 3、7 天新解锁提示。再推进 23 个实际活跃日可体验 30 天庆祝。+48h 跳过中间日期，模拟睡眠。每个动作旁的 ▷ 可重看。时间偏移属于这台模拟服务，所有测试账号共享，系统日期不变。
4. 退出再注册另一个账号，分别检查佩戴、统计、清空和返回游客。登录后可分别选择同步偏好和详细统计。偏好限于外观、键盘布局、音量音色与按键提示白名单。统计按设备保存本地日桶，拉取其他设备合计。关闭同步不删除早已提交的模拟副本。用户本机的授权和位置尺寸跨身份保留。

### 旧版隔离和边界

- 仅监听 `127.0.0.1:15124`，端口冲突直接退出。账户文件在 `~/.local/share/dev.taenggeu.passport124/playground.json`，原生分区在独立应用目录 `dev.taenggeu.passport124`。调试端口通过 Vite 插件挂接已有界面，普通构建不载入。Rust 功能 `passport-lab` 只接受指定调试标识，禁止 release 构建。后台正式同步、每日遥测及后台更新检查均不在此体验中运行。
- 仅供单机受信环境测试。模拟收件箱会展示本次服务所有测试用户的信件。没有真实邮件、身份提供方、线上部署或真实时钟防篡改。离线按钮模拟账号服务断线，保留本地前端、日期控制与退出。跨日只采样启动、恢复可见、重新聚焦、联网及运行中的周期核验，不推算睡眠天数。
- 客户端在本地缓存公开资料、会话对应设备和离线日期。登录凭据用 HttpOnly cookie，服务只留口令及会话的摘要。模拟服务的解锁记录决定奖励，不重放已发放的通知。多设备验证使用独立会话，未覆盖真实网络响应丢失、跨机器同步或系统自启注册。
- `node --test scripts/passport/service.test.mjs` 覆盖账号、重签、换绑、双设备、日期、合并奖励、同步选择，并检查挂接点。改动被挂接的主应用代码后应重跑测试和原生试玩。
