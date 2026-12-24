const labels = {
  real: '真实邮件验证 · 点击发送后将向所填邮箱发信。|Real email verification. Send emails the address you enter.|실제 이메일 인증입니다. 입력한 주소로 발송합니다.|実際のメール認証です。入力した宛先に送信します。',
  testSender:
    '测试发件地址会发送真实邮件。收件人只能填写 Resend 注册邮箱。|Test sender sends real email only to your Resend account email address.|테스트 발신자는 Resend 가입 이메일로만 실제 메일을 보냅니다.|テスト送信元から実際のメールを送れるのは Resend の登録アドレスのみです。',
  unconfigured:
    '邮件服务未配置，无法发送。请在本机终端运行 node scripts/passport/configure.mjs|Email unavailable. Run node scripts/passport/configure.mjs locally.|메일 설정 필요 · node scripts/passport/configure.mjs|メール設定が必要です · node scripts/passport/configure.mjs',
  accepted:
    '邮件服务已受理，请查收验证码，10 分钟有效。|Accepted by provider. Check your inbox within 10 minutes.|발송 접수 완료 · 10분 이내 확인하세요.|送信受付済み。10分以内に確認してください。',
  rate: '请求过于频繁，至少间隔 60 秒，每小时最多 5 次。|Wait 60 seconds. Limit 5 per hour.|60초 후 재시도 · 시간당 5회|60秒後に再試行 · 1時間5回まで',
  attempts:
    '错误次数过多，验证码已失效。|Too many attempts. Request another code.|인증번호 만료 · 다시 요청하세요.|試行回数超過。再発行してください。',
  sendFailed:
    '邮件服务未确认发送，请检查发件域、凭据或网络。|Send unconfirmed. Check domain, credentials and network.|발송 확인 실패. 설정을 확인하세요.|送信を確認できません。設定を確認してください。',
  notificationFailed:
    '账户操作已完成，但纪念卡或通知邮件未确认发送。|Account updated. Notification delivery unconfirmed.|계정 변경 완료 · 메일 전송 미확인|アカウント更新済み。通知メール送信未確認。',
  album: '成就册|Achievement album|업적 앨범|実績アルバム',
  clear:
    '清空当前身份的统计和成就进度？|Clear stats and achievement progress for this profile?|현재 프로필의 통계와 업적 진행도를 지울까요?|現在のプロフィールの統計と実績の進捗を消去しますか？',
  guest: '游客|Guest|게스트|ゲスト',
  title: '泰蛋通行证|Taenggeu Passport|탱그 여권|テングパスポート',
  join: '领取通行证|Get passport|여권 발급|発行する',
  login: '口令登录|Sign in|암호 로그인|合言葉でログイン',
  logout: '退出登录|Sign out|로그아웃|ログアウト',
  recover: '邮箱恢复并重签|Reissue by email|이메일로 재발급|メールで再発行',
  warning:
    '重签后旧口令和其他会话立即失效。|Reissuing revokes the old code and all other sessions.|기존 암호와 다른 세션이 만료됩니다.|古い合言葉と他のセッションは無効になります。',
  email: '邮箱|Email|이메일|メール',
  new: '新邮箱|New email|새 이메일|新しいメール',
  name: '昵称|Nickname|닉네임|ニックネーム',
  otp: '验证码|Verification code|인증번호|確認コード',
  old: '原邮箱验证码|Old email code|기존 이메일 인증번호|旧メールの確認コード',
  send: '发送验证码|Send code|인증번호 보내기|コード送信',
  sent: '已送达模拟收件箱，10 分钟有效。|Check the test inbox within 10 minutes.|10분 안에 모의 받은편지함을 확인하세요.|10分以内にテスト受信箱を確認してください。',
  inbox: '模拟收件箱|Test inbox|모의 받은편지함|テスト受信箱',
  empty: '暂无邮件|No mail yet|메일 없음|メールはありません',
  change: '换绑邮箱|Change email|이메일 변경|メール変更',
  lost: '原邮箱不可用，验证口令后等待 48 小时|Old address unavailable · verify passphrase and wait 48 hours|기존 이메일 사용 불가 · 암호 확인 후 48시간 대기|旧メールが使えない場合は合言葉で確認後48時間待機',
  code: '通行证口令|Passphrase|여권 암호|合言葉',
  save: '请单独保存，仅显示一次。邮件不含口令。|Save this now. It appears once and is never emailed.|지금 저장하세요. 한 번만 표시되며 메일에 포함되지 않습니다.|今すぐ保存してください。表示は一度だけでメールには含まれません。',
  reveal: '显示口令|Reveal|표시|表示',
  hide: '隐藏|Hide|숨기기|隠す',
  done: '完成|Done|완료|完了',
  close: '关闭|Close|닫기|閉じる',
  cancel: '取消换绑|Cancel change|변경 취소|変更を取り消す',
  waiting: '换绑生效时间|Change takes effect|변경 예정|変更予定',
  changed: '邮箱已变更|Email changed|이메일 변경 완료|メール変更済み',
  card: '领证纪念卡|Keepsake|발급 기념 카드|発行記念カード',
  first: '首次领证|First passport|첫 여권|初めての発行',
  pin: '纪念胸针|Keepsake pin|기념 브로치|記念ブローチ',
  wear: '佩戴|Wear|착용|着ける',
  remove: '取下|Remove|해제|外す',
  day: '陪伴天数|Days together|함께한 날|一緒に過ごした日数',
  1: '首次领证 · 纪念胸针|First passport · Keepsake pin|첫 여권 · 기념 브로치|初発行 · 記念ブローチ',
  3: '见面点头|Welcome nod|끄덕 인사|おじぎ',
  7: '摸头撒娇|Affectionate head pats|쓰다듬기 애교|なでなで',
  30: '专属庆祝|Special celebration|특별 축하|特別なお祝い',
  newGifts: '新解锁|Unlocked|새로 획득|新しく解放',
  unlock: '登录解锁|Sign in to unlock|로그인하여 잠금 해제|ログインで解放',
  skip: '先逛逛|Maybe later|나중에|あとで',
  prefs: '同步偏好|Sync preferences|설정 동기화|設定を同期',
  stats: '同步详细统计|Sync detailed stats|상세 통계 동기화|詳細統計を同期',
  privacy:
    '仅清除当前身份的本机统计。关闭记录将暂停 14 项成就进度，保留已有进度，不影响陪伴天数。|Clear only this profile’s local stats. Turning recording off pauses 14 achievements without losing progress or affecting days together.|현재 프로필의 로컬 통계만 삭제합니다. 기록을 끄면 14개 업적이 일시 정지되고 진행 상황과 함께한 날은 유지됩니다.|現在のプロフィールの端末統計のみ削除。記録をオフにすると14の実績が一時停止し、進捗と一緒に過ごした日数は保たれます。',
  offline: '离线|Offline|오프라인|オフライン',
  online: '联网|Online|온라인|オンライン',
  visit: '核验|Verify|확인|確認',
  invalid: '请检查填写内容|Check your entries|입력을 확인하세요|入力を確認してください',
  badCode: '口令不正确|Invalid passphrase|잘못된 암호|合言葉が違います',
  expired:
    '会话已失效，请重新登录|Session expired. Sign in again.|세션 만료. 다시 로그인하세요.|セッションが切れました。再ログインしてください。',
  wrongEmail: '邮箱不存在或已占用|Unknown or taken address|없는 이메일 또는 사용 중|未登録または使用中です',
  wrongOtp: '验证码不正确或已过期|Invalid or expired code|인증번호 오류 또는 만료|確認コードが無効です',
  preview: '仅预览|Preview only|미리보기|プレビュー',
  local:
    '仅限本机模拟，请使用虚构邮箱。|Local simulation. Use a fictitious address.|로컬 모의 환경입니다. 가상의 주소를 사용하세요.|ローカル専用です。架空のアドレスを使ってください。',
};
export function t(key) {
  const list = labels[key]?.split('|');
  return list?.[['zh-CN', 'en', 'ko', 'ja'].indexOf(document.documentElement.lang)] ?? list?.[0] ?? key;
}
