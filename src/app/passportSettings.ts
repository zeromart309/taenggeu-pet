import {
  clearSyncSession,
  createPassport,
  getSyncState,
  redeemEventCode,
  redeemPassport,
  sendEmailVerificationCode,
  setSyncPreferences,
  syncNow,
  updatePassportProfile,
  verifyEmailCode,
  type SyncStateFile,
} from '../sync/client';
import { downloadPassportCard } from '../sync/passportCard';

export function bindPassportSettings(): () => void {
  const section = document.getElementById('passport-section');
  if (!section) return () => {};

  const buttons = section.querySelectorAll('button');
  const guestBox = document.getElementById('passport-guest')!;
  const memberBox = document.getElementById('passport-member')!;
  const statusEl = document.getElementById('passport-status')!;

  const nicknameInput = document.querySelector<HTMLInputElement>('#passport-nickname')!;
  const createBtn = document.querySelector<HTMLButtonElement>('#passport-create')!;
  const redeemForm = document.querySelector<HTMLFormElement>('#passport-redeem-form')!;
  const redeemInput = document.querySelector<HTMLInputElement>('#passport-redeem-code')!;

  const recoverEmailInput = document.querySelector<HTMLInputElement>('#passport-recover-email')!;
  const recoverSendBtn = document.querySelector<HTMLButtonElement>('#passport-recover-send')!;
  const recoverCodeInput = document.querySelector<HTMLInputElement>('#passport-recover-code')!;
  const recoverVerifyBtn = document.querySelector<HTMLButtonElement>('#passport-recover-verify')!;

  const memberName = document.getElementById('passport-member-name')!;
  const memberEmail = document.getElementById('passport-member-email')!;
  const memberLastSync = document.getElementById('passport-last-sync')!;
  const syncNowBtn = document.querySelector<HTMLButtonElement>('#passport-sync-now')!;
  const logoutBtn = document.querySelector<HTMLButtonElement>('#passport-logout')!;

  const freshCodeBox = document.getElementById('passport-fresh-code-box')!;
  const freshCodeText = document.getElementById('passport-fresh-code')!;
  const copyCodeBtn = document.querySelector<HTMLButtonElement>('#passport-copy-code')!;
  const saveCardBtn = document.querySelector<HTMLButtonElement>('#passport-save-card')!;

  const bindEmailInput = document.querySelector<HTMLInputElement>('#passport-bind-email')!;
  const bindSendBtn = document.querySelector<HTMLButtonElement>('#passport-bind-send')!;
  const bindCodeInput = document.querySelector<HTMLInputElement>('#passport-bind-code')!;
  const bindVerifyBtn = document.querySelector<HTMLButtonElement>('#passport-bind-verify')!;

  const eventCodeInput = document.querySelector<HTMLInputElement>('#passport-event-code')!;
  const eventRedeemBtn = document.querySelector<HTMLButtonElement>('#passport-event-redeem')!;

  const shareToggle = document.querySelector<HTMLInputElement>('#passport-share-toggle')!;
  const shareUrlEl = document.getElementById('passport-share-url')!;

  const apiBaseInput = document.querySelector<HTMLInputElement>('#passport-api-base')!;
  const apiSaveBtn = document.querySelector<HTMLButtonElement>('#passport-api-save')!;
  const telemetryToggle = document.querySelector<HTMLInputElement>('#passport-telemetry-toggle')!;

  let state: SyncStateFile | null = null;
  let lastIssuedCode = '';
  let busy = false;
  let statusText = '';

  function render(): void {
    statusEl.textContent = statusText;
    statusEl.hidden = !statusText;
    if (!state) return;

    for (const btn of buttons) btn.disabled = busy;
    if (busy) return;
    apiBaseInput.value = state.apiBase;
    telemetryToggle.checked = state.telemetryEnabled;

    const passport = state.passport;
    guestBox.hidden = Boolean(passport);
    memberBox.hidden = !passport;

    if (passport) {
      memberName.textContent = passport.nickname;
      memberEmail.textContent = passport.email || '未绑定（建议绑定防丢失）';
      memberLastSync.textContent = passport.lastSyncAt
        ? new Date(passport.lastSyncAt).toLocaleString()
        : '尚未同步';
      shareToggle.checked = passport.shareEnabled;
      const shareUrl =
        passport.shareEnabled && passport.shareCode
          ? `${state.apiBase.replace(/\/+$/, '')}/u.html?code=${passport.shareCode}`
          : '';
      shareUrlEl.textContent = shareUrl;
      shareUrlEl.hidden = !shareUrl;
      freshCodeBox.hidden = !lastIssuedCode;
      freshCodeText.textContent = lastIssuedCode;
    }
  }

  async function run(work: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    statusText = '';
    render();
    try {
      await work();
    } catch (error) {
      statusText = error instanceof Error ? error.message : String(error);
    } finally {
      busy = false;
      render();
    }
  }

  createBtn.addEventListener('click', () =>
    void run(async () => {
      const result = await createPassport(nicknameInput.value);
      state = result.state;
      lastIssuedCode = result.passportCode;
      statusText = '泰蛋通行证已生成！请立即保存卡片或复制同步口令。';
      try {
        state = await syncNow();
      } catch {
        // Initial sync can retry later if offline
      }
    }),
  );

  redeemForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void run(async () => {
      state = await redeemPassport(redeemInput.value);
      redeemInput.value = '';
      lastIssuedCode = '';
      statusText = '口令验证成功，已完成云端数据合并！';
    });
  });

  recoverSendBtn.addEventListener('click', () =>
    void run(async () => {
      const res = await sendEmailVerificationCode(recoverEmailInput.value, 'recover');
      statusText = res.devCode
        ? `开发模式验证码：${res.devCode}`
        : '6 位验证码已发送，请查收邮箱（10 分钟内有效）。';
    }),
  );

  recoverVerifyBtn.addEventListener('click', () =>
    void run(async () => {
      state = await verifyEmailCode({
        email: recoverEmailInput.value,
        code: recoverCodeInput.value,
        purpose: 'recover',
      });
      recoverCodeInput.value = '';
      statusText = '邮箱找回成功，已完成多端数据同步！';
    }),
  );

  syncNowBtn.addEventListener('click', () =>
    void run(async () => {
      state = await syncNow();
      statusText = '多端同步完成。';
    }),
  );

  logoutBtn.addEventListener('click', () =>
    void run(async () => {
      state = await clearSyncSession();
      lastIssuedCode = '';
      freshCodeText.textContent = '';
      statusText = '已退出当前设备的云同步（本地统计与收藏已保留）。';
    }),
  );

  copyCodeBtn.addEventListener('click', () =>
    void run(async () => {
      if (!lastIssuedCode) return;
      await navigator.clipboard.writeText(lastIssuedCode);
      statusText = '同步口令已复制到剪贴板。';
    }),
  );

  saveCardBtn.addEventListener('click', () => {
    if (!lastIssuedCode || !state?.passport) return;
    downloadPassportCard({
      nickname: state.passport.nickname,
      passportCode: lastIssuedCode,

    });
    statusText = '已导出泰蛋通行证 PNG 卡片。';
    render();
  });

  bindSendBtn.addEventListener('click', () =>
    void run(async () => {
      const res = await sendEmailVerificationCode(bindEmailInput.value, 'bind');
      statusText = res.devCode
        ? `开发模式验证码：${res.devCode}`
        : '绑定验证码已发送至邮箱，请在 10 分钟内输入。';
    }),
  );

  bindVerifyBtn.addEventListener('click', () =>
    void run(async () => {
      state = await verifyEmailCode({
        email: bindEmailInput.value,
        code: bindCodeInput.value,
        purpose: 'bind',
      });
      bindCodeInput.value = '';
      statusText = '邮箱绑定成功！以后可直接用邮箱验证码换机找回。';
    }),
  );

  eventRedeemBtn.addEventListener('click', () =>
    void run(async () => {
      const res = await redeemEventCode(eventCodeInput.value);
      eventCodeInput.value = '';
      state = await getSyncState();
      statusText = res.alreadyRedeemed
        ? '该活动兑换码已领取过。'
        : `兑换成功！已解锁活动奖励（${res.eventId}）。`;
    }),
  );

  shareToggle.addEventListener('change', () =>
    void run(async () => {
      state = await updatePassportProfile({ shareEnabled: shareToggle.checked });
      statusText = shareToggle.checked ? '已开启官网公开成就墙名片。' : '已关闭公开成就墙。';
    }),
  );

  apiSaveBtn.addEventListener('click', () =>
    void run(async () => {
      state = await setSyncPreferences({ apiBase: apiBaseInput.value });
      statusText = '云同步接口地址已更新。';
    }),
  );

  telemetryToggle.addEventListener('change', () =>
    void run(async () => {
      state = await setSyncPreferences({ telemetryEnabled: telemetryToggle.checked });
      statusText = telemetryToggle.checked ? '已开启匿名版本统计。' : '已关闭匿名版本统计。';
    }),
  );

  section.hidden = false;
  void getSyncState()
    .then((loaded) => {
      state = loaded;
      render();
    })
    .catch((error) => {
      statusText = String(error);
      render();
    });

  return render;
}
