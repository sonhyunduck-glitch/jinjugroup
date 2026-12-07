/**
 * 통합 데이터 저장소 어댑터
 * 1) 자체 Node 서버 (/api/db -> data/db.json)
 * 2) 브라우저 로컬 저장소 (localStorage)
 * 3) 무료 클라우드: Supabase REST API
 * 4) 무료 클라우드: Google Sheets + Apps Script Web App
 */

import { ensureDefaultAccounts } from '../utils/auth.js';
import { createInitialData } from '../utils/seed.js';

const STORAGE_DATA_KEY = 'jinju_funeral_data_v1';
const STORAGE_CONFIG_KEY = 'jinju_funeral_storage_config_v1';
const STORAGE_PROFILE_KEY = 'jinju_funeral_profile_v1';
const STORAGE_SESSION_KEY = 'jinju_funeral_session_v1';
const STORAGE_AUTOLOGIN_KEY = 'jinju_funeral_autologin_v1';
const STORAGE_NOTIF_KEY = 'jinju_funeral_notifications_v1';
const STORAGE_NOTIF_PREFS_KEY = 'jinju_funeral_notif_prefs_v1';

export function getDefaultStorageConfig() {
  return {
    mode: 'supabase', // 'auto' | 'local' | 'supabase' | 'gsheets'
    supabaseUrl: 'https://zeewymnhmybqcjfkjwbn.supabase.co',
    supabaseAnonKey: 'sb_publishable_yprCPZmiwL9hX6jim4WgYw_dGCqCtw2',
    supabaseRowId: 'main',
    gsheetsWebAppUrl: '',
  };
}

export function loadStorageConfig() {
  const defaults = getDefaultStorageConfig();
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      supabaseUrl: parsed.supabaseUrl || defaults.supabaseUrl,
      supabaseAnonKey: parsed.supabaseAnonKey || defaults.supabaseAnonKey,
      mode: parsed.mode === 'auto' && !parsed.supabaseUrl ? defaults.mode : parsed.mode || defaults.mode,
    };
  } catch {
    return defaults;
  }
}

export function saveStorageConfig(cfg) {
  const merged = { ...getDefaultStorageConfig(), ...cfg };
  localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(merged));
  return merged;
}

export function loadCurrentProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILE_KEY);
    if (!raw) return { role: '', name: '' };
    return JSON.parse(raw);
  } catch {
    return { role: '', name: '' };
  }
}

export function saveCurrentProfile(profile) {
  localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(profile));
}

