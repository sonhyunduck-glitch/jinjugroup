/**
 * 진주장례식장 앱 알림 (인앱 알림함 + 브라우저/모바일 푸시 알림 + 알림음)
 */

import {
  COMMON_DEPARTMENT,
  canActorViewAllDepartments,
  canActorViewTask,
  createId,
  getApprovalSummary,
  getAssigneeSummary,
  getVerificationSummary,
} from './taskLogic.js';

function personMatchesSession(person, session) {
  if (!person || !session) return false;
  if (person.name && session.name && person.name === session.name) return true;
  if (!person.name && person.role && session.role && person.role === session.role) return true;
  return false;
}

function getActorLabel(session) {
  if (!session) return '';
  return `${session.role || ''} ${session.name || ''}`.trim();
}

export function createNotificationItem({
  id = createId('notif'),
  kind = 'info',
  title,
  body,
  taskId = '',
  sig = '',
  createdAt = new Date().toISOString(),
}) {
  return {
    id,
    kind, // 'urgent' | 'approval' | 'comment' | 'info'
    title,
    body,
    taskId,
    ...(sig ? { sig } : {}),
    read: false,
    createdAt,
  };
}

export function syncUnconfirmedNotification(notifications = [], unconfirmedTasks = []) {
  const list = Array.isArray(notifications) ? notifications : [];
  const rest = list.filter((n) => n && n.id !== 'unconfirmed_alert');
  if (!Array.isArray(unconfirmedTasks) || unconfirmedTasks.length === 0) {
    return {
      notifications: rest,
      changed: rest.length !== list.length,
      isNewOrUpdated: false,
      sig: '',
    };
  }

  const prev = list.find((n) => n && n.id === 'unconfirmed_alert');
  const sig = unconfirmedTasks.map((t) => t.id).sort().join(',');
  const top = unconfirmedTasks[0];
  const sampleTitles = unconfirmedTasks
    .slice(0, 2)
    .map((t) => String(t?.title || '업무').trim())
    .join(', ');
  const extraCount = unconfirmedTasks.length > 2 ? ` 외 ${unconfirmedTasks.length - 2}건` : '';
  const hasSameSig = Boolean(prev && prev.sig === sig);

  const item = {
    id: 'unconfirmed_alert',
    kind: unconfirmedTasks.some((t) => t?.priority === '긴급') ? 'urgent' : 'approval',
    title: `확인하지 않은 문서가 있습니다 (${unconfirmedTasks.length}건)`,
    body: `${sampleTitles}${extraCount} · 눌러서 바로 확인하세요.`,
    taskId: String(top?.id || ''),
    sig,
    read: hasSameSig ? Boolean(prev.read) : false,
    createdAt: hasSameSig
      ? prev.createdAt
      : top?.createdAt || top?.updatedAt || new Date().toISOString(),
  };

  return {
    notifications: [item, ...rest],
    changed: !hasSameSig || rest.length + 1 !== list.length,
    isNewOrUpdated: !hasSameSig,
    sig,
  };
}

/**
 * 원격 데이터 동기화 시 이전 업무 목록과 새 업무 목록을 비교하여 알림 목록 생성
 */
