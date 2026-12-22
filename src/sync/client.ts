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
  automatic: boolean;
  queue?: { pending: string[] };
  telemetryEnabled: boolean;
  lastTelemetryDate: string | null;
  passport: PassportSession | null;
}

const PREVIEW_STORAGE_KEY = 'taenggeu.sync.preview.v1';
const DEFAULT_API_BASE = 'https://taenggeu-pet.pages.dev';

function previewDefaultState(): SyncStateFile {
  if (preview) return preview;
  try {
    localStorage.removeItem(PREVIEW_STORAGE_KEY);
  } catch {
    /* unavailable */
  }
  const state: SyncStateFile = {
    deviceId: `dev_web_${Math.random().toString(16).slice(2, 14)}`,
    apiBase: DEFAULT_API_BASE,
    automatic: false,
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
    const next = { ...previewDefaultState(), automatic: false, passport: null };
    return savePreviewState(next);
  }
  return invoke<SyncStateFile>('clear_sync_session');
}

export async function setSyncPreferences(patch: {
  apiBase?: string;
  automatic?: boolean;
  telemetryEnabled?: boolean;
  lastTelemetryDate?: string;
}): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const current = previewDefaultState();
    if (current.passport && patch.apiBase !== undefined) throw new Error('请先退出当前通行证');
    const next: SyncStateFile = {
      ...current,
      apiBase:
        patch.apiBase !== undefined
          ? patch.apiBase.trim().replace(/\/+$/, '') || DEFAULT_API_BASE
          : current.apiBase,
      automatic: patch.automatic ?? current.automatic,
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
  const url = new URL(apiBase);
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Invalid URL');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${apiBase.replace(/\/+$/, '')}${path}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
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
  return saveSyncSession({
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
}

export async function syncNow(): Promise<SyncStateFile> {
  const state = await getSyncState();
  if (!state.passport) throw new Error('Not signed in');
  if (!isTauriRuntime) {
    const { data, state: current } = await authedApiJson<{ serverTime: number }>('/api/sync', {
      method: 'POST',
      body: { daily: {}, unlocked: {}, collection: {} },
    });
    return saveSyncSession({ ...current.passport!, lastSyncAt: data.serverTime });
  }
  return invoke<SyncStateFile>('run_sync');
}

export interface ManagedDevice {
  id: string;
  platform: string;
  last_sync_at: number;
}

export async function managePassport(action: string, passportCode: string, target?: string) {
  const { state, data } = await authedApiJson<{
    devices?: ManagedDevice[];
    signedOut?: boolean;
    passportCode?: string;
    accessToken?: string;
    refreshToken?: string;
  }>('/api/passport/manage', {
    method: 'POST',
    body: { action, passportCode, target, confirmation: action === 'delete' ? target : undefined },
  });
  return { state, data };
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
