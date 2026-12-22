const copy = {
  title: [
    '泰蛋通行证与云同步',
    'Taenggeu Passport & cloud sync',
    'テングパスポートとクラウド同期',
    '탱그 패스포트 및 클라우드 동기화',
  ],
  address: ['保存服务地址', 'Save server URL', '接続先を保存', '서버 주소 저장'],
  consent: [
    '我同意向上方境外服务发送昵称、设备标识和系统信息，并在同步时传输已有每日统计、成就、收藏、外观和方案。可随时退出。',
    'I agree to send my nickname, device ID and platform to the overseas server above, and existing daily totals, achievements, collection, appearance and presets when syncing. I can sign out anytime.',
    '上記の海外サーバーにニックネーム、端末ID、OSを送り、同期時に既存の日別統計、実績、コレクション、外観、プリセットを送ることに同意します。いつでもログアウトできます。',
    '위 해외 서버로 닉네임, 기기 ID, 운영체제를 전송하고 동기화 시 기존 일별 통계, 업적, 컬렉션, 외형, 프리셋을 전송하는 데 동의합니다. 언제든 로그아웃할 수 있습니다.',
  ],
  name: ['昵称', 'Nickname', 'ニックネーム', '닉네임'],
  code: ['私密口令', 'Private code', '秘密コード', '비밀 코드'],
  create: ['创建通行证', 'Create passport', '新規発行', '패스포트 만들기'],
  login: ['登录', 'Sign in', 'ログイン', '로그인'],
  sync: ['立即同步', 'Sync now', '今すぐ同期', '지금 동기화'],
  logout: ['本机退出', 'Sign out locally', 'この端末からログアウト', '이 기기에서 로그아웃'],
  auto: [
    '允许启动拉取和每 6 小时自动同步更改',
    'Allow startup pull and automatic sync of changes every 6 hours',
    '起動時に取得し、6時間ごとに変更を自動同期',
    '시작 시 불러오고 6시간마다 변경 사항 자동 동기화',
  ],
  private: [
    '仅显示一次，请立即保存，切勿分享。',
    'Shown once. Save privately and never share.',
    '一度だけ表示されます。安全に保存し共有しないでください。',
    '한 번만 표시됩니다. 안전하게 보관하고 공유하지 마세요.',
  ],
  copy: ['复制口令', 'Copy code', 'コピー', '코드 복사'],
  card: ['保存卡片 PNG', 'Save PNG', 'PNG 保存', 'PNG 저장'],
  hide: ['已保存，隐藏', 'Saved, hide', '保存済み・隠す', '저장 후 숨기기'],
  manage: ['设备与账号管理', 'Devices and account', '端末とアカウント', '기기 및 계정 관리'],
  verify: ['重新输入私密口令', 'Re-enter private code', '秘密コードを再入力', '비밀 코드 다시 입력'],
  devices: ['设备列表', 'List devices', '端末一覧', '기기 목록'],
  current: ['本机', 'This device', 'この端末', '현재 기기'],
  revoke: ['吊销', 'Revoke', '解除', '접근 해제'],
  export: ['导出云端 JSON', 'Export cloud JSON', 'クラウド JSON 出力', '클라우드 JSON 내보내기'],
  rotate: [
    '换口令并作废旧卡，退出其他设备',
    'Replace code, invalidate old card and sign out other devices',
    'コードを更新し旧カードを無効化、他の端末をログアウト',
    '코드 변경 및 기존 카드 무효화, 다른 기기 로그아웃',
  ],
  logoutAll: ['全部退出', 'Sign out everywhere', '全端末からログアウト', '모든 기기 로그아웃'],
  delete: ['删除云端账号', 'Delete cloud account', 'クラウドアカウントを削除', '클라우드 계정 삭제'],
  warning: [
    '输入 DELETE 永久删除云端账号和数据。本地记录保留。',
    'Type DELETE to permanently remove the account and cloud data. Local records stay.',
    'DELETE と入力するとアカウントとクラウドデータを完全に削除します。端末の記録は残ります。',
    'DELETE 입력 시 계정과 클라우드 데이터가 영구 삭제됩니다. 로컬 기록은 유지됩니다.',
  ],
  cancel: ['取消', 'Cancel', 'キャンセル', '취소'],
  telemetry: [
    '允许每日向上方境外服务匿名发送版本、系统、架构、语言及同步、音乐、全局输入开关，可随时关闭。',
    'Allow daily anonymous reports to the overseas server above with version, OS, architecture, language and sync, music and global input switches. Turn off anytime.',
    '上記の海外サーバーにバージョン、OS、アーキテクチャ、言語、同期・音楽・グローバル入力の設定を毎日匿名送信。いつでも停止できます。',
    '위 해외 서버로 버전, OS, 아키텍처, 언어와 동기화, 음악, 전역 입력 설정을 매일 익명 전송합니다. 언제든 끌 수 있습니다.',
  ],
  error: [
    '操作失败，请检查服务、网络和口令。',
    'Failed. Check the server, connection and code.',
    '接続先、通信状況、コードをご確認ください。',
    '서버, 연결 및 코드를 확인하세요.',
  ],
  done: ['已完成', 'Done', '完了', '완료'],
  pending: [
    '仍有待传日期，可再次同步',
    'More days pending. Sync again to continue.',
    '未送信の日付があります。再度同期してください。',
    '전송할 날짜가 남았습니다. 다시 동기화하세요.',
  ],
  last: ['上次同步', 'Last sync', '最終同期', '마지막 동기화'],
  locked: [
    '请立即保存新口令。钥匙串写入失败，请退出后重新登录。',
    'Save the new code now. Keychain write failed. Sign out and sign in again.',
    '新コードを保存してください。キーチェーンへの保存に失敗しました。再ログインしてください。',
    '새 코드를 저장하세요. 키체인 저장에 실패했습니다. 다시 로그인하세요.',
  ],
};
export type CloudKey = keyof typeof copy;
export function cloudText(key: CloudKey) {
  const index = ['zh-CN', 'en', 'ja', 'ko'].indexOf(document.documentElement.lang);
  return copy[key][index < 0 ? 1 : index];
}