export function diffTasksForNotifications(prevTasks = [], nextTasks = [], session = null, data = null) {
  const prevMap = new Map((prevTasks || []).map((t) => [t.id, t]));
  const myLabel = getActorLabel(session);
  const items = [];
  const nowIso = new Date().toISOString();

  for (const next of nextTasks || []) {
    if (session && data && !canActorViewTask(next, session, data)) continue;
    const prev = prevMap.get(next.id);
    const isSelfUpdate = Boolean(myLabel && next.updatedBy === myLabel);

    if (!prev) {
      if (isSelfUpdate) continue;
      const sum = getApprovalSummary(next);
      const isMyTurn = sum.enabled && sum.currentStep && personMatchesSession(sum.currentStep, session);
      if (next.type === '긴급공지' || next.priority === '긴급') {
        items.push(
          createNotificationItem({
            kind: 'urgent',
            title: `[긴급] ${next.title}`,
            body: `${next.author?.role || ''} ${next.author?.name || ''} · ${next.location || next.category}`.trim(),
            taskId: next.id,
            createdAt: nowIso,
          })
        );
      } else if (isMyTurn) {
        items.push(
          createNotificationItem({
            kind: 'approval',
            title: `[결재 요청] ${next.title}`,
            body: `${sum.currentStep.stepLabel} 차례입니다. (${next.author?.role || ''} ${next.author?.name || ''})`,
            taskId: next.id,
            createdAt: nowIso,
          })
        );
      } else {
        items.push(
          createNotificationItem({
            kind: 'info',
            title: `[${next.type || '업무공유'}] ${next.title}`,
            body: `${next.author?.role || ''} ${next.author?.name || ''}님이 등록했습니다.`,
            taskId: next.id,
            createdAt: nowIso,
          })
        );
      }
      continue;
    }

    if (isSelfUpdate) continue;

    // 1. 댓글 추가 감지
    const prevComments = prev.comments?.length || 0;
    const nextComments = next.comments?.length || 0;
    if (nextComments > prevComments) {
      const latest = next.comments[nextComments - 1];
      if (!personMatchesSession(latest, session)) {
        items.push(
          createNotificationItem({
            kind: 'comment',
            title: `[전달사항] ${next.title}`,
            body: `${latest.role || ''} ${latest.name || ''}: ${latest.text}`.trim(),
            taskId: next.id,
            createdAt: nowIso,
          })
        );
      }
    }

    // 2. 결재라인 상태 변화 감지
    const prevSum = getApprovalSummary(prev);
    const nextSum = getApprovalSummary(next);
    if (nextSum.enabled) {
      const statusChanged =
        prevSum.overallStatus !== nextSum.overallStatus ||
        prevSum.currentStepIndex !== nextSum.currentStepIndex;
      if (statusChanged) {
        if (nextSum.overallStatus === '최종승인') {
          items.push(
            createNotificationItem({
              kind: 'approval',
              title: `[최종승인] ${next.title}`,
              body: '지시사항 결재라인이 최종 승인되었습니다.',
              taskId: next.id,
              createdAt: nowIso,
            })
          );
        } else if (nextSum.overallStatus === '보류') {
          items.push(
            createNotificationItem({
              kind: 'urgent',
              title: `[결재 보류] ${next.title}`,
              body: nextSum.currentStep?.comment
                ? `보류 사유: ${nextSum.currentStep.comment}`
                : '결재가 보류되었습니다.',
              taskId: next.id,
              createdAt: nowIso,
            })
          );
        } else if (nextSum.currentStep && personMatchesSession(nextSum.currentStep, session)) {
          items.push(
            createNotificationItem({
              kind: 'approval',
              title: `[결재 차례] ${next.title}`,
              body: `${nextSum.currentStep.stepLabel} 승인을 진행해 주세요.`,
              taskId: next.id,
              createdAt: nowIso,
            })
          );
        }
      }
    }

    // 3. 담당자 확인 감지
    const prevA = getAssigneeSummary(prev);
    const nextA = getAssigneeSummary(next);
    if (nextA.confirmedCount > prevA.confirmedCount) {
      items.push(
        createNotificationItem({
          kind: 'info',
          title: `[담당자 확인 ${nextA.confirmedCount}/${nextA.total}] ${next.title}`,
          body: `${next.updatedBy || '담당자'} 확인 완료`,
          taskId: next.id,
          createdAt: nowIso,
        })
      );
    }

    // 4. 확인자 개별/전체 확인 완료
    const prevV = getVerificationSummary(prev);
    const nextV = getVerificationSummary(next);
    if (nextV.confirmedCount > prevV.confirmedCount) {
      items.push(
        createNotificationItem({
          kind: 'info',
          title: `[확인완료 ${nextV.confirmedCount}/${nextV.total}] ${next.title}`,
          body: `${next.updatedBy || next.verifierActedBy || '확인자'} 확인`,
          taskId: next.id,
          createdAt: nowIso,
        })
      );
    } else if (!prev.verifierConfirmed && next.verifierConfirmed) {
      items.push(
        createNotificationItem({
          kind: 'info',
          title: `[확인완료] ${next.title}`,
          body: `${next.verifierActedBy || `${next.verifier?.role || ''} ${next.verifier?.name || ''}`.trim()} 확인`,
          taskId: next.id,
          createdAt: nowIso,
        })
      );
    }
  }

  return items;
}

