import { cloudText } from './copy';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/bridge';
import type { AppSettings } from '../state/types';

export interface PassportSession {
  portrait?: string;
  userId: string;
  nickname: string;
  accessToken: string;
  refreshToken: string;
  lastSyncAt: number;
  profileUpdatedAt: number;
}

export interface SyncStateFile {
  preferences?: { initialized: boolean; values: Record<string,unknown> };
  baseline?: { extra?: Record<string,unknown>; clocks?: Record<string,number> };
  owner: string;
  choices: Record<string, string>;
  pins: string[];
  undo?: unknown;
  pendingOutfit?: unknown;
  deviceId: string;
  apiBase: string;
  automatic: boolean;
  queue?: { pending: string[]; retry?: number };
  telemetryEnabled: boolean;
  lastTelemetryDate: string | null;
  passport: PassportSession | null;
}

const PREVIEW_STORAGE_KEY = 'taenggeu.sync.preview.v1';
const DEFAULT_API_BASE =
  import.meta.env.DEV && import.meta.env.VITE_PASSPORT_LOCAL === '1'
    ? 'http://127.0.0.1:18841'
    : 'https://taenggeu.zeromart.cc.cd';

function previewDefaultState(): SyncStateFile {
  if (preview) return preview;
  try {
    localStorage.removeItem(PREVIEW_STORAGE_KEY);
  } catch {
    /* unavailable */
  }
  const state: SyncStateFile = {
    owner: '',
    choices: {},
    pins: [],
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

const syncChoiceKey = (base: string, owner: string) => 'taenggeu.sync.choice.' + base + '/' + owner;
const previewPins = new Map<string, string[]>();
export async function saveSyncSession(
  session: PassportSession,
  expected: string | null = null,
): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const current = previewDefaultState();
    if ((current.passport?.refreshToken ?? null) !== expected) throw new Error('Session changed');
    const owner = session.userId;
    // Preview sessions stay in memory. Persist only the account sync switch.
    const choices = { ...current.choices };
    try {
      const saved = localStorage.getItem(syncChoiceKey(current.apiBase, owner));
      if (saved === 'auto' || saved === 'once') choices[owner] = saved;
    } catch { /* memory-only preview */ }
    let pins = current.pins;
    if (current.owner && current.owner !== owner) {
      previewPins.set(current.owner, pins);
      if (!confirm(cloudText('merge'))) pins = previewPins.get(owner) ?? [];
    }
    return savePreviewState({
      ...current,
      owner,
      pins,
      choices,
      automatic: choices[owner] === 'auto',
      passport: session,
    });
  }
  try {
    return await invoke<SyncStateFile>('save_sync_session', { session, expected });
  } catch (error) {
    if (error !== 'confirm_merge') throw error;
    return invoke<SyncStateFile>('save_sync_session', {
      session,
      expected,
      merge: confirm(cloudText('merge')),
    });
  }
}

interface PassportMetadata {
  createdAt?: number;
  emailState?: 'none' | 'unverified' | 'verified';
  publicId?: string;
}

export function publicPassportId(userId: string): string {
  return userId.replace(/^usr_/, '').toUpperCase();
}

export async function passportDetails(): Promise<{ userId: string } & PassportMetadata> {
  const { state, data } = await authedApiJson<{ userId: string } & PassportMetadata>(
    '/api/passport/profile',
  );
  if (data.userId !== state.passport?.userId) throw new Error('Session changed');
  const { userId, createdAt, emailState, publicId } = data;
  return { userId, createdAt, emailState, publicId };
}

export async function identity(patch?: { nickname?: string; portrait?: string }) {
  const { state, data } = await authedApiJson<Pick<PassportSession, 'userId' | 'nickname' | 'portrait'>>(
    '/api/passport/profile',
    patch ? { method: 'PATCH', body: patch } : {},
  );
  const p = state.passport!;
  if (data.userId !== p.userId) throw new Error('Session changed');
  if (p.nickname === data.nickname && p.portrait === data.portrait) return getSyncState();
  return saveSyncSession({ ...p, nickname: data.nickname, portrait: data.portrait }, p.refreshToken);
}

export async function clearSyncSession(): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const next = { ...previewDefaultState(), automatic: false, passport: null };
    return savePreviewState(next);
  }
  return invoke<SyncStateFile>('clear_sync_session');
}

