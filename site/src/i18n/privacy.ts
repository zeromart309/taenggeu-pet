import type { Language } from "../../../src/i18n";

export const sectionIds = ["guest", "input", "sync", "email", "website", "feedback", "deletion", "updates"] as const;
type Policy = {
  title: string;
  date: string;
  intro: string;
  contents: string;
  progress: string;
  sections: Record<typeof sectionIds[number], [heading: string, first: string, ...rest: string[]]>;
};

export const policies = {
  "zh-CN": {
    title: "隐私政策",
    date: "2026 年 12 月 24 日生效",
    intro: "泰蛋默认在本机处理数据，按需请求权限。本政策说明桌面版和官网如何使用信息，以及你如何关闭功能、导出或删除数据。",
    contents: "目录",
    progress: "阅读进度",
    sections: {
      guest: [
        "不登录也能使用",
        "基础陪伴功能无需账号。设置、皮肤、工坊内容和引导进度保存在你的设备上。新安装时，使用统计、自动同步和每日报告默认关闭。应用启动后会联网检查更新。",
      ],
      input: [
        "键鼠与听歌联动",
        "为响应你的操作，桌面版在本机处理按键、鼠标位置、点击和滚动事件。在 macOS 上，你可以按需授予「输入监控」和「辅助功能」权限，随时在应用中关闭联动或在系统设置中撤销权限。",
        "密码保护通过系统安全输入状态或焦点控件属性识别密码框。识别后会隐藏具体键位并跳过计数，但仍可能显示打字动画。部分自定义输入框可能无法识别。输入敏感内容前，请暂停互动或退出应用。仅隐藏窗口不会停止计数。",
        "全屏检测在本机完成。音乐信息与音频节拍默认关闭。开启后，播放状态、曲名、歌手和音频分析结果仅用于本机联动。听歌统计只同步指定专辑的累计播放时长，原始音频不会上传。",
      ],
      sync: [
        "使用统计、通行证与云同步",
        "开启「记录使用统计」后，应用按天汇总陪伴时长、按键与点击次数、专注与互动次数、指定专辑播放时长等，用于展示进度和解锁成就。统计不会保存输入的文字、逐键顺序或鼠标轨迹。",
        "关闭统计会停止新增计数。「清空历史」会清除本机历史和成就进度。如果已开启云同步，重新同步时可能恢复已有的云端记录。",
        "使用通行证与云同步时，服务会处理昵称、头像选项、账号与设备标识、设备名称、平台、登录凭据校验信息以及创建和同步时间。服务器只保存口令校验信息，系统凭据存储保护登录会话。含私密口令的通行证卡片可用于登录，请勿分享。",
        "同步内容仅包括每日汇总、成就与收藏、外观方案和部分偏好，不包括逐键输入、鼠标轨迹或原始音频。服务默认托管于 Cloudflare Pages 与 D1。若自行修改服务地址，相关数据将发往你指定的服务。",
      ],
      email: [
        "邮箱与验证码",
        "桌面版注册时会收集邮箱地址，用于限制重复注册、发送纪念卡和找回通行证。注册时无需验证码，请仔细核对地址。只有验证过的邮箱可用于找回。注册后验证邮箱、找回通行证或更正邮箱时，我们会发送有效期为 10 分钟的一次性验证码，核实邮箱归属。服务器保存邮箱与验证码的带密钥哈希值、验证时间与方式、尝试次数和使用状态，不保存明文验证码。",
        "注册成功后，我们可能发送一封数字纪念卡邮件，包含昵称、领取日期和账号编号末八位。附件可能包含所选头像。纪念卡不含登录口令，不能用于登录。",
        "每封邮件仅通过一个已配置的服务商（Brevo 或 Resend）发送。服务商仅接收投递所需的收件邮箱和邮件内容。我们不会将邮箱用于营销推送。已送达的邮件由你的邮箱服务商保存，删除通行证不会清除这些邮件。",
      ],
      website: [
        "官网、更新与每日报告",
        "官网会在浏览器中保存你的语言偏好，清除网站数据即可移除。访问官网、检查更新、下载安装包或请求云服务时，Cloudflare 以及你选择的下载服务会接收 IP 地址、请求时间、路径和客户端类型等网络数据，用于响应请求和防止滥用。",
        "每日报告默认关闭。开启后，仅发送日期、应用版本、系统、客户端类型、语言以及通行证登录、音乐联动和全局输入状态，供服务端汇总。报告正文不含账号、设备编号或键鼠次数。光标诊断日志仅写入本机，由你决定是否导出，分享前请检查内容。",
      ],
      feedback: [
        "意见反馈",
        "你可以不登录、不留邮箱提交文字反馈。我们在 Cloudflare D1 中保存反馈编号、分类、正文、页面语言、提交时间、处理与通知状态，以及你自愿提供的回复邮箱，用于查看问题和回复。反馈不绑定通行证，删除通行证不会删除反馈。",
        "反馈页使用 Cloudflare Turnstile 防止滥用。我们使用按时间段生成的 IP 校验值限制提交频率，反馈表不保存原始 IP。启用邮件通知后，我们只向站长发送反馈编号和分类，不在通知中附上正文或你的邮箱。请妥善保留反馈编号。",
      ],
      deletion: [
        "导出与删除",
        "桌面版支持按范围导出本机备份。ZIP 文件未加密，请妥善保存。你可以在通行证管理中查看或移除设备、导出云端数据，或输入 <code>DELETE</code> 删除云端账号。",
        "删除云端账号会删除在线账号及关联的设备记录、同步记录、成就与收藏。当前设备及其他设备上的本机存档、已导出的文件和收件箱邮件会保留。服务端备份副本按运维保留周期清理。",
      ],
      updates: [
        "政策更新",
        "政策变更时，我们会在本页公布并更新生效日期。",
      ],
    },
  },
  en: {
    title: "Privacy Policy",
    date: "Effective December 24, 2026",
    intro: "TaenggeuPet processes data on your device by default and asks for permissions as needed. This policy explains how the desktop app and website use information and how to turn features off, export data or delete it.",
    contents: "Contents",
    progress: "Reading progress",
    sections: {
      guest: [
        "Using the app without an account",
        "The basic companion features work without signing in. Your device stores settings, skins, workshop content and onboarding progress. Usage statistics, automatic sync and daily reports are off on a fresh install. The app checks online for updates at startup.",
      ],
      input: [
        "Keyboard, mouse and music reactions",
        "The desktop app processes key presses, pointer position, clicks and scrolling locally to respond to your actions. On macOS, you can grant Input Monitoring and Accessibility permissions as needed. You can turn reactions off in the app or revoke permissions in System Settings at any time.",
        "Password protection checks the system’s secure input status or the properties of the focused control. When it detects a password field, the app hides individual keys and skips counting, though the typing animation may still play. Some custom fields may go undetected. Pause interactions or quit before entering sensitive information. Hiding the window alone does not stop counting.",
        "Full-screen detection runs locally. Music information and beat detection are off by default. When enabled, playback status, song titles, artists and audio analysis are used only for local reactions. Listening statistics sync only total play time for selected albums. Raw audio is never uploaded.",
      ],
      sync: [
        "Usage statistics, Passport and cloud sync",
        "If you enable usage statistics, the app totals time together, key presses, clicks, focus sessions, interactions and play time for selected albums each day to show progress and unlock achievements. Statistics do not store typed text, keystroke sequences or pointer paths.",
        "Turning statistics off stops new counts. Clearing history removes local history and achievement progress. If cloud sync is on, the next sync may restore existing cloud records.",
        "Passport and cloud sync process your nickname, avatar choice, account and device IDs, device name, platform, credential verification data, and creation and sync times. The server stores only verification values for your secret code. The system credential store protects your session. Keep any Passport card containing your secret code private because it can be used to sign in.",
        "Sync transfers only daily totals, achievements, collections, appearance presets and selected preferences. It excludes individual keystrokes, pointer paths and raw audio. Cloudflare Pages and D1 host the default service. If you change the service address, the data goes to the service you specify.",
      ],
      email: [
        "Email and verification codes",
        "The desktop app collects your email at registration to prevent duplicate registrations, send a keepsake card and support Passport recovery. Check the address carefully because registration requires no verification code. Only verified addresses can be used for recovery. To verify an address after signup, recover a Passport or correct an address, we send a one-time code valid for 10 minutes to verify ownership. The server stores keyed hashes of the address and code, verification times and methods, attempt counts and usage status. It does not store the code in plain text.",
        "After registration, we may email a digital keepsake with your nickname, issue date and the last eight characters of your account ID. The attachment may include your chosen avatar. The keepsake contains no secret code and cannot be used to sign in.",
        "Each message goes through one configured provider, Brevo or Resend. The provider receives only the recipient address and message content needed for delivery. We do not use your email for marketing. Your email provider stores delivered messages. Deleting your Passport leaves those messages in your inbox.",
      ],
      website: [
        "Website, updates and daily reports",
        "The website saves your language preference in your browser. Clear site data to remove it. When you visit the site, check for updates, download installers or use cloud services, Cloudflare and any download provider you choose receive network data such as your IP address, request time, path and client type to serve requests and prevent abuse.",
        "Daily reports are off by default. If enabled, they send only the date, app version, operating system, client type, language and the status of Passport sign-in, music reactions and global input for aggregation. The report body excludes account and device IDs and keyboard and mouse counts. Cursor diagnostic logs stay on your device unless you choose to export them. Review them before sharing.",
      ],
      feedback: [
        "Feedback",
        "You can send text feedback without signing in or providing an email address. We store the feedback ID, category, message, page language, submission time, review and notification status, and any reply email you provide in Cloudflare D1 to review and respond to feedback. Feedback is separate from your Passport and remains when you delete your Passport.",
        "The feedback page uses Cloudflare Turnstile to prevent abuse. We limit submissions using a time-windowed hash of your IP address. The feedback table does not store raw IP addresses. When enabled, email notifications to the site owner contain only the feedback ID and category, without your message or email address. Keep your feedback ID for reference.",
      ],
      deletion: [
        "Exporting and deleting data",
        "Choose what to include in a local backup in the desktop app. Keep the unencrypted ZIP file safe. In Passport management, you can view or remove devices, export cloud data or enter <code>DELETE</code> to delete your cloud account.",
        "Deletion removes your online account and associated device records, sync records, achievements and collections. Local saves on this and other devices, exported files and inbox messages remain. Server backups are cleared according to the operational retention schedule.",
      ],
      updates: [
        "Policy updates",
        "We will publish changes here and update the effective date.",
      ],
    },
  },
  ja: {
    title: "プライバシーポリシー",
    date: "2026年12月24日施行",
    intro: "TaenggeuPet は原則として端末内でデータを処理し、必要に応じて権限を求めます。ここではデスクトップアプリと公式サイトでの情報の利用方法、機能の停止、データの書き出しと削除について説明します。",
    contents: "目次",
    progress: "読み進めた割合",
    sections: {
      guest: [
        "ログインせずに使う場合",
        "基本機能にアカウントは不要です。設定、スキン、工房のコンテンツ、初回ガイドの進捗は端末に保存されます。新規インストール時は利用統計、自動同期、日次レポートがオフです。アプリは起動時にインターネット経由で更新を確認します。",
      ],
      input: [
        "キーボード、マウス、音楽との連動",
        "アプリは操作に反応するため、キー入力、マウスの位置、クリック、スクロールを端末内で処理します。macOS では必要に応じて「入力監視」と「アクセシビリティ」を許可できます。アプリで連動をオフにしたり、システム設定で許可を取り消したりできます。",
        "パスワード保護はシステムのセキュア入力状態や入力中の欄の属性を確認します。パスワード欄を検出すると個々のキーを非表示にし、回数に含めませんが、タイピングのアニメーションは続く場合があります。独自の入力欄は検出できないことがあります。機密情報の入力前には反応を一時停止するか、アプリを終了してください。ウィンドウを隠すだけでは集計は止まりません。",
        "全画面表示は端末内で検出します。楽曲情報とビート検出は初期設定でオフです。有効にした場合、再生状態、曲名、アーティスト名、音声の解析結果は端末内の連動にのみ使います。音楽の統計で同期するのは指定アルバムの累計再生時間だけです。音声そのものはアップロードしません。",
      ],
      sync: [
        "利用統計、パスポート、クラウド同期",
        "利用統計の記録をオンにすると、一緒に過ごした時間、キー入力とクリックの回数、集中やふれあいの回数、指定アルバムの再生時間などを日ごとに集計し、進捗の表示や実績の解除に使います。入力した文字、キーの順序、マウスの軌跡は統計に保存しません。",
        "統計をオフにすると新たな集計が止まります。履歴を消去すると端末の履歴と実績の進捗が削除されます。クラウド同期がオンの場合、再同期でクラウドの記録が復元されることがあります。",
        "パスポートとクラウド同期では、ニックネーム、選択したアバター、アカウントと端末の識別子、端末名、プラットフォーム、ログイン情報の照合用データ、作成・同期日時を扱います。サーバーには秘密コードの照合値だけを保存し、セッションは OS の資格情報ストアで保護します。秘密コード入りのパスポートカードはログインに使えるため、共有しないでください。",
        "同期の対象は日別集計、実績、コレクション、外観のプリセット、一部の設定に限ります。個々のキー入力、マウスの軌跡、音声そのものは含みません。標準のサービスは Cloudflare Pages と D1 で運用します。接続先を変更すると、指定したサービスにデータを送信します。",
      ],
      email: [
        "メールアドレスと認証コード",
        "デスクトップアプリの登録時に、重複登録の防止、記念カードの送付、パスポートの復旧のためメールアドレスを取得します。登録時に認証コードは不要です。入力したアドレスをよくご確認ください。復旧には認証済みのアドレスが必要です。登録後の認証、復旧、アドレスの訂正時には、本人のアドレスであることを確認するため、有効期間が10分の使い切りの認証コードを送ります。サーバーにはアドレスとコードの鍵付きハッシュ値、認証日時と方法、試行回数、使用状況を保存し、コードを平文で保存しません。",
        "登録後、ニックネーム、発行日、アカウント ID の末尾8文字を記載したデジタル記念カードをメールで送る場合があります。添付画像には選択したアバターが含まれることがあります。記念カードには秘密コードがなく、ログインには使えません。",
        "メールごとに設定済みの配信事業者1社（Brevo または Resend）を利用します。事業者が受け取るのは配信に必要な宛先とメールの内容だけです。アドレスは広告配信に使いません。届いたメールはご利用のメール事業者が保管し、パスポートを削除しても受信箱に残ります。",
      ],
      website: [
        "公式サイト、更新、日次レポート",
        "公式サイトは言語設定をブラウザに保存します。サイトデータを消去すると設定も削除されます。サイトの閲覧、更新確認、インストーラーのダウンロード、クラウドの利用時に、Cloudflare や選択した配布先は応答と不正利用防止のため、IP アドレス、リクエスト日時、パス、クライアントの種類などを受け取ります。",
        "日次レポートは初期設定でオフです。オンにすると、集計用に日付、アプリのバージョン、OS、クライアントの種類、言語、パスポートのログイン状態、音楽連動とグローバル入力の設定状態だけを送ります。本文にはアカウントや端末の識別子、キー入力やクリックの回数を含めません。カーソルの診断ログは端末内だけに記録し、書き出すかはご自身で選べます。共有前に内容をご確認ください。",
      ],
      feedback: [
        "フィードバック",
        "ログインやメールアドレスの入力なしで、テキストの意見を送信できます。内容の確認と返信のため、受付番号、種類、本文、ページの言語、送信日時、対応と通知の状況、任意の返信先メールアドレスを Cloudflare D1 に保存します。フィードバックはパスポートとは別に管理され、パスポートを削除しても残ります。",
        "不正利用対策に Cloudflare Turnstile を使用し、時間帯ごとに IP アドレスから生成したハッシュ値で送信回数を制限します。フィードバックのテーブルに IP アドレス自体は保存しません。管理者へのメール通知を有効にした場合も、受付番号と種類のみを通知し、本文やメールアドレスは含めません。受付番号は保管してください。",
      ],
      deletion: [
        "データの書き出しと削除",
        "デスクトップアプリでは範囲を選んで端末のバックアップを書き出せます。ZIP ファイルは暗号化されていないため、大切に保管してください。パスポート管理では端末の確認や登録解除、クラウドデータの書き出しができます。<code>DELETE</code> と入力するとクラウドアカウントを削除できます。",
        "削除の対象はオンラインアカウントと関連する端末の登録情報、同期記録、実績、コレクションです。この端末や他の端末の保存データ、書き出したファイル、受信メールは残ります。サーバーのバックアップは運用上の保管期間に従って削除します。",
      ],
      updates: [
        "ポリシーの変更",
        "本ポリシーの変更はこのページでお知らせし、施行日を更新します。",
      ],
    },
  },
  ko: {
    title: "개인정보 처리방침",
    date: "2026년 12월 24일 시행",
    intro: "탱그는 기본적으로 기기에서 데이터를 처리하고 필요한 경우에 권한을 요청합니다. 이 방침은 데스크톱 앱과 공식 웹사이트에서 정보를 이용하는 방식과 기능을 끄거나 데이터를 내보내고 삭제하는 방법을 설명합니다.",
    contents: "목차",
    progress: "읽기 진행률",
    sections: {
      guest: [
        "로그인 없이 이용하기",
        "기본 동반 기능은 계정 없이 이용할 수 있습니다. 설정, 스킨, 공방 콘텐츠와 시작 안내 진행 상황은 기기에 저장됩니다. 새로 설치하면 사용 통계, 자동 동기화와 일일 보고서는 꺼져 있습니다. 앱은 시작할 때 인터넷에 연결해 업데이트를 확인합니다.",
      ],
      input: [
        "키보드, 마우스 및 음악 연동",
        "앱은 사용자 조작에 반응하기 위해 키 입력, 마우스 위치, 클릭과 스크롤을 기기에서 처리합니다. macOS에서는 필요에 따라 입력 모니터링과 손쉬운 사용 권한을 허용할 수 있습니다. 언제든지 앱에서 연동을 끄거나 시스템 설정에서 권한을 철회할 수 있습니다.",
        "비밀번호 보호 기능은 시스템의 보안 입력 상태나 현재 선택한 입력란의 속성을 확인합니다. 비밀번호 입력란을 감지하면 누른 키를 숨기고 횟수 집계에서 제외하지만 타이핑 애니메이션은 계속 표시될 수 있습니다. 일부 맞춤 입력란은 감지하지 못할 수 있으므로 민감한 정보를 입력하기 전에 상호작용을 일시 중지하거나 앱을 종료하세요. 창을 숨기기만 하면 집계가 계속됩니다.",
        "전체 화면 여부는 기기에서 확인합니다. 음악 정보와 비트 감지는 기본적으로 꺼져 있습니다. 켜면 재생 상태, 곡명, 가수와 오디오 분석 결과를 기기 내 연동에만 사용합니다. 음악 통계는 지정된 앨범의 누적 재생 시간만 동기화합니다. 원본 오디오는 업로드하지 않습니다.",
      ],
      sync: [
        "사용 통계, 여권 및 클라우드 동기화",
        "사용 통계 기록을 켜면 함께한 시간, 키 입력과 클릭 횟수, 집중과 상호작용 횟수, 지정된 앨범의 재생 시간 등을 일별로 집계해 진행 상황을 표시하고 업적을 달성하는 데 사용합니다. 입력한 글자, 키 입력 순서와 마우스 이동 경로는 통계에 저장하지 않습니다.",
        "통계를 끄면 새로 집계하지 않습니다. 기록을 지우면 기기의 기록과 업적 진행 상황이 삭제됩니다. 클라우드 동기화가 켜져 있으면 다음 동기화 때 기존 클라우드 기록이 복원될 수 있습니다.",
        "여권과 클라우드 동기화 서비스는 닉네임, 선택한 아바타, 계정과 기기 식별자, 기기 이름, 플랫폼, 로그인 인증 정보의 검증값, 생성 및 동기화 시각을 처리합니다. 서버에는 비밀 코드의 검증값만 저장하며 시스템 자격 증명 저장소가 세션을 보호합니다. 비밀 코드가 있는 여권 카드는 로그인에 사용할 수 있으니 공유하지 마세요.",
        "동기화 대상은 일별 합계, 업적, 수집품, 외형 프리셋과 일부 설정으로 한정됩니다. 개별 키 입력, 마우스 이동 경로와 원본 오디오는 포함하지 않습니다. 기본 서비스는 Cloudflare Pages와 D1에서 운영합니다. 서비스 주소를 변경하면 지정한 서비스로 데이터를 보냅니다.",
      ],
      email: [
        "이메일과 인증 코드",
        "데스크톱 앱 가입 시 중복 가입 방지, 기념 카드 발송과 여권 복구를 위해 이메일 주소를 수집합니다. 가입할 때는 인증 코드가 필요 없으므로 주소를 정확히 입력했는지 확인하세요. 인증된 이메일로만 복구할 수 있습니다. 가입 후 이메일 인증, 여권 복구나 이메일 주소 정정 시에는 주소 소유 여부를 확인하기 위해 10분간 유효한 일회용 인증 코드를 보냅니다. 서버에는 이메일 주소와 코드의 키 기반 해시값, 인증 시각과 방법, 시도 횟수와 사용 상태를 저장하며 인증 코드를 평문으로 저장하지 않습니다.",
        "가입 후 닉네임, 발급일과 계정 ID 마지막 여덟 자가 담긴 디지털 기념 카드를 이메일로 보낼 수 있습니다. 첨부 이미지에는 선택한 아바타가 포함될 수 있습니다. 기념 카드에는 비밀 코드가 없으며 로그인에 사용할 수 없습니다.",
        "메일 한 통당 설정된 발송 업체 한 곳(Brevo 또는 Resend)을 이용합니다. 업체는 발송에 필요한 수신 주소와 메일 내용만 받습니다. 이메일 주소를 마케팅에 사용하지 않습니다. 받은 메일은 이용 중인 이메일 서비스 업체가 보관하며 여권을 삭제해도 받은편지함에 남습니다.",
      ],
      website: [
        "공식 웹사이트, 업데이트 및 일일 보고서",
        "공식 웹사이트는 언어 설정을 브라우저에 저장합니다. 사이트 데이터를 지우면 이 설정도 삭제됩니다. 사이트 방문, 업데이트 확인, 설치 파일 다운로드 또는 클라우드 이용 시 Cloudflare와 선택한 다운로드 서비스는 요청 처리와 악용 방지를 위해 IP 주소, 요청 시각, 경로와 클라이언트 유형 등의 네트워크 정보를 받습니다.",
        "일일 보고서는 기본적으로 꺼져 있습니다. 켜면 집계를 위해 날짜, 앱 버전, 운영체제, 클라이언트 유형, 언어, 여권 로그인 상태, 음악 연동 및 전역 입력 설정 상태만 전송합니다. 보고서 본문에는 계정과 기기 식별자, 키 입력 및 클릭 횟수가 포함되지 않습니다. 커서 진단 로그는 기기에만 기록하며 직접 내보낼 수 있습니다. 공유하기 전에 내용을 확인하세요.",
      ],
      feedback: [
        "의견 보내기",
        "로그인하거나 이메일 주소를 입력하지 않아도 글로 의견을 보낼 수 있습니다. 검토와 답변을 위해 접수 번호, 유형, 내용, 페이지 언어, 제출 시각, 처리 및 알림 상태와 선택적으로 입력한 답변용 이메일 주소를 Cloudflare D1에 저장합니다. 의견은 여권과 별도로 관리하므로 여권을 삭제해도 남습니다.",
        "악용을 방지하기 위해 Cloudflare Turnstile을 사용하며, 시간대별로 IP 주소에서 생성한 해시값으로 제출 횟수를 제한합니다. 의견 테이블에는 원본 IP 주소를 저장하지 않습니다. 관리자 이메일 알림은 활성화한 경우에도 접수 번호와 유형만 포함하며, 내용이나 이메일 주소는 포함하지 않습니다. 접수 번호를 보관해 주세요.",
      ],
      deletion: [
        "데이터 내보내기 및 삭제",
        "데스크톱 앱에서 범위를 선택해 기기 백업을 내보낼 수 있습니다. ZIP 파일은 암호화되지 않으므로 안전하게 보관하세요. 여권 관리에서 기기를 확인하거나 연결을 해제하고 클라우드 데이터를 내보낼 수 있습니다. <code>DELETE</code>를 입력하면 클라우드 계정을 삭제할 수 있습니다.",
        "클라우드 계정을 삭제하면 온라인 계정과 연결된 기기 등록 기록, 동기화 기록, 업적과 수집품이 삭제됩니다. 이 기기와 다른 기기의 저장 데이터, 내보낸 파일과 받은 메일은 남습니다. 서버 백업은 운영상 보관 기간에 따라 삭제합니다.",
      ],
      updates: [
        "방침 변경",
        "방침이 변경되면 이 페이지에 공지하고 시행일을 갱신합니다.",
      ],
    },
  },
} satisfies Record<Language, Policy>;