export function isCapacitorNative() {
  return Boolean(typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.());
}

export function getCapacitorPushPlugin() {
  if (!isCapacitorNative()) return null;
  return window.Capacitor?.Plugins?.PushNotifications || null;
}

export function getCapacitorAppPlugin() {
  if (!isCapacitorNative()) return null;
  return window.Capacitor?.Plugins?.App || null;
}

export function getBrowserNotificationPermission() {
  if (isCapacitorNative()) {
    return 'default';
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission; // 'default' | 'granted' | 'denied'
}

function mapNativePermState(receive) {
  if (receive === 'granted') return 'granted';
  if (receive === 'denied') return 'denied';
  return 'default';
}

export async function getNativeNotificationPermission() {
  const plugin = getCapacitorPushPlugin();
  if (!plugin) return getBrowserNotificationPermission();
  try {
    const res = await plugin.checkPermissions();
    return mapNativePermState(res?.receive);
  } catch {
    return 'default';
  }
}

export function getMobileNotificationContext() {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return { isIos: false, isInAppBrowser: false, isStandalone: false };
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isInAppBrowser = /KAKAOTALK|NAVER|Line\/|Instagram|FBAN|FBAV|wv\)/i.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true;
  return { isIos, isInAppBrowser, isStandalone };
}

export async function requestBrowserNotificationPermissionDetailed({ timeoutMs = 2500, onSettled } = {}) {
  const pushPlugin = getCapacitorPushPlugin();
  if (pushPlugin) {
    try {
      const current = await pushPlugin.checkPermissions();
      let finalPerm = mapNativePermState(current?.receive);
      if (finalPerm !== 'granted') {
        const req = await pushPlugin.requestPermissions();
        finalPerm = mapNativePermState(req?.receive);
      }
      if (typeof onSettled === 'function') onSettled(finalPerm);
      return { permission: finalPerm, timedOut: false };
    } catch {
      const fallback = await getNativeNotificationPermission();
      if (typeof onSettled === 'function') onSettled(fallback);
      return { permission: fallback, timedOut: false };
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    const res = { permission: 'unsupported', timedOut: false };
    if (typeof onSettled === 'function') onSettled(res.permission);
    return res;
  }

  const current = getBrowserNotificationPermission();
  if (current === 'granted') {
    const res = { permission: 'granted', timedOut: false };
    if (typeof onSettled === 'function') onSettled(res.permission);
    return res;
  }

  return await new Promise((resolve) => {
    let resolved = false;
    let settled = false;
    let timer = null;

    const resolveOnce = (permission, timedOut) => {
      if (resolved) return;
      resolved = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve({
        permission: permission || getBrowserNotificationPermission(),
        timedOut,
      });
    };

    const handleNativeResult = (perm) => {
      const finalPerm = perm || getBrowserNotificationPermission();
      if (!settled) {
        settled = true;
        if (typeof onSettled === 'function') {
          try {
            onSettled(finalPerm);
          } catch {
            // Ignore UI callback error
          }
        }
      }
      resolveOnce(finalPerm, false);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        resolveOnce(getBrowserNotificationPermission(), true);
      }, timeoutMs);
    }

    try {
      const maybePromise = window.Notification.requestPermission((cbPerm) => {
        handleNativeResult(cbPerm);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          (resPerm) => handleNativeResult(resPerm),
          () => handleNativeResult(getBrowserNotificationPermission())
        );
      }
    } catch {
      try {
        const res = window.Notification.requestPermission();
        if (res && typeof res.then === 'function') {
          res.then(
            (resPerm) => handleNativeResult(resPerm),
            () => handleNativeResult(getBrowserNotificationPermission())
          );
        } else {
          handleNativeResult(res);
        }
      } catch {
        handleNativeResult(getBrowserNotificationPermission());
      }
    }
  });
}

