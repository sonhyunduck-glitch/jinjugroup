/**
 * 진주장례식장 앱 알림 (인앱 알림함 + 브라우저/모바일 푸시 알림 + 알림음)
 */

import { createId, getApprovalSummary, getAssigneeSummary, getVerificationSummary } from './taskLogic.js';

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
  kind = 'info',
  title,
  body,
  taskId = '',
  createdAt = new Date().toISOString(),
}) {
  return {
    id: createId('notif'),
    kind, // 'urgent' | 'approval' | 'comment' | 'info'
    title,
    body,
    taskId,
    read: false,
    createdAt,
  };
}

/**
 * 원격 데이터 동기화 시 이전 업무 목록과 새 업무 목록을 비교하여 알림 목록 생성
 */
export function diffTasksForNotifications(prevTasks = [], nextTasks = [], session = null) {
  const prevMap = new Map((prevTasks || []).map((t) => [t.id, t]));
  const myLabel = getActorLabel(session);
  const items = [];
  const nowIso = new Date().toISOString();

  for (const next of nextTasks || []) {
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

export function getBrowserNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission; // 'default' | 'granted' | 'denied'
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

export async function requestBrowserNotificationPermission() {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    if (window.Notification.requestPermission.length > 0) {
      return await new Promise((resolve) => {
        window.Notification.requestPermission((perm) => resolve(perm || getBrowserNotificationPermission()));
      });
    }
    const res = await window.Notification.requestPermission();
    return res || getBrowserNotificationPermission();
  } catch {
    return getBrowserNotificationPermission();
  }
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
