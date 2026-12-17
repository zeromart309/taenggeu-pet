import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';
import type { AppSettings } from '../state/types';

export interface PassportSession {
  userId: string;
  nickname: string;
  email: string | null;
  shareCode: string | null;
  shareEnabled: boolean;
  accessToken: string;
  refreshToken: string;
  lastSyncAt: number;
  profileUpdatedAt: number;
}

export interface SyncStateFile {
  deviceId: string;
  apiBase: string;
  telemetryEnabled: boolean;
  lastTelemetryDate: string | null;
  passport: PassportSession | null;
}

export interface CloudEventItem {
  id: string;
  title: Record<string, string>;
  description: Record<string, string>;
  kind: string;
  active: boolean;
}

const PREVIEW_STORAGE_KEY = 'taenggeu.sync.preview.v1';
const DEFAULT_API_BASE = 'https://taenggeu-pet.pages.dev';

function previewDefaultState(): SyncStateFile {
  if (preview) return preview;
  try { localStorage.removeItem(PREVIEW_STORAGE_KEY); } catch { /* unavailable */ }
  const state: SyncStateFile = {
    deviceId: `dev_web_${Math.random().toString(16).slice(2, 14)}`,
    apiBase: DEFAULT_API_BASE,
    telemetryEnabled: false,
    lastTelemetryDate: null,
    passport: null,
  };
  return savePreviewState(state);
}

let preview: SyncStateFile | undefined;
function savePreviewState(state: SyncStateFile): SyncStateFile {
  preview = state;
  return state;
}

export async function getSyncState(): Promise<SyncStateFile> {
  if (!isTauriRuntime) return previewDefaultState();
  return invoke<SyncStateFile>('get_sync_state');
}

export async function saveSyncSession(session: PassportSession): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const next = { ...previewDefaultState(), passport: session };
    return savePreviewState(next);
  }
  return invoke<SyncStateFile>('save_sync_session', { session });
}

export async function clearSyncSession(): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const next = { ...previewDefaultState(), passport: null };
    return savePreviewState(next);
  }
  return invoke<SyncStateFile>('clear_sync_session');
}

export async function setSyncPreferences(patch: {
  apiBase?: string;
  telemetryEnabled?: boolean;
  lastTelemetryDate?: string;
}): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const current = previewDefaultState();
    if (current.passport && patch.apiBase !== undefined) throw new Error("请先退出当前通行证");
    const next: SyncStateFile = {
      ...current,
      apiBase: patch.apiBase !== undefined ? patch.apiBase.trim().replace(/\/+$/, '') || DEFAULT_API_BASE : current.apiBase,
      telemetryEnabled: patch.telemetryEnabled ?? current.telemetryEnabled,
      lastTelemetryDate: patch.lastTelemetryDate ?? current.lastTelemetryDate,
    };
    return savePreviewState(next);
  }
  return invoke<SyncStateFile>('set_sync_preferences', { patch });
}