export async function requestBrowserNotificationPermission(options) {
  const { permission } = await requestBrowserNotificationPermissionDetailed(options);
  return permission;
}

export async function showSystemNotification({ title, body, tag = 'jinju-workshare', taskId = '' }) {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (window.Notification.permission !== 'granted') return false;

  const options = {
    body: body || '',
    icon: './assets/icon-192.png',
    badge: './assets/icon-192.png',
    tag,
    renotify: true,
    silent: false,
    vibrate: [200, 100, 200],
    data: { taskId },
  };

  try {
    if ('serviceWorker' in navigator) {
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg && navigator.serviceWorker.ready) {
        reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((resolve) => setTimeout(() => resolve(null), 800)),
        ]);
      }
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fallback to window.Notification
  }

  try {
    const n = new window.Notification(title, options);
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

let sharedAudioCtx = null;

function getSharedAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export async function unlockNotificationAudio() {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    // iOS/Android Web Audio unlock via 1-sample silent buffer inside user gesture
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export const VAPID_PUBLIC_KEY =
  'BC4gXOIpMmcvC8sSB7EFjt6YRVKGK8zB79OrgsjnblU7nnLQ8KomLJ4ZwRMdQr9BWDylMaUffyHSXqoW-anJ8n8';

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function getPushHeaders(storageConfig) {
  const cleanKey = String(storageConfig?.supabaseAnonKey || '').trim();
  const headers = {
    'Content-Type': 'application/json',
    apikey: cleanKey,
  };
  if (cleanKey && cleanKey.split('.').length === 3) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

function canUseSupabasePush(storageConfig) {
  return Boolean(
    storageConfig?.mode === 'supabase' &&
      String(storageConfig?.supabaseUrl || '').trim() &&
      String(storageConfig?.supabaseAnonKey || '').trim()
  );
}

export async function getCurrentPushSubscription() {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeDeviceToWebPush(storageConfig, session) {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    getBrowserNotificationPermission() !== 'granted' ||
    !session?.name ||
    !canUseSupabasePush(storageConfig)
  ) {
    return { ok: false, reason: 'unavailable', endpoint: '' };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }

    const subJson = typeof subscription.toJSON === 'function' ? subscription.toJSON() : {};
    const endpoint = String(subscription.endpoint || subJson.endpoint || '').trim();
    const p256dh = String(subJson.keys?.p256dh || '').trim();
    const auth = String(subJson.keys?.auth || '').trim();
    if (!endpoint || !p256dh || !auth) {
      return { ok: false, reason: 'invalid_subscription', endpoint: '' };
    }

    const baseUrl = String(storageConfig.supabaseUrl).replace(/\/+$/, '');
    const res = await fetch(
      `${baseUrl}/rest/v1/jinju_push_subscriptions?on_conflict=endpoint`,
      {
        method: 'POST',
        headers: {
          ...getPushHeaders(storageConfig),
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          endpoint,
          account_id: String(session.accountId || session.id || ''),
          username: String(session.username || ''),
          role: String(session.role || ''),
          name: String(session.name || ''),
          subscription: {
            endpoint,
            keys: { p256dh, auth },
          },
          user_agent: String(navigator.userAgent || '').slice(0, 300),
          updated_at: new Date().toISOString(),
        }),
      }
    );

    if (!res.ok) {
      return { ok: false, reason: `http_${res.status}`, endpoint };
    }
    return { ok: true, endpoint };
  } catch (error) {
    return { ok: false, reason: error?.message || 'subscribe_failed', endpoint: '' };
  }
}

export async function saveFcmTokenToSupabase(storageConfig, session, token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || !session?.name || !canUseSupabasePush(storageConfig)) {
    return { ok: false, reason: 'unavailable', endpoint: '' };
  }
  const endpoint = `fcm:${cleanToken}`;
  try {
    const baseUrl = String(storageConfig.supabaseUrl).replace(/\/+$/, '');
    const res = await fetch(
      `${baseUrl}/rest/v1/jinju_push_subscriptions?on_conflict=endpoint`,
      {
        method: 'POST',
        headers: {
          ...getPushHeaders(storageConfig),
          Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify({
          endpoint,
          account_id: String(session.accountId || session.id || ''),
          username: String(session.username || ''),
          role: String(session.role || ''),
          name: String(session.name || ''),
          subscription: {
            platform: 'android-fcm',
            token: cleanToken,
          },
          user_agent: `Capacitor-Android ${String(navigator.userAgent || '').slice(0, 240)}`,
          updated_at: new Date().toISOString(),
        }),
      }
    );
    if (!res.ok) {
      return { ok: false, reason: `http_${res.status}`, endpoint };
    }
    return { ok: true, endpoint };
  } catch (error) {
    return { ok: false, reason: error?.message || 'save_fcm_failed', endpoint: '' };
  }
}

let nativeListenersRegistered = false;

export async function initCapacitorPush({
  onToken,
  onError,
  onForegroundNotification,
  onNotificationTap,
} = {}) {
  const plugin = getCapacitorPushPlugin();
  if (!plugin) return false;

  try {
    await plugin.createChannel?.({
      id: 'jinju_urgent_alerts',
      name: '진주업무공유 실시간 알림',
      description: '긴급 업무, 결재 차례, 전달사항 알림 (소리·진동)',
      importance: 5,
      visibility: 1,
      vibration: true,
    });
  } catch {
    // Channel may already exist or be created natively in MainActivity
  }

  if (!nativeListenersRegistered) {
    nativeListenersRegistered = true;
    await plugin.addListener('registration', (tokenObj) => {
      if (typeof onToken === 'function' && tokenObj?.value) {
        onToken(String(tokenObj.value));
      }
    });
    await plugin.addListener('registrationError', (err) => {
      if (typeof onError === 'function') {
        onError(err?.error || 'FCM 등록 실패 (google-services.json 확인 필요)');
      }
    });
    await plugin.addListener('pushNotificationReceived', (notification) => {
      if (typeof onForegroundNotification === 'function') {
        onForegroundNotification(notification);
      }
    });
    await plugin.addListener('pushNotificationActionPerformed', (action) => {
      if (typeof onNotificationTap === 'function') {
        onNotificationTap(action);
      }
    });
  }

  return true;
}

export async function registerNativePushToken() {
  const plugin = getCapacitorPushPlugin();
  if (!plugin) return false;
  try {
    await plugin.register();
    return true;
  } catch {
    return false;
  }
}

export async function unsubscribeDeviceFromWebPush(storageConfig, currentEndpoint = '') {
  try {
    const pushPlugin = getCapacitorPushPlugin();
    if (pushPlugin) {
      await pushPlugin.unregister?.().catch(() => {});
      const fcmEndpoint = String(currentEndpoint || '').trim();
      if (fcmEndpoint && canUseSupabasePush(storageConfig)) {
        const baseUrl = String(storageConfig.supabaseUrl).replace(/\/+$/, '');
        await fetch(
          `${baseUrl}/rest/v1/jinju_push_subscriptions?endpoint=eq.${encodeURIComponent(fcmEndpoint)}`,
          {
            method: 'DELETE',
            headers: getPushHeaders(storageConfig),
          }
        ).catch(() => {});
      }
      return true;
    }

    const subscription = await getCurrentPushSubscription();
    const endpoint = String(subscription?.endpoint || currentEndpoint || '').trim();
    if (subscription) {
      await subscription.unsubscribe().catch(() => {});
    }
    if (endpoint && canUseSupabasePush(storageConfig)) {
      const baseUrl = String(storageConfig.supabaseUrl).replace(/\/+$/, '');
      await fetch(
        `${baseUrl}/rest/v1/jinju_push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`,
        {
          method: 'DELETE',
          headers: getPushHeaders(storageConfig),
        }
      ).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export async function sendRemoteWebPush(storageConfig, payload) {
  if (!canUseSupabasePush(storageConfig) || !payload) {
    return { ok: false, skipped: true };
  }
  try {
    const baseUrl = String(storageConfig.supabaseUrl).replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/functions/v1/send-push`, {
      method: 'POST',
      headers: getPushHeaders(storageConfig),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = await res.json().catch(() => ({}));
    return { ok: true, ...data };
  } catch (error) {
    return { ok: false, reason: error?.message || 'send_push_failed' };
  }
}

export function buildPushEventForTaskAction(actionKind, task, actor, extra = {}) {
  if (!task || !actionKind) return null;
  const actorName = String(actor?.name || '').trim();
  const actorRole = String(actor?.role || '').trim();
  const senderAccountId = String(actor?.accountId || actor?.id || '').trim();
  const senderEndpoint = String(extra?.senderEndpoint || '').trim();
  const authorPerson = task.author?.name
    ? { role: String(task.author.role || '').trim(), name: String(task.author.name).trim() }
    : task.owner
      ? { role: '', name: String(task.owner).trim() }
      : null;
  const baseUrl = './';
  const taskId = String(task.id || '').trim();
  const titleText = String(task.title || '업무').trim();

  const isSameAsActor = (person) => {
    const pName = String(person?.name || '').trim();
    const pRole = String(person?.role || '').trim();
    if (!pName || !actorName || pName !== actorName) return false;
    return !pRole || !actorRole || pRole === actorRole;
  };

  const collectTargets = (peopleList) => {
    const map = new Map();
    for (const p of peopleList) {
      const name = String(p?.name || '').trim();
      const role = String(p?.role || '').trim();
      if (!name || isSameAsActor({ role, name })) continue;
      const key = `${role}|${name}`;
      if (!map.has(key)) {
        map.set(key, { role, name });
      }
    }
    return Array.from(map.values());
  };

  if (actionKind === 'create') {
    const isUrgent = task.priority === '긴급';
    const approval = getApprovalSummary(task);
    const assigneeSummary = getAssigneeSummary(task);
    const verification = getVerificationSummary(task);
    const rawTargets = [];

    if (isUrgent && extra?.data) {
      const candidates = [
        ...(Array.isArray(extra.data.accounts) ? extra.data.accounts.filter((a) => a.active !== false) : []),
        ...(Array.isArray(extra.data.staffRoster) ? extra.data.staffRoster : []),
      ];
      for (const p of candidates) {
        if (canActorViewAllDepartments(p, extra.data)) {
          rawTargets.push({ role: p.role, name: p.name });
        }
      }
      if (
        (approval.overallStatus === '결재대기' || approval.overallStatus === '결재진행중') &&
        approval.currentStep?.name
      ) {
        rawTargets.push({ role: approval.currentStep.role, name: approval.currentStep.name });
      }
      assigneeSummary.assignees.forEach((a) => {
        if (a?.name) rawTargets.push({ role: a.role, name: a.name });
      });
      verification.verifiers.forEach((v) => {
        if (v?.name) rawTargets.push({ role: v.role, name: v.name });
      });
    } else if (!isUrgent) {
      if (
        (approval.overallStatus === '결재대기' || approval.overallStatus === '결재진행중') &&
        approval.currentStep?.name
      ) {
        rawTargets.push({ role: approval.currentStep.role, name: approval.currentStep.name });
      }
      assigneeSummary.assignees.forEach((a) => {
        if (a?.name) rawTargets.push({ role: a.role, name: a.name });
      });
      if (!approval.enabled) {
        verification.verifiers.forEach((v) => {
          if (v?.name) rawTargets.push({ role: v.role, name: v.name });
        });
      }
    }

    const broadcastExceptSender = isUrgent && !extra?.data;
    const targetPeople = broadcastExceptSender ? [] : collectTargets(rawTargets);
    if (!broadcastExceptSender && targetPeople.length === 0) return null;

    return {
      title: isUrgent ? `긴급 업무: ${titleText}` : `새 업무 등록: ${titleText}`,
      body: isUrgent
        ? `${actorName || '담당자'}님이 긴급 업무를 등록했습니다.`
        : `${actorName || '작성자'}님이 새 업무를 등록했습니다.`,
      taskId,
      url: baseUrl,
      tag: `task-create-${taskId}`,
      broadcastExceptSender,
      targetPeople,
      senderAccountId,
      senderEndpoint,
    };
  }

  if (actionKind === 'approve_step') {
    const approval = getApprovalSummary(task);
    const verification = getVerificationSummary(task);
    if (approval.overallStatus === '최종승인') {
      const targetPeople = collectTargets([
        authorPerson,
        ...verification.verifiers.map((v) => ({ role: v?.role, name: v?.name })),
      ]);
      if (targetPeople.length === 0) return null;
      return {
        title: `결재 완료: ${titleText}`,
        body: `${actorName}님의 승인으로 최종 결재가 완료되었습니다.`,
        taskId,
        url: baseUrl,
        tag: `task-approved-${taskId}`,
        targetPeople,
        senderAccountId,
        senderEndpoint,
      };
    }

    const nextStep =
      approval.overallStatus === '결재대기' || approval.overallStatus === '결재진행중'
        ? approval.currentStep
        : null;
    const targetPeople = collectTargets([nextStep]);
    if (targetPeople.length === 0) return null;
    return {
      title: `결재 차례: ${titleText}`,
      body: `${actorName}님이 승인하여 ${targetPeople[0].name}님 결재 차례입니다.`,
      taskId,
      url: baseUrl,
      tag: `task-turn-${taskId}-${targetPeople[0].name}`,
      targetPeople,
      senderAccountId,
      senderEndpoint,
    };
  }

  if (actionKind === 'hold_step') {
    const targetPeople = collectTargets([authorPerson]);
    if (targetPeople.length === 0) return null;
    return {
      title: `보류 알림: ${titleText}`,
      body: extra?.reason
        ? `${actorName}님이 보류했습니다: ${extra.reason}`
        : `${actorName}님이 결재를 보류했습니다.`,
      taskId,
      url: baseUrl,
      tag: `task-hold-${taskId}`,
      targetPeople,
      senderAccountId,
      senderEndpoint,
    };
  }

  if (actionKind === 'resubmit') {
    const approval = getApprovalSummary(task);
    const nextStep =
      approval.overallStatus === '결재대기' || approval.overallStatus === '결재진행중'
        ? approval.currentStep
        : null;
    const targetPeople = collectTargets([nextStep]);
    if (targetPeople.length === 0) return null;
    return {
      title: `재상신: ${titleText}`,
      body: `${actorName}님이 보완 후 다시 결재를 요청했습니다.`,
      taskId,
      url: baseUrl,
      tag: `task-resubmit-${taskId}-${targetPeople[0].name}`,
      targetPeople,
      senderAccountId,
      senderEndpoint,
    };
  }

  if (actionKind === 'comment') {
    const targetPeople = collectTargets([
      authorPerson,
      ...getAssigneeSummary(task).assignees,
      ...getVerificationSummary(task).verifiers,
      ...(Array.isArray(task.approvalLine) ? task.approvalLine : []),
    ]);
    if (targetPeople.length === 0) return null;
    const preview = String(extra?.commentText || '').trim().slice(0, 60);
    return {
      title: `새 댓글: ${titleText}`,
      body: preview ? `${actorName}: ${preview}` : `${actorName}님이 댓글을 남겼습니다.`,
      taskId,
      url: baseUrl,
      tag: `task-comment-${taskId}`,
      targetPeople,
      senderAccountId,
      senderEndpoint,
    };
  }

  if (actionKind === 'confirm') {
    const targetPeople = collectTargets([authorPerson]);
    if (targetPeople.length === 0) return null;
    return {
      title: `확인 완료: ${titleText}`,
      body: `${actorName}님이 확인을 완료했습니다.`,
      taskId,
      url: baseUrl,
      tag: `task-confirm-${taskId}`,
      targetPeople,
      senderAccountId,
      senderEndpoint,
    };
  }

  return null;
}

export async function playNotificationSound() {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const playTone = (freq, startOffset, duration) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.28, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration);
    };

    playTone(587.33, 0, 0.14); // D5
    playTone(880.0, 0.12, 0.16); // A5
    playTone(1174.66, 0.24, 0.24); // D6
  } catch {
    // Autoplay policy may block before first user interaction
  }
}