export function loadAutoLoginPref() {
  try {
    const raw = localStorage.getItem(STORAGE_AUTOLOGIN_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export function saveAutoLoginPref(enabled) {
  try {
    localStorage.setItem(STORAGE_AUTOLOGIN_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

export function loadSession() {
  try {
    const rawLocal = localStorage.getItem(STORAGE_SESSION_KEY);
    const rawSession = sessionStorage.getItem(STORAGE_SESSION_KEY);
    const raw = rawLocal || rawSession;
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.accountId
      ? { ...parsed, autoLogin: Boolean(rawLocal) }
      : null;
  } catch {
    return null;
  }
}

export function saveSession(account, { autoLogin = loadAutoLoginPref() } = {}) {
  if (!account) {
    clearSession();
    return;
  }
  const payload = JSON.stringify({
    accountId: account.id,
    username: account.username,
    role: account.role,
    name: account.name,
    department: account.department || '',
    isAdmin: Boolean(account.isAdmin),
    autoLogin: Boolean(autoLogin),
    loggedInAt: new Date().toISOString(),
  });
  localStorage.removeItem(STORAGE_SESSION_KEY);
  sessionStorage.removeItem(STORAGE_SESSION_KEY);
  if (autoLogin) {
    localStorage.setItem(STORAGE_SESSION_KEY, payload);
  } else {
    sessionStorage.setItem(STORAGE_SESSION_KEY, payload);
  }
}

export function clearSession() {
  localStorage.removeItem(STORAGE_SESSION_KEY);
  sessionStorage.removeItem(STORAGE_SESSION_KEY);
}

export function loadNotificationPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_NOTIF_PREFS_KEY);
    if (!raw) return { soundEnabled: true };
    return { soundEnabled: true, ...JSON.parse(raw) };
  } catch {
    return { soundEnabled: true };
  }
}

export function saveNotificationPrefs(prefs) {
  localStorage.setItem(STORAGE_NOTIF_PREFS_KEY, JSON.stringify({ soundEnabled: true, ...prefs }));
}

export function loadNotifications() {
  try {
    const raw = localStorage.getItem(STORAGE_NOTIF_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveNotifications(list) {
  const trimmed = (Array.isArray(list) ? list : []).slice(0, 50);
  localStorage.setItem(STORAGE_NOTIF_KEY, JSON.stringify(trimmed));
  return trimmed;
}

function readLocalData() {
  try {
    const raw = localStorage.getItem(STORAGE_DATA_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tasks)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalData(data) {
  localStorage.setItem(STORAGE_DATA_KEY, JSON.stringify(data));
}

async function detectServerApi() {
  try {
    if (typeof window === 'undefined' || window.location.protocol === 'file:') {
      return false;
    }
    const res = await fetch('/api/health', { method: 'GET', cache: 'no-store' });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return false;
    }
    const json = await res.json();
    return Boolean(json && json.ok);
  } catch {
    return false;
  }
}

function normalizeSupabaseBaseUrl(rawUrl) {
  return String(rawUrl || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1$/i, '');
}

function buildSupabaseHeaders(apiKey, extra = {}) {
  const cleanKey = String(apiKey || '').trim();
  const headers = {
    apikey: cleanKey,
    ...extra,
  };
  // Legacy JWT anon key(eyJ...)는 Bearer 인증 지원, 신규 sb_publishable_ 키는 apikey 헤더만 전송해야 401 방지
  if (cleanKey.split('.').length === 3) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

async function fetchSupabase(cfg) {
  const base = normalizeSupabaseBaseUrl(cfg.supabaseUrl);
  const rowId = encodeURIComponent(cfg.supabaseRowId || 'main');
  const url = `${base}/rest/v1/jinju_store?id=eq.${rowId}&select=payload`;
  const res = await fetch(url, {
    headers: buildSupabaseHeaders(cfg.supabaseAnonKey),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase 조회 실패 (${res.status}): ${text}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.payload) {
    return null;
  }
  return rows[0].payload;
}

async function saveSupabase(cfg, data) {
  const base = normalizeSupabaseBaseUrl(cfg.supabaseUrl);
  const rowId = cfg.supabaseRowId || 'main';
  const url = `${base}/rest/v1/jinju_store?on_conflict=id`;
  const res = await fetch(url, {
    method: 'POST',
    headers: buildSupabaseHeaders(cfg.supabaseAnonKey, {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates',
    }),
    body: JSON.stringify({
      id: rowId,
      payload: data,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase 저장 실패 (${res.status}): ${text}`);
  }
}

async function fetchGoogleSheets(cfg) {
  const url = cfg.gsheetsWebAppUrl.trim();
  const res = await fetch(`${url}?action=get&t=${Date.now()}`, {
    method: 'GET',
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Google Sheets 조회 실패 (${res.status})`);
  }
  const json = await res.json();
  if (json && json.data && Array.isArray(json.data.tasks)) {
    return json.data;
  }
  return null;
}

async function saveGoogleSheets(cfg, data) {
  const url = cfg.gsheetsWebAppUrl.trim();
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'save', data }),
  });
  if (!res.ok) {
    throw new Error(`Google Sheets 저장 실패 (${res.status})`);
  }
  const json = await res.json();
  if (json && json.ok === false) {
    throw new Error(json.error || 'Google Sheets 저장 오류');
  }
}

export class StorageAdapter {
  constructor() {
    this.config = loadStorageConfig();
    this.activeBackend = 'local'; // 'server' | 'local' | 'supabase' | 'gsheets'
    this.lastSyncError = '';
  }

  async init() {
    this.config = loadStorageConfig();
    this.lastSyncError = '';

    // 1. Supabase
    if (this.config.mode === 'supabase' && this.config.supabaseUrl && this.config.supabaseAnonKey) {
      try {
        let remote = await fetchSupabase(this.config);
        if (!remote) {
          let seedData = readLocalData();
          if (!seedData && (await detectServerApi())) {
            try {
              const srvRes = await fetch('/api/db', { cache: 'no-store' });
              if (srvRes.ok) seedData = ensureDefaultAccounts(await srvRes.json());
            } catch {
              // ignore
            }
          }
          remote = seedData || createInitialData();
          await saveSupabase(this.config, remote);
        }
        writeLocalData(remote);
        this.activeBackend = 'supabase';
        return remote;
      } catch (err) {
        this.lastSyncError = err.message;
      }
    }

    // 2. Google Sheets
    if (this.config.mode === 'gsheets' && this.config.gsheetsWebAppUrl) {
      try {
        let remote = await fetchGoogleSheets(this.config);
        if (!remote) {
          remote = readLocalData() || createInitialData();
          await saveGoogleSheets(this.config, remote);
        }
        writeLocalData(remote);
        this.activeBackend = 'gsheets';
        return remote;
      } catch (err) {
        this.lastSyncError = err.message;
      }
    }

    // 3. Auto -> Server API (또는 클라우드 연결 실패 시 자체 서버 폴백)
    if (this.config.mode !== 'local') {
      const hasServer = await detectServerApi();
      if (hasServer) {
        try {
          const res = await fetch('/api/db', { cache: 'no-store' });
          if (res.ok) {
            const serverData = ensureDefaultAccounts(await res.json());
            writeLocalData(serverData);
            this.activeBackend = 'server';
            return serverData;
          }
        } catch (err) {
          this.lastSyncError = err.message;
        }
      }
    }

    // 4. LocalStorage Fallback
    this.activeBackend = 'local';
    let local = readLocalData();
    if (!local) {
      local = createInitialData();
      writeLocalData(local);
    }
    return ensureDefaultAccounts(local);
  }

  async save(data) {
    const updatedAt = new Date().toISOString();
    const payload = {
      ...data,
      updatedAt,
    };
    writeLocalData(payload);
    this.lastSyncError = '';

    if (this.activeBackend === 'supabase' && this.config.supabaseUrl && this.config.supabaseAnonKey) {
      try {
        await saveSupabase(this.config, payload);
        return { ok: true, backend: 'supabase', updatedAt };
      } catch (err) {
        this.lastSyncError = err.message;
        return { ok: false, backend: 'local', error: err.message, updatedAt };
      }
    }

    if (this.activeBackend === 'gsheets' && this.config.gsheetsWebAppUrl) {
      try {
        await saveGoogleSheets(this.config, payload);
        return { ok: true, backend: 'gsheets', updatedAt };
      } catch (err) {
        this.lastSyncError = err.message;
        return { ok: false, backend: 'local', error: err.message, updatedAt };
      }
    }

    if (this.activeBackend === 'server') {
      try {
        const res = await fetch('/api/db', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`서버 저장 실패 (${res.status})`);
        return { ok: true, backend: 'server', updatedAt };
      } catch (err) {
        this.lastSyncError = err.message;
        return { ok: false, backend: 'local', error: err.message, updatedAt };
      }
    }

    return { ok: true, backend: 'local', updatedAt };
  }

  async fetchRemoteLatest() {
    if (this.activeBackend === 'supabase' && this.config.supabaseUrl && this.config.supabaseAnonKey) {
      const remote = await fetchSupabase(this.config);
      if (remote) {
        const normalized = ensureDefaultAccounts(remote);
        writeLocalData(normalized);
        return normalized;
      }
      return null;
    }
    if (this.activeBackend === 'gsheets' && this.config.gsheetsWebAppUrl) {
      const remote = await fetchGoogleSheets(this.config);
      if (remote) {
        const normalized = ensureDefaultAccounts(remote);
        writeLocalData(normalized);
        return normalized;
      }
      return null;
    }
    if (this.activeBackend === 'server') {
      const res = await fetch('/api/db', { cache: 'no-store' });
      if (!res.ok) return null;
      const serverData = ensureDefaultAccounts(await res.json());
      writeLocalData(serverData);
      return serverData;
    }
    return null;
  }

  async testConnection(testConfig) {
    if (testConfig.mode === 'supabase') {
      if (!testConfig.supabaseUrl || !testConfig.supabaseAnonKey) {
        throw new Error('Supabase URL과 Anon Key를 모두 입력해 주세요.');
      }
      await fetchSupabase(testConfig);
      return 'Supabase 연결에 성공했습니다.';
    }
    if (testConfig.mode === 'gsheets') {
      if (!testConfig.gsheetsWebAppUrl) {
        throw new Error('Google Apps Script 웹앱 URL을 입력해 주세요.');
      }
      await fetchGoogleSheets(testConfig);
      return 'Google Sheets 웹앱 연결에 성공했습니다.';
    }
    const hasServer = await detectServerApi();
    return hasServer
      ? '자체 서버(/api/db)와 정상 연결되어 있습니다.'
      : '현재 브라우저 로컬 저장소(localStorage) 모드로 동작합니다.';
  }

  getBackendLabel() {
    switch (this.activeBackend) {
      case 'supabase':
        return 'Supabase 클라우드 동기화';
      case 'gsheets':
        return 'Google Sheets 연동';
      case 'server':
        return '자체 서버 DB (PC·모바일 공유)';
      default:
        return '브라우저 로컬 저장소';
    }
  }
}