async function apiJson<T>(
  apiBase: string,
  path: string,
  options: { method?: string; body?: unknown; token?: string } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${apiBase.replace(/\/+$/, '')}${path}`, {
    redirect: 'error',
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    const err = new Error(data.error || `HTTP ${response.status}`) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  return { status: response.status, data };
}

function detectPlatform(): string {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('mac')) return 'macos';
  if (ua.includes('win')) return 'windows';
  return 'web';
}

async function refreshAccessToken(state: SyncStateFile): Promise<SyncStateFile> {
  if (!state.passport) throw new Error('Not signed in');
  const { data } = await apiJson<{
    userId: string;
    nickname: string;
    email: string | null;
    shareCode: string | null;
    shareEnabled: boolean;
    accessToken: string;
    refreshToken: string;
  }>(state.apiBase, '/api/passport/refresh', {
    method: 'POST',
    body: {
      userId: state.passport.userId,
      deviceId: state.deviceId,
      refreshToken: state.passport.refreshToken,
    },
  });
  return saveSyncSession({
    ...state.passport,
    nickname: data.nickname,
    email: data.email,
    shareCode: data.shareCode,
    shareEnabled: data.shareEnabled,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
  });
}

async function authedApiJson<T>(
  path: string,
  options: { method?: string; body?: unknown } = {},
): Promise<{ state: SyncStateFile; data: T }> {
  let state = await getSyncState();
  if (!state.passport) throw new Error('Not signed in');
  try {
    const { data } = await apiJson<T>(state.apiBase, path, {
      ...options,
      token: state.passport.accessToken,
    });
    return { state, data };
  } catch (error) {
    if ((error as { status?: number }).status === 401) {
      state = await refreshAccessToken(state);
      const { data } = await apiJson<T>(state.apiBase, path, {
        ...options,
        token: state.passport!.accessToken,
      });
      return { state, data };
    }
    throw error;
  }
}

export async function createPassport(nickname: string): Promise<{
  state: SyncStateFile;
  passportCode: string;
}> {
  const current = await getSyncState();
  const { data } = await apiJson<{
    userId: string;
    nickname: string;
    passportCode: string;
    shareCode: string;
    shareEnabled: boolean;
    email: string | null;
    accessToken: string;
    refreshToken: string;
  }>(current.apiBase, '/api/passport/create', {
    method: 'POST',
    body: {
      deviceId: current.deviceId,
      nickname: nickname.trim() || 'Taenggeu',
      platform: detectPlatform(),
    },
  });
  const saved = await saveSyncSession({
    userId: data.userId,
    nickname: data.nickname,
    email: data.email,
    shareCode: data.shareCode,
    shareEnabled: data.shareEnabled,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    lastSyncAt: 0,
    profileUpdatedAt: 0,
  });
  return { state: saved, passportCode: data.passportCode };
}

export async function redeemPassport(passportCode: string): Promise<SyncStateFile> {
  const current = await getSyncState();
  const { data } = await apiJson<{
    userId: string;
    nickname: string;
    shareCode: string;
    shareEnabled: boolean;
    email: string | null;
    accessToken: string;
    refreshToken: string;
  }>(current.apiBase, '/api/passport/redeem', {
    method: 'POST',
    body: {
      deviceId: current.deviceId,
      passportCode: passportCode.trim(),
      platform: detectPlatform(),
    },
  });
  await saveSyncSession({
    userId: data.userId,
    nickname: data.nickname,
    email: data.email,
    shareCode: data.shareCode,
    shareEnabled: data.shareEnabled,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    lastSyncAt: 0,
    profileUpdatedAt: 0,
  });
  return syncNow();
}

export async function syncNow(): Promise<SyncStateFile> {
  const state = await getSyncState();
  if (!state.passport) throw new Error('Not signed in');
  if (!isTauriRuntime) {
    const { data } = await authedApiJson<{ serverTime: number }>('/api/sync', {
      method: 'POST',
      body: { daily: {}, unlocked: {}, collection: {} },
    });
    return saveSyncSession({ ...state.passport, lastSyncAt: data.serverTime });
  }
  const prepare = () => invoke<{
    deviceId: string;
    usage: {
      pendingBase: boolean;
      daily: Record<string, unknown>;
      unlocked: Record<string, string>;
      collection: Record<string, number>;
    };
    cloudProfile: {
      updatedAt: number;
      settings: unknown;
      deskProfiles: unknown[];
    };
  }>('prepare_sync_payload');
  let payload = await prepare();
  if (payload.usage.pendingBase) {
    const { data } = await authedApiJson<Record<string, unknown>>('/api/sync', {
      method: 'POST', body: {},
    });
    await invoke('apply_sync_response', { response: { ...data, cloudProfile: null } });
    payload = await prepare();
  }
  const { data } = await authedApiJson<Record<string, unknown>>('/api/sync', {
    method: 'POST',
    body: {
      daily: payload.usage.daily,
      unlocked: payload.usage.unlocked,
      collection: payload.usage.collection,
      cloudProfile: payload.cloudProfile,
    },
  });
  const next = await invoke<SyncStateFile>('apply_sync_response', { response: data });
  window.dispatchEvent(new Event('taenggeu:collection-changed'));
  return next;
}

export async function updatePassportProfile(patch: {
  nickname?: string;
  shareEnabled?: boolean;
}): Promise<SyncStateFile> {
  const { state, data } = await authedApiJson<{
    nickname: string;
    shareCode: string | null;
    shareEnabled: boolean;
    email: string | null;
  }>('/api/passport/profile', {
    method: 'PATCH',
    body: patch,
  });
  return saveSyncSession({
    ...state.passport!,
    nickname: data.nickname,
    shareCode: data.shareCode,
    shareEnabled: data.shareEnabled,
    email: data.email,
  });
}

export async function sendEmailVerificationCode(
  email: string,
  purpose: 'bind' | 'recover',
): Promise<{ ok: boolean; expiresInSeconds: number; devCode?: string }> {
  if (purpose === 'bind') {
    const { data } = await authedApiJson<{
      ok: boolean;
      expiresInSeconds: number;
      devCode?: string;
    }>('/api/auth/email/send-code', {
      method: 'POST',
      body: { email: email.trim(), purpose },
    });
    return data;
  }
  const current = await getSyncState();
  const { data } = await apiJson<{
    ok: boolean;
    expiresInSeconds: number;
    devCode?: string;
  }>(current.apiBase, '/api/auth/email/send-code', {
    method: 'POST',
    body: { email: email.trim(), purpose },
  });
  return data;
}

export async function verifyEmailCode(params: {
  email: string;
  code: string;
  purpose: 'bind' | 'recover';
}): Promise<SyncStateFile> {
  if (params.purpose === 'bind') {
    const { state, data } = await authedApiJson<{ ok: boolean; email: string | null }>(
      '/api/auth/email/verify',
      {
        method: 'POST',
        body: { email: params.email.trim(), code: params.code.trim(), purpose: 'bind' },
      },
    );
    return saveSyncSession({ ...state.passport!, email: data.email });
  }
  const current = await getSyncState();
  const { data } = await apiJson<{
    userId: string;
    nickname: string;
    email: string | null;
    shareCode: string | null;
    shareEnabled: boolean;
    accessToken: string;
    refreshToken: string;
  }>(current.apiBase, '/api/auth/email/verify', {
    method: 'POST',
    body: {
      email: params.email.trim(),
      code: params.code.trim(),
      purpose: 'recover',
      deviceId: current.deviceId,
      platform: detectPlatform(),
    },
  });
  await saveSyncSession({
    userId: data.userId,
    nickname: data.nickname,
    email: data.email,
    shareCode: data.shareCode,
    shareEnabled: data.shareEnabled,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    lastSyncAt: 0,
    profileUpdatedAt: 0,
  });
  return syncNow();
}

export async function redeemEventCode(code: string): Promise<{
  ok: boolean;
  alreadyRedeemed: boolean;
  eventId: string;
  rewardId: string | null;
  achievementId: string | null;
}> {
  const { data } = await authedApiJson<{
    ok: boolean;
    alreadyRedeemed: boolean;
    eventId: string;
    rewardId: string | null;
    achievementId: string | null;
  }>('/api/events/redeem', {
    method: 'POST',
    body: { code: code.trim() },
  });
  await syncNow();
  return data;
}

export async function fetchEventsCatalog(): Promise<CloudEventItem[]> {
  const state = await getSyncState();
  const { data } = await apiJson<{ events?: CloudEventItem[] }>(
    state.apiBase,
    '/api/events/catalog',
  );
  return Array.isArray(data.events) ? data.events : [];
}

export async function sendDailyTelemetryIfEnabled(
  settings: AppSettings,
  appVersion: string,
): Promise<void> {
  const state = await getSyncState().catch(() => null);
  if (!state?.telemetryEnabled) return;
  const today = new Date().toISOString().slice(0, 10);
  if (state.lastTelemetryDate === today) return;
  try {
    await apiJson(state.apiBase, '/api/telemetry', {
      method: 'POST',
      body: {
        date: today,
        appVersion,
        os: detectPlatform(),
        arch: 'desktop',
        locale: settings.language,
        syncEnabled: Boolean(state.passport),
        musicEnabled: settings.musicHeadphones,
        globalInputEnabled: settings.globalInputEnabled,
      },
    });
    await setSyncPreferences({ lastTelemetryDate: today });
  } catch {
    // Telemetry is best-effort and never blocks the user.
  }
}