export async function setSyncPreferences(patch: {
  owner?: string;
  preferences?: Record<string,unknown>;
  seed?: boolean;
  pins?: string[];
  choice?: 'auto' | 'later' | 'once';
  apiBase?: string;
  automatic?: boolean;
  telemetryEnabled?: boolean;
  lastTelemetryDate?: string;
}): Promise<SyncStateFile> {
  if (!isTauriRuntime) {
    const current = previewDefaultState();
    if (current.passport && patch.apiBase !== undefined) throw new Error('请先退出当前通行证');
    if (patch.owner !== undefined && patch.owner !== current.owner) throw new Error('Session changed');
    if (patch.choice) {
      try { localStorage.setItem(syncChoiceKey(current.apiBase, current.owner), patch.choice); }
      catch { /* memory-only preview */ }
    }
    const next: SyncStateFile = {
      ...current,
      apiBase:
        patch.apiBase !== undefined
          ? patch.apiBase.trim().replace(/\/+$/, '') || DEFAULT_API_BASE
          : current.apiBase,
      pins: patch.pins ?? current.pins,
      choices: patch.choice ? { ...current.choices, [current.owner]: patch.choice } : current.choices,
      automatic: patch.choice ? patch.choice === 'auto' : (patch.automatic ?? current.automatic),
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
  return saveSyncSession(
    {
      ...state.passport,
      nickname: data.nickname,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    },
    state.passport.refreshToken,
  );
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

export async function createPassport(nickname: string, email?: string): Promise<PassportMetadata & {
  cardSent: boolean;
  session: PassportSession;
  passportCode: string;
}> {
  if (!nickname.trim()) throw new Error('Nickname required');
  const current = await getSyncState();
  const { data } = await apiJson<PassportMetadata & {
    userId: string;
    nickname: string;
    passportCode: string;
    cardSent: boolean;
    accessToken: string;
    refreshToken: string;
  }>(current.apiBase, '/api/passport/create', {
    method: 'POST',
    body: {
      deviceId: current.deviceId,
      nickname: nickname.trim(),
      email: email?.trim() || undefined,
      platform: detectPlatform(),
    },
  });
  const session = {
    userId: data.userId,
    nickname: data.nickname,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    lastSyncAt: 0,
    profileUpdatedAt: 0,
  };
  const { passportCode, cardSent, createdAt, emailState, publicId } = data;
  return { session, passportCode, cardSent, createdAt, emailState, publicId };
}

/**
 * Request a recovery code for an existing email.
 *
 * Contract: POST /api/passport/recover
 *   body: { email }
 *   -> 2xx once the code has been mailed to the address (or silently when the
 *      address is unknown, to avoid account enumeration).
 */
export async function requestRecoverCode(email: string) {
  const current = await getSyncState();
  await apiJson(current.apiBase, '/api/passport/recover', {
    method: 'POST',
    body: { email },
  });
}

/**
 * Reissue a passport using the email + 6-digit recovery code. On success the
 * server invalidates the old private code and every older session; the caller
 * must persist the returned session and show the new passportCode once.
 *
 * Contract: POST /api/passport/recover/verify
 *   body: { email, code, deviceId, platform }
 *   -> { userId, nickname, passportCode, accessToken, refreshToken }
 */
export async function recoverPassport(email: string, code: string): Promise<{
  session: PassportSession;
  passportCode: string;
}> {
  const current = await getSyncState();
  const { data } = await apiJson<{
    userId: string;
    nickname: string;
    passportCode: string;
    accessToken: string;
    refreshToken: string;
  }>(current.apiBase, '/api/passport/recover/verify', {
    method: 'POST',
    body: {
      email: email.trim(),
      code: code.trim(),
      deviceId: current.deviceId,
      platform: detectPlatform(),
    },
  });
  return {
    passportCode: data.passportCode,
    session: {
      userId: data.userId,
      nickname: data.nickname,
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
      lastSyncAt: 0,
      profileUpdatedAt: 0,
    },
  };
}

export async function redeemPassport(passportCode: string): Promise<SyncStateFile> {
  const current = await getSyncState();
  const { data } = await apiJson<{
    userId: string;
    nickname: string;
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
    return saveSyncSession(
      { ...current.passport!, lastSyncAt: data.serverTime },
      current.passport!.refreshToken,
    );
  }
  return invoke<SyncStateFile>('run_sync');
}

export interface ManagedDevice {
  id: string;
  platform: string;
  last_sync_at: number;
}

export async function managePassport(action: string, passportCode: string, target?: string, otp?: string) {
  const { state, data } = await authedApiJson<{
    cardSent?: boolean;
    devices?: ManagedDevice[];
    signedOut?: boolean;
    passportCode?: string;
    accessToken?: string;
    refreshToken?: string;
  }>('/api/passport/manage', {
    method: 'POST',
    body: { action, passportCode, target, otp, confirmation: action === 'delete' ? target : undefined },
  });
  return { state, data };
}

export async function sendDailyTelemetryIfEnabled(settings: AppSettings, appVersion: string): Promise<void> {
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
