/**
 * 진주장례식장 업무공유 & 지시사항 결재라인 애플리케이션 엔트리
 */

import {
  SNIPPETS,
  renderLoginScreen,
  renderNotificationsModal,
  renderPeopleButtonPicker,
  renderSettingsModal,
  renderTaskDetailModal,
  renderTaskFormModal,
  renderUnconfirmedTasksModal,
} from './components/modals.js';
import {
  renderApprovalQueueView,
  renderDailyView,
  renderFuneralStatusView,
  renderMonthlyView,
  renderYearlyView,
} from './components/views.js';
import {
  StorageAdapter,
  clearSession,
  loadAutoLoginPref,
  loadCurrentProfile,
  loadNotificationPrefs,
  loadNotifications,
  loadSession,
  loadStorageConfig,
  saveAutoLoginPref,
  saveCurrentProfile,
  saveNotificationPrefs,
  saveNotifications,
  saveSession,
  saveStorageConfig,
} from './storage/adapter.js';
import {
  authenticateAccount,
  changeOwnPassword,
  createAccount,
  deleteAccount,
  ensureDefaultAccounts,
  updateAccount,
} from './utils/auth.js';
import { addDaysISO, formatDateISO, parseDateISO } from './utils/date.js';
import { escapeHtml, icon } from './utils/dom.js';
import {
  buildFuneralSnapshotSignature,
  fetchFuneralStatus,
} from './utils/funeralStatus.js';
import {
  buildPushEventForTaskAction,
  createNotificationItem,
  diffTasksForNotifications,
  getBrowserNotificationPermission,
  getCapacitorAppPlugin,
  getMobileNotificationContext,
  getNativeNotificationPermission,
  initCapacitorPush,
  isCapacitorNative,
  playNotificationSound,
  registerNativePushToken,
  requestBrowserNotificationPermissionDetailed,
  saveFcmTokenToSupabase,
  sendRemoteWebPush,
  showSystemNotification,
  subscribeDeviceToWebPush,
  syncUnconfirmedNotification,
  unlockNotificationAudio,
  unsubscribeDeviceFromWebPush,
} from './utils/notifications.js';
import { createInitialData } from './utils/seed.js';
import {
  COMMON_DEPARTMENT,
  EXECUTIVE_DEPARTMENTS,
  TASK_STATUSES,
  addDepartment,
  addRole,
  addTaskTypeConfig,
  applyApprovalAction,
  buildApprovalStepsFromTemplate,
  buildDefaultApprovalLineForType,
  buildFuneralRoomPeopleDefaults,
  canActorDeleteComment,
  canActorDeleteTask,
  canActorEditTask,
  canActorMatchPerson,
  canActorViewAllDepartments,
  canActorViewTask,
  createId,
  deleteDepartment,
  deleteRole,
  deleteTaskTypeConfig,
  findStaffNameForRole,
  formatShareText,
  getApprovalSummary,
  getAssigneeSummary,
  getTaskTypeConfig,
  getUnconfirmedTasksForActor,
  getVerificationSummary,
  normalizeAssignees,
  normalizeDepartments,
  normalizePeopleList,
  normalizeRoles,
  normalizeTaskDepartment,
  normalizeTaskTypeConfigs,
  normalizeVerifiers,
  renameDepartment,
  renameRole,
  resolveActorDepartment,
  resubmitApprovalLine,
  sortApprovalStepsByRole,
  summarizePeopleList,
  toggleAssigneeConfirmation,
  togglePersonInList,
  toggleVerifierConfirmation,
  updateStaffMember,
  updateTaskTypeConfig,
} from './utils/taskLogic.js';

const storage = new StorageAdapter();
const todayISO = formatDateISO(new Date());
const initialDt = parseDateISO(todayISO);

const state = {
  view: 'daily', // 'daily' | 'monthly' | 'yearly' | 'approval'
  monthlySubMode: 'calendar', // 'calendar' | 'list'
  todayISO,
  selectedDate: todayISO,
  selectedYear: initialDt.getFullYear(),
  selectedMonth: initialDt.getMonth() + 1,
  filters: {
    search: '',
    department: '전체',
    type: '전체',
    category: '전체',
    status: '전체',
  },
  data: createInitialData(),
  session: null,
  autoLoginEnabled: loadAutoLoginPref(),
  loginError: '',
  currentProfile: loadCurrentProfile(),
  storageConfig: loadStorageConfig(),
  backendLabel: '로딩 중...',
  syncStatus: 'idle', // 'idle' | 'saving' | 'error'
  formDraft: null,
  stashedDraft: null,
  detailTaskId: null,
  settingsOpen: false,
  settingsTab: 'accounts',
  notificationsOpen: false,
  unconfirmedOpen: false,
  dismissedUnconfirmedIds: new Set(),
  notifications: loadNotifications(),
  notifPrefs: loadNotificationPrefs(),
  notifPermission: getBrowserNotificationPermission(),
  notifRequestNote: '',
  pushSubscribed: false,
  pushEndpoint: '',
  funeralStatus: {
    loading: false,
    error: '',
    needsEdgeDeploy: false,
    rooms: [],
    fetchedAt: '',
    signature: '',
  },
  editingRole: null,
  editingDepartment: null,
  editingStaffId: null,
  editingAccountId: null,
  pwaInstallPrompt: null,
  pwaInstalled:
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true),
  isIosBrowser:
    typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent || ''),
  toast: null,
};

let toastTimer = null;

function showToast(message, tone = 'info', { actionLabel = '', action = '', durationMs = 3000 } = {}) {
  state.toast = { message, tone, actionLabel, action };
  renderToast();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, durationMs);
}

function renderToast() {
  const host = document.getElementById('toast-container');
  if (!host) return;
  if (!state.toast) {
    host.innerHTML = '';
    return;
  }
  const hasAction = Boolean(state.toast.actionLabel && state.toast.action);
  host.innerHTML = `
    <div class="toast toast-${escapeHtml(state.toast.tone)} ${hasAction ? 'has-action' : ''}" role="status">
      <span class="toast-msg">${escapeHtml(state.toast.message)}</span>
      ${
        hasAction
          ? `<div class="toast-actions">
              <button type="button" class="toast-action-btn" data-action="${escapeHtml(state.toast.action)}">${escapeHtml(state.toast.actionLabel)}</button>
              <button type="button" class="toast-close-btn" data-action="dismiss-toast" aria-label="닫기">×</button>
            </div>`
          : ''
      }
    </div>
  `;
}

async function persistData(successMsg = '') {
  state.syncStatus = 'saving';
  updateSyncPill();
  const result = await storage.save(state.data);
  if (result.updatedAt) {
    state.data.updatedAt = result.updatedAt;
  }
  state.backendLabel = storage.getBackendLabel();
  if (result.ok) {
    state.syncStatus = 'idle';
    if (successMsg) showToast(successMsg, 'success');
  } else {
    state.syncStatus = 'error';
    showToast(`로컬에는 저장되었으나 원격 동기화 오류: ${result.error}`, 'error');
  }
  updateSyncPill();
}

function updateSyncPill() {
  const pill = document.getElementById('sync-status-pill');
  if (!pill) return;
  pill.className = `sync-pill ${state.syncStatus === 'error' ? 'is-error' : state.syncStatus === 'saving' ? 'is-saving' : ''}`;
  const label =
    state.syncStatus === 'saving'
      ? '저장 중...'
      : state.syncStatus === 'error'
        ? '동기화 확인 필요'
        : state.backendLabel;
  pill.innerHTML = `${icon('cloud', 'icon-sm')}<span>${escapeHtml(label)}</span>`;
}

function countPendingApprovals() {
  return (state.data.tasks || []).filter((t) => {
    if (state.session && !canActorViewTask(t, state.session, state.data)) return false;
    const s = getApprovalSummary(t);
    return s.enabled && (s.overallStatus === '결재대기' || s.overallStatus === '결재진행중');
  }).length;
}

function countUnreadNotifications() {
  return (state.notifications || []).filter((n) => !n.read).length;
}

function pushNotifications(newItems) {
  if (!Array.isArray(newItems) || newItems.length === 0) return;
  state.notifications = saveNotifications([...newItems, ...(state.notifications || [])]);

  if (state.notifPrefs?.soundEnabled !== false) {
    playNotificationSound();
    try {
      navigator.vibrate?.([180, 80, 180]);
    } catch {
      // ignore
    }
  }

  const top = newItems[0];
  showToast(`🔔 ${top.title}`, top.kind === 'urgent' ? 'error' : 'info');

  const perm = getBrowserNotificationPermission();
  state.notifPermission = perm;
  if (perm === 'granted') {
    showSystemNotification({
      title: top.title,
      body: top.body,
      tag: top.id,
      taskId: top.taskId,
    });
  }
}

function syncUnconfirmedAlerts({ showToastBox = false, triggerSystemNotif = false } = {}) {
  if (!state.session) return false;
  const unconfirmed = getUnconfirmedTasksForActor(
    state.data?.tasks || [],
    state.session,
    state.data
  );
  const synced = syncUnconfirmedNotification(state.notifications, unconfirmed);
  if (synced.changed) {
    state.notifications = saveNotifications(synced.notifications);
  }
  if (unconfirmed.length === 0) {
    state.unconfirmedOpen = false;
    return false;
  }

  const unseen = unconfirmed.filter((t) => t?.id && !state.dismissedUnconfirmedIds.has(t.id));
  if (showToastBox && unseen.length > 0) {
    for (const t of unconfirmed) {
      if (t?.id) state.dismissedUnconfirmedIds.add(t.id);
    }
    const isUrgent = unconfirmed.some((t) => t?.priority === '긴급');
    showToast(`확인하지 않은 문서가 ${unconfirmed.length}건 있습니다.`, isUrgent ? 'error' : 'info', {
      actionLabel: '확인하기',
      action: 'open-unconfirmed-modal',
      durationMs: 6500,
    });
    if (triggerSystemNotif && getBrowserNotificationPermission() === 'granted') {
      const top = unconfirmed[0];
      showSystemNotification({
        title: `확인하지 않은 문서가 있습니다 (${unconfirmed.length}건)`,
        body: `${top?.title || '업무'} 등 확인 체크가 필요합니다.`,
        tag: 'jinju-unconfirmed-alert',
        taskId: top?.id || '',
      });
    }
    return true;
  }
  return false;
}

function dismissCurrentUnconfirmedModal() {
  if (state.unconfirmedOpen && state.session) {
    const current = getUnconfirmedTasksForActor(
      state.data?.tasks || [],
      state.session,
      state.data
    );
    for (const t of current) {
      if (t?.id) state.dismissedUnconfirmedIds.add(t.id);
    }
  }
  state.unconfirmedOpen = false;
}

function maybeOpenUnconfirmedModal({ force = false } = {}) {
  if (!state.session) return false;
  const unconfirmed = getUnconfirmedTasksForActor(
    state.data?.tasks || [],
    state.session,
    state.data
  );
  if (unconfirmed.length === 0) {
    state.unconfirmedOpen = false;
    return false;
  }
  if (force) {
    state.unconfirmedOpen = true;
    return true;
  }
  return false;
}

function isUserEditingForm() {
  if (state.formDraft || state.settingsOpen) return true;
  if (typeof document === 'undefined') return false;
  const commentDraft = document.getElementById('comment-input')?.value?.trim();
  const approvalCommentDraft = document.getElementById('approval-comment-input')?.value?.trim();
  if (commentDraft || approvalCommentDraft) return true;
  const active = document.activeElement;
  const tag = active?.tagName;
  return Boolean(
    active &&
      (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') &&
      active.id !== 'filter-search'
  );
}

let pendingSwReload = false;
function flushPendingSwReloadIfIdle() {
  if (pendingSwReload && !isUserEditingForm() && typeof window !== 'undefined') {
    pendingSwReload = false;
    window.location.reload();
  }
}

let pollInFlight = false;
async function pollRemoteUpdates() {
  if (pollInFlight || !state.session || state.syncStatus === 'saving') return;
  if (isUserEditingForm()) return;

  pollInFlight = true;
  try {
    const remote = await storage.fetchRemoteLatest();
    if (!remote || !remote.updatedAt || remote.updatedAt === state.data.updatedAt) {
      return;
    }
    const prevTasks = state.data.tasks || [];
    const nextTasks = remote.tasks || [];
    const newNotifs = diffTasksForNotifications(prevTasks, nextTasks, state.session, remote);

    state.data = ensureDefaultAccounts(remote);
    state.data.roles = normalizeRoles(state.data);
    state.data.departments = normalizeDepartments(state.data);
    state.data.taskTypeConfigs = normalizeTaskTypeConfigs(state.data);

    // 현재 로그인 계정이 변경/중지되었는지 확인
    const matched = (state.data.accounts || []).find(
      (a) => a.id === state.session.accountId && a.active !== false
    );
    if (!matched) {
      clearSession();
      state.session = null;
      render();
      showToast('계정 상태가 변경되어 로그아웃되었습니다.', 'error');
      return;
    }
    state.session = {
      ...state.session,
      isAdmin: Boolean(matched.isAdmin),
      role: matched.role,
      name: matched.name,
      department: matched.department || '',
    };

    if (newNotifs.length > 0) {
      pushNotifications(newNotifs);
    }
    syncUnconfirmedAlerts({ showToastBox: true, triggerSystemNotif: false });
    render();
  } catch {
    // Silent retry on next poll interval
  } finally {
    pollInFlight = false;
  }
}

let latestNativeFcmToken = '';
let nativePushInitialized = false;

async function ensureNativePushInitialized() {
  if (!isCapacitorNative() || nativePushInitialized) return;
  nativePushInitialized = true;
  await initCapacitorPush({
    onToken: async (token) => {
      latestNativeFcmToken = token;
      if (!state.session) return;
      const res = await saveFcmTokenToSupabase(state.storageConfig, state.session, token);
      state.pushSubscribed = Boolean(res?.ok);
      state.pushEndpoint = res?.endpoint || `fcm:${token}`;
      if (res?.ok) {
        state.notifRequestNote = '';
      }
      if (!isUserEditingForm()) render();
    },
    onError: (msg) => {
      state.pushSubscribed = false;
      state.notifRequestNote = `FCM 푸시 등록 대기 중: Firebase google-services.json 설정이 필요합니다 (${msg})`;
      if (!isUserEditingForm()) render();
    },
    onForegroundNotification: (notif) => {
      const taskId = String(notif?.data?.taskId || '');
      const item = createNotificationItem({
        kind: notif?.title?.includes('긴급') ? 'urgent' : notif?.title?.includes('결재') ? 'approval' : 'info',
        title: notif?.title || '진주장례식장 업무공유',
        body: notif?.body || '새 알림이 도착했습니다.',
        taskId,
      });
      pushNotifications([item]);
      if (!isUserEditingForm()) {
        pollRemoteUpdates();
        render();
      }
    },
    onNotificationTap: async (action) => {
      const taskId = String(action?.notification?.data?.taskId || '');
      await pollRemoteUpdates();
      if (taskId && state.session && (state.data.tasks || []).some((t) => t.id === taskId)) {
        state.detailTaskId = taskId;
        state.notificationsOpen = false;
        render();
      }
    },
  });
}

async function refreshEffectiveNotifPermission() {
  const perm = isCapacitorNative()
    ? await getNativeNotificationPermission()
    : getBrowserNotificationPermission();
  state.notifPermission = perm;
  return perm;
}

async function syncDevicePushSubscription() {
  const perm = await refreshEffectiveNotifPermission();
  if (!state.session || perm !== 'granted') {
    state.pushSubscribed = false;
    state.pushEndpoint = '';
    return { ok: false, endpoint: '' };
  }

  if (isCapacitorNative()) {
    await ensureNativePushInitialized();
    if (latestNativeFcmToken) {
      const saved = await saveFcmTokenToSupabase(state.storageConfig, state.session, latestNativeFcmToken);
      state.pushSubscribed = Boolean(saved?.ok);
      state.pushEndpoint = saved?.endpoint || `fcm:${latestNativeFcmToken}`;
      if (!isUserEditingForm()) render();
      return saved;
    }
    await registerNativePushToken();
    return { ok: Boolean(state.pushSubscribed), endpoint: state.pushEndpoint };
  }

  const result = await subscribeDeviceToWebPush(state.storageConfig, state.session);
  const nextSub = Boolean(result?.ok && result?.endpoint);
  const nextEndpoint = result?.endpoint || '';
  const changed = state.pushSubscribed !== nextSub || state.pushEndpoint !== nextEndpoint;
  state.pushSubscribed = nextSub;
  state.pushEndpoint = nextEndpoint;
  if (changed && !isUserEditingForm()) render();
  return result;
}

function dispatchRemotePush(actionKind, task, extra = {}) {
  const payload = buildPushEventForTaskAction(
    actionKind,
    task,
    state.session || state.currentProfile,
    {
      ...extra,
      data: state.data,
      senderEndpoint: state.pushEndpoint,
    }
  );
  if (!payload) return;
  sendRemoteWebPush(state.storageConfig, payload).catch(() => {});
}

let funeralFetchInFlight = false;
async function loadFuneralStatus({ silent = false } = {}) {
  if (funeralFetchInFlight || !state.session) return;
  funeralFetchInFlight = true;
  const prevSig = state.funeralStatus.signature;
  const prevCount = (state.funeralStatus.rooms || []).length;

  if (!silent) {
    state.funeralStatus = { ...state.funeralStatus, loading: true, error: '' };
    if (state.view === 'funeral' && !isUserEditingForm()) render();
  }

  try {
    const res = await fetchFuneralStatus(state.storageConfig);
    if (res.ok) {
      const nextRooms = res.rooms || [];
      const nextSig = buildFuneralSnapshotSignature(nextRooms);
      const changed = Boolean(prevSig && prevSig !== nextSig);
      state.funeralStatus = {
        loading: false,
        error: '',
        needsEdgeDeploy: false,
        rooms: nextRooms,
        fetchedAt: res.fetchedAt || new Date().toISOString(),
        signature: nextSig,
      };
      if (changed) {
        showToast('상가현황이 새로 업데이트되었습니다.', 'info');
      }
      if (!isUserEditingForm() && (state.view === 'funeral' || prevCount !== nextRooms.length || !silent)) {
        render();
      }
    } else {
      state.funeralStatus = {
        ...state.funeralStatus,
        loading: false,
        needsEdgeDeploy: Boolean(res.needsEdgeDeploy),
        error: res.error || '상가현황을 불러오지 못했습니다.',
      };
      if (!isUserEditingForm() && (state.view === 'funeral' || !silent)) {
        render();
      }
    }
  } finally {
    funeralFetchInFlight = false;
  }
}

function render() {
  const app = document.getElementById('app');
  if (!app) return;

  if (state.formDraft && document.getElementById('task-form')) {
    syncDraftFromFormElement();
  }

  if (!state.session) {
    app.innerHTML = `
      ${renderLoginScreen(state)}
      ${renderSettingsModal(state)}
      <div id="toast-container" aria-live="polite"></div>
    `;
    renderToast();
    return;
  }

  const pendingApprovals = countPendingApprovals();
  const unreadNotifs = countUnreadNotifications();
  const funeralRoomCount = (state.funeralStatus?.rooms || []).length;
  const isAdmin = Boolean(state.session?.isAdmin);

  const prevDialog = app.querySelector('.modal-dialog[aria-labelledby]');
  const prevDialogId = prevDialog ? prevDialog.getAttribute('aria-labelledby') : null;
  const prevModalBody = prevDialog ? prevDialog.querySelector('.modal-body') : null;
  const prevModalScrollTop = prevModalBody ? prevModalBody.scrollTop : 0;
  const prevWindowScrollY = window.scrollY;

  let mainContent = '';
  if (state.view === 'daily') mainContent = renderDailyView(state);
  else if (state.view === 'monthly') mainContent = renderMonthlyView(state);
  else if (state.view === 'yearly') mainContent = renderYearlyView(state);
  else if (state.view === 'approval') mainContent = renderApprovalQueueView(state);
  else if (state.view === 'funeral') mainContent = renderFuneralStatusView(state);

  app.innerHTML = `
    <div class="app-shell">
      <div class="sticky-top-shell">
        <header class="top-header">
          <div class="brand-area">
            <div class="brand-mark" aria-hidden="true">
              <img class="brand-logo-img" src="./assets/jinju-logo.png?v=20261207b" alt="진주장례식장 로고" />
            </div>
            <div class="brand-text">
              <h1>진주장례식장</h1>
            </div>
          </div>

          <nav class="desktop-nav" aria-label="주 메뉴">
            <button type="button" class="nav-tab ${state.view === 'daily' ? 'active' : ''}" data-action="switch-view" data-view="daily">
              ${icon('calendar', 'icon-sm')}<span>일간 관리</span>
            </button>
            <button type="button" class="nav-tab ${state.view === 'monthly' ? 'active' : ''}" data-action="switch-view" data-view="monthly">
              ${icon('grid', 'icon-sm')}<span>월간 관리</span>
            </button>
            <button type="button" class="nav-tab ${state.view === 'yearly' ? 'active' : ''}" data-action="switch-view" data-view="yearly">
              ${icon('barChart', 'icon-sm')}<span>연간 관리</span>
            </button>
            <button type="button" class="nav-tab ${state.view === 'approval' ? 'active' : ''}" data-action="switch-view" data-view="approval">
              ${icon('checkSquare', 'icon-sm')}<span>지시·결재함</span>
              ${pendingApprovals > 0 ? `<em class="nav-badge">${pendingApprovals}</em>` : ''}
            </button>
            <button type="button" class="nav-tab ${state.view === 'funeral' ? 'active' : ''}" data-action="switch-view" data-view="funeral">
              ${icon('building', 'icon-sm')}<span>상가현황</span>
              ${funeralRoomCount > 0 ? `<em class="nav-badge nav-badge-info">${funeralRoomCount}</em>` : ''}
            </button>
          </nav>

          <div class="header-actions">
            ${
              state.pwaInstallPrompt && !state.pwaInstalled
                ? `<button type="button" class="header-install-btn" data-action="install-pwa" title="홈 화면에 앱 설치">앱 설치</button>`
                : ''
            }
            <button type="button" class="icon-btn bell-btn" data-action="open-notifications" aria-label="앱 알림함" title="앱 알림함">
              ${icon('bell', 'icon-sm')}
              ${unreadNotifs > 0 ? `<em class="bell-badge">${unreadNotifs > 9 ? '9+' : unreadNotifs}</em>` : ''}
            </button>
            ${
              isAdmin
                ? `<button type="button" class="header-manage-btn" data-action="open-settings" data-tab="accounts" title="계정·직책·직원 관리">
                    <span>계정·직원</span>
                  </button>`
                : ''
            }
            <button type="button" class="profile-pill" data-action="open-settings" data-tab="profile" title="내 정보 및 비밀번호 변경">
              ${icon('user', 'icon-sm')}
              <span>${escapeHtml(`${state.currentProfile.role || ''} ${state.currentProfile.name || ''}`.trim() || state.session.username)}</span>
            </button>
            <button type="button" class="icon-btn" data-action="open-settings" data-tab="${isAdmin ? 'accounts' : 'profile'}" aria-label="설정">
              ${icon('settings', 'icon-sm')}
            </button>
          </div>
        </header>

        <nav class="mobile-top-nav" aria-label="모바일 주 메뉴">
          <button type="button" class="mtop-btn ${state.view === 'daily' ? 'active' : ''}" data-action="switch-view" data-view="daily">
            ${icon('calendar', 'icon-sm')}<span>일간</span>
          </button>
          <button type="button" class="mtop-btn ${state.view === 'monthly' ? 'active' : ''}" data-action="switch-view" data-view="monthly">
            ${icon('grid', 'icon-sm')}<span>월간</span>
          </button>
          <button type="button" class="mtop-btn ${state.view === 'yearly' ? 'active' : ''}" data-action="switch-view" data-view="yearly">
            ${icon('barChart', 'icon-sm')}<span>연간</span>
          </button>
          <button type="button" class="mtop-btn ${state.view === 'approval' ? 'active' : ''}" data-action="switch-view" data-view="approval">
            ${icon('checkSquare', 'icon-sm')}
            <span class="mtop-text-row">
              <span>결재함</span>
              ${pendingApprovals > 0 ? `<em class="mnav-badge">${pendingApprovals}</em>` : ''}
            </span>
          </button>
          <button type="button" class="mtop-btn ${state.view === 'funeral' ? 'active' : ''}" data-action="switch-view" data-view="funeral">
            ${icon('building', 'icon-sm')}
            <span class="mtop-text-row">
              <span>상가현황</span>
              ${funeralRoomCount > 0 ? `<em class="mnav-badge mnav-badge-info">${funeralRoomCount}</em>` : ''}
            </span>
          </button>
          <button type="button" class="mtop-btn mtop-add" data-action="open-create" data-date="${escapeHtml(state.selectedDate)}" aria-label="새 업무 등록">
            ${icon('plus', 'icon-sm')}<span>등록</span>
          </button>
        </nav>
      </div>

      <main class="main-container">
        ${mainContent}
      </main>
    </div>

    ${renderTaskFormModal(state)}
    ${renderTaskDetailModal(state)}
    ${renderSettingsModal(state)}
    ${renderNotificationsModal(state)}
    ${renderUnconfirmedTasksModal(state)}
    <div id="toast-container" aria-live="polite"></div>
  `;

  updateSyncPill();
  renderToast();

  if (prevDialogId) {
    const nextDialog = app.querySelector(`.modal-dialog[aria-labelledby="${prevDialogId}"]`);
    const nextModalBody = nextDialog ? nextDialog.querySelector('.modal-body') : null;
    if (nextModalBody && prevModalScrollTop > 0) {
      nextModalBody.scrollTop = prevModalScrollTop;
    }
  } else if (prevWindowScrollY > 0) {
    window.scrollTo(0, prevWindowScrollY);
  }
}

function rerenderPeoplePicker(fieldKey) {
  const wrap = document.getElementById(`picker-wrap-${fieldKey}`);
  if (!wrap || !state.formDraft) {
    render();
    return;
  }
  const modalBody = wrap.closest('.modal-body');
  const savedScrollTop = modalBody ? modalBody.scrollTop : 0;
  const wasDetailsOpen = Boolean(wrap.querySelector('.manual-person-details')?.open);
  const title = fieldKey === 'assignees' ? '담당자 (수행자)' : '확인자 *';

  wrap.outerHTML = renderPeopleButtonPicker({
    fieldKey,
    title,
    selectedList: state.formDraft[fieldKey],
    roster: state.data.staffRoster || [],
    roles: normalizeRoles(state.data),
    departments: normalizeDepartments(state.data),
    selectedDepartment: state.formDraft.department || COMMON_DEPARTMENT,
    excludePerson: fieldKey === 'assignees' ? state.formDraft.author : null,
  });

  const nextWrap = document.getElementById(`picker-wrap-${fieldKey}`);
  if (nextWrap && wasDetailsOpen) {
    const det = nextWrap.querySelector('.manual-person-details');
    if (det) det.open = true;
  }
  if (modalBody) {
    modalBody.scrollTop = savedScrollTop;
  }
}

function makeEmptyDraft({ date, type = '업무공유' } = {}) {
  const typeConfig = getTaskTypeConfig(state.data, type);
  const useApprovalLine = typeConfig.approvalPolicy === 'required';
  const roles = normalizeRoles(state.data);
  const defaultRole = roles[0] || '담당자';
  const actorDept = resolveActorDepartment(state.session, state.data);
  const defaultDepartment =
    actorDept &&
    !canActorViewAllDepartments(state.session, state.data) &&
    !EXECUTIVE_DEPARTMENTS.includes(actorDept)
      ? actorDept
      : COMMON_DEPARTMENT;
  return {
    id: null,
    date: date || state.selectedDate,
    title: '',
    type,
    department: defaultDepartment,
    category: '빈소·의전',
    priority: type === '지시사항' ? '높음' : '보통',
    status: '대기',
    location: '',
    content: '',
    author: {
      accountId: state.session?.accountId || '',
      username: state.session?.username || '',
      role: state.session?.role || state.currentProfile.role || defaultRole,
      name: state.session?.name || state.currentProfile.name || state.session?.username || '',
    },
    assignees: [],
    verifiers: [],
    assignee: { role: '', name: '' },
    verifier: { role: '', name: '' },
    useApprovalLine,
    _approvalAutoApplied: useApprovalLine,
    approvalLine: useApprovalLine
      ? buildDefaultApprovalLineForType(state.data, type)
      : [],
  };
}

function findDefaultNameByRole(role) {
  return findStaffNameForRole(state.data, role);
}

function syncDraftFromFormElement() {
  const form = document.getElementById('task-form');
  if (!form || !state.formDraft) return;
  const fd = new FormData(form);
  state.formDraft.date = String(fd.get('date') || state.selectedDate);
  state.formDraft.type = String(fd.get('type') || '업무공유');
  state.formDraft.department = normalizeTaskDepartment(fd.get('department'));
  state.formDraft.category = String(fd.get('category') || '빈소·의전');
  state.formDraft.priority = String(fd.get('priority') || '보통');
  state.formDraft.status = String(fd.get('status') || '대기');
  state.formDraft.title = String(fd.get('title') || '');
  state.formDraft.location = String(fd.get('location') || '');
  state.formDraft.content = String(fd.get('content') || '');

  const rows = form.querySelectorAll('.approval-editor-row');
  rows.forEach((row) => {
    const idx = Number(row.dataset.stepIdx);
    if (!Number.isNaN(idx) && state.formDraft.approvalLine[idx]) {
      state.formDraft.approvalLine[idx].stepLabel = row.querySelector('[data-step-field="stepLabel"]')?.value || '';
      const staffSelect = row.querySelector('[data-step-field="staff"]');
      if (staffSelect) {
        const val = staffSelect.value || '';
        if (val.startsWith('__custom__:')) {
          const [cRole, cName] = val.slice('__custom__:'.length).split('|');
          state.formDraft.approvalLine[idx].role = cRole || '';
          state.formDraft.approvalLine[idx].name = cName || '';
        } else {
          const [sRole, sName] = val.split('|');
          state.formDraft.approvalLine[idx].role = sRole || '';
          state.formDraft.approvalLine[idx].name = sName || '';
        }
      } else {
        state.formDraft.approvalLine[idx].role = row.querySelector('[data-step-field="role"]')?.value || '';
        state.formDraft.approvalLine[idx].name = row.querySelector('[data-step-field="name"]')?.value || '';
      }
    }
  });
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(successMsg, 'success');
  }
}

function scrollToFocusedMonthDay(dateStr, { smooth = true } = {}) {
  if (!dateStr || typeof document === 'undefined') return;
  requestAnimationFrame(() => {
    const el = document.getElementById(`month-day-${dateStr}`);
    if (el) {
      el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
      try {
        el.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
  });
}

function resolveMonthFocusDate(year, month) {
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  if (state.todayISO && state.todayISO.startsWith(prefix)) {
    return state.todayISO;
  }
  return `${prefix}-01`;
}

function handleClick(e) {
  const target = e.target.closest('[data-action]');
  if (!target) return;

  // backdrop 직접 클릭일 때만 모달 닫기
  if (target.classList.contains('modal-backdrop') && e.target !== target) {
    return;
  }

  const action = target.dataset.action;

  switch (action) {
    case 'switch-view': {
      state.view = target.dataset.view;
      if (state.view === 'monthly') {
        const now = new Date();
        state.todayISO = formatDateISO(now);
        state.selectedDate = state.todayISO;
        state.selectedYear = now.getFullYear();
        state.selectedMonth = now.getMonth() + 1;
      }
      render();
      window.scrollTo(0, 0);
      if (state.view === 'funeral') {
        loadFuneralStatus({ silent: (state.funeralStatus.rooms || []).length > 0 });
      }
      break;
    }

    case 'refresh-funeral-status': {
      loadFuneralStatus({ silent: false });
      break;
    }

    case 'create-task-for-room': {
      const room = String(target.dataset.room || '').trim();
      const deceased = String(target.dataset.deceased || '').trim();
      const shortDeceased = deceased.replace(/\(.*$/, '').trim();
      const draft = makeEmptyDraft({ date: state.todayISO, type: '업무공유' });
      const { assignees, verifiers } = buildFuneralRoomPeopleDefaults(
        state.data?.staffRoster || [],
        draft.author
      );
      draft.department = COMMON_DEPARTMENT;
      draft.category = '빈소·의전';
      draft.location = room;
      draft.title = shortDeceased ? `[${room}] 故 ${shortDeceased}님 ` : `[${room}] `;
      draft.assignees = assignees;
      draft.verifiers = verifiers;
      state.formDraft = draft;
      render();
      break;
    }

    case 'prev-day': {
      state.selectedDate = addDaysISO(state.selectedDate, -1);
      const dt = parseDateISO(state.selectedDate);
      state.selectedYear = dt.getFullYear();
      state.selectedMonth = dt.getMonth() + 1;
      render();
      break;
    }

    case 'next-day': {
      state.selectedDate = addDaysISO(state.selectedDate, 1);
      const dt = parseDateISO(state.selectedDate);
      state.selectedYear = dt.getFullYear();
      state.selectedMonth = dt.getMonth() + 1;
      render();
      break;
    }

    case 'prev-month': {
      if (state.selectedMonth === 1) {
        state.selectedMonth = 12;
        state.selectedYear -= 1;
      } else {
        state.selectedMonth -= 1;
      }
      state.selectedDate = resolveMonthFocusDate(state.selectedYear, state.selectedMonth);
      render();
      window.scrollTo(0, 0);
      break;
    }

    case 'next-month': {
      if (state.selectedMonth === 12) {
        state.selectedMonth = 1;
        state.selectedYear += 1;
      } else {
        state.selectedMonth += 1;
      }
      state.selectedDate = resolveMonthFocusDate(state.selectedYear, state.selectedMonth);
      render();
      window.scrollTo(0, 0);
      break;
    }

    case 'prev-year': {
      state.selectedYear -= 1;
      render();
      break;
    }

    case 'next-year': {
      state.selectedYear += 1;
      render();
      break;
    }

    case 'go-today': {
      const now = new Date();
      state.todayISO = formatDateISO(now);
      state.selectedDate = state.todayISO;
      state.selectedYear = now.getFullYear();
      state.selectedMonth = now.getMonth() + 1;
      render();
      if (state.view === 'monthly' && state.monthlySubMode === 'list') {
        scrollToFocusedMonthDay(state.selectedDate, { smooth: true });
      } else if (state.view === 'monthly') {
        window.scrollTo(0, 0);
      }
      break;
    }

    case 'set-monthly-sub': {
      state.monthlySubMode = target.dataset.mode || 'calendar';
      render();
      if (state.monthlySubMode === 'calendar') {
        window.scrollTo(0, 0);
      }
      break;
    }

    case 'select-month-date': {
      const d = target.dataset.date;
      if (d) {
        state.selectedDate = d;
        const dt = parseDateISO(d);
        state.selectedYear = dt.getFullYear();
        state.selectedMonth = dt.getMonth() + 1;
        render();
      }
      break;
    }

    case 'focus-month-day': {
      scrollToFocusedMonthDay(state.selectedDate, { smooth: true });
      break;
    }

    case 'jump-daily': {
      state.selectedDate = target.dataset.date || state.selectedDate;
      state.view = 'daily';
      render();
      window.scrollTo(0, 0);
      break;
    }

    case 'open-month-from-year': {
      state.selectedMonth = Number(target.dataset.month || 1);
      state.selectedDate = resolveMonthFocusDate(state.selectedYear, state.selectedMonth);
      state.view = 'monthly';
      render();
      window.scrollTo(0, 0);
      break;
    }

    case 'open-create': {
      state.detailTaskId = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      dismissCurrentUnconfirmedModal();
      state.formDraft = makeEmptyDraft({ date: target.dataset.date || state.selectedDate });
      render();
      break;
    }

    case 'open-create-directive': {
      state.detailTaskId = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      dismissCurrentUnconfirmedModal();
      state.formDraft = makeEmptyDraft({ date: state.selectedDate, type: '지시사항' });
      render();
      break;
    }

    case 'open-edit': {
      const task = state.data.tasks.find((t) => t.id === target.dataset.id);
      if (!task) return;
      if (!canActorEditTask(task, state.session)) {
        showToast('작성자 본인만 수정할 수 있습니다.', 'error');
        return;
      }
      state.detailTaskId = null;
      const cloned = JSON.parse(JSON.stringify(task));
      cloned.department = normalizeTaskDepartment(cloned.department);
      cloned.assignees = normalizePeopleList(cloned.assignees, cloned.assignee).filter(
        (p) => !canActorMatchPerson(p, cloned.author)
      );
      cloned.verifiers = normalizePeopleList(cloned.verifiers, cloned.verifier);
      state.formDraft = cloned;
      render();
      break;
    }

    case 'toggle-draft-person': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      const key = target.dataset.target;
      if (key !== 'assignees' && key !== 'verifiers') return;
      const role = target.dataset.role || '';
      const name = target.dataset.name || '';
      state.formDraft[key] = togglePersonInList(state.formDraft[key], { role, name });
      rerenderPeoplePicker(key);
      break;
    }

    case 'add-dept-draft-people': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      const key = target.dataset.target;
      const dept = String(target.dataset.dept || '').trim();
      if ((key !== 'assignees' && key !== 'verifiers') || !dept) return;
      const members = (state.data.staffRoster || []).filter(
        (s) =>
          s.department === dept &&
          !(key === 'assignees' && canActorMatchPerson(s, state.formDraft.author))
      );
      if (members.length === 0) return;
      const cur = normalizePeopleList(state.formDraft[key]);
      const allSelected = members.every((m) =>
        cur.some((p) => p.role === m.role && p.name === m.name)
      );
      if (allSelected) {
        state.formDraft[key] = cur.filter(
          (p) => !members.some((m) => m.role === p.role && m.name === p.name)
        );
      } else {
        const merged = [...cur];
        for (const m of members) {
          if (!merged.some((p) => p.role === m.role && p.name === m.name)) {
            merged.push({ role: m.role, name: m.name });
          }
        }
        state.formDraft[key] = merged;
      }
      rerenderPeoplePicker(key);
      break;
    }

    case 'add-manual-draft-person': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      const key = target.dataset.target;
      if (key !== 'assignees' && key !== 'verifiers') return;
      const roleEl = document.getElementById(`manual-${key}-role`);
      const nameEl = document.getElementById(`manual-${key}-name`);
      const role = String(roleEl?.value || '').trim();
      const name = String(nameEl?.value || '').trim();
      if (!name) {
        showToast('이름을 입력해 주세요.', 'error');
        nameEl?.focus();
        return;
      }
      if (key === 'assignees' && canActorMatchPerson({ role, name }, state.formDraft.author)) {
        showToast('글 작성자는 담당자(수행자)로 추가할 수 없습니다.', 'error');
        return;
      }
      const cur = normalizePeopleList(state.formDraft[key]);
      if (!cur.some((p) => p.role === role && p.name === name)) {
        state.formDraft[key] = [...cur, { role, name }];
      }
      rerenderPeoplePicker(key);
      break;
    }

    case 'open-detail': {
      state.formDraft = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      dismissCurrentUnconfirmedModal();
      state.detailTaskId = target.dataset.id;
      render();
      break;
    }

    case 'close-modal': {
      state.formDraft = null;
      state.stashedDraft = null;
      state.detailTaskId = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      dismissCurrentUnconfirmedModal();
      state.editingRole = null;
      state.editingStaffId = null;
      state.editingAccountId = null;
      render();
      flushPendingSwReloadIfIdle();
      break;
    }

    case 'open-unconfirmed-modal': {
      state.formDraft = null;
      state.detailTaskId = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      state.toast = null;
      renderToast();
      if (!maybeOpenUnconfirmedModal({ force: true })) {
        showToast('미확인 문서가 없습니다.', 'info');
      }
      render();
      break;
    }

    case 'dismiss-toast': {
      state.toast = null;
      if (toastTimer) clearTimeout(toastTimer);
      renderToast();
      break;
    }

    case 'open-notifications': {
      state.formDraft = null;
      state.detailTaskId = null;
      state.settingsOpen = false;
      dismissCurrentUnconfirmedModal();
      state.notificationsOpen = true;
      state.notifRequestNote = '';
      refreshEffectiveNotifPermission().then(() => render());
      render();
      break;
    }

    case 'request-notif-permission': {
      unlockNotificationAudio();
      target.textContent = '권한 확인 중...';
      target.disabled = true;

      const applyPermissionResult = async (perm, { timedOut = false } = {}) => {
        state.notifPermission = perm;
        if (perm === 'granted') {
          state.notifRequestNote = '';
          render();
          await syncDevicePushSubscription();
          showToast('앱 알림 수신이 허용되었습니다.', 'success');
          showSystemNotification({
            title: '진주장례식장 업무공유 알림 활성화',
            body: '새 업무·지시사항·결재 요청 시 알림을 받습니다.',
            tag: 'jinju-perm-ok',
          });
          return;
        }

        const mobileCtx = getMobileNotificationContext();
        if (perm === 'denied') {
          state.notifRequestNote =
            '브라우저에서 알림이 [차단]되어 있어 팝업을 다시 띄울 수 없습니다. 주소창 왼쪽 설정(🔒) 아이콘 → [권한] → [알림: 허용]으로 변경한 뒤 [상태 다시 확인]을 눌러 주세요.';
          render();
          showToast('브라우저에서 알림이 차단되어 있습니다. 주소창 설정에서 허용해 주세요.', 'error');
        } else if (perm === 'unsupported') {
          if (mobileCtx.isInAppBrowser) {
            state.notifRequestNote =
              '카카오톡·네이버 등 인앱 브라우저에서는 알림 허용 창이 열리지 않습니다. 우측 메뉴에서 [다른 브라우저로 열기 (Chrome / Safari)]로 실행해 주세요.';
            showToast('인앱 브라우저에서는 알림을 지원하지 않습니다. Chrome/Safari로 열어 주세요.', 'error');
          } else if (mobileCtx.isIos && !mobileCtx.isStandalone) {
            state.notifRequestNote =
              'iPhone/iPad에서는 Safari 하단 [공유(↑) → 홈 화면에 추가]로 앱을 설치한 뒤, 홈 화면 아이콘으로 실행해야 알림 허용 창이 뜹니다.';
            showToast('iPhone에서는 [공유 → 홈 화면에 추가]로 앱 설치 후 알림을 허용할 수 있습니다.', 'info');
          } else {
            state.notifRequestNote =
              '현재 브라우저는 OS 푸시 알림을 지원하지 않습니다. Chrome, Edge 또는 모바일 기본 브라우저를 이용해 주세요.';
            showToast('이 브라우저는 OS 푸시 알림을 지원하지 않습니다.', 'info');
          }
          render();
        } else if (timedOut) {
          state.notifRequestNote =
            '현재 브라우저(내장 브라우저/웹뷰 또는 조용한 알림 설정)에서 권한 팝업 응답이 없습니다. 상단 권한 창이 떴다면 [허용]을 누르시거나, 휴대폰의 Chrome / Safari(홈 화면 앱)에서 열어 주소창 🔒 → 알림 허용을 켜 주세요.';
          render();
          showToast('브라우저 알림 창이 뜨지 않으면 Chrome/Safari 주소창 설정에서 허용해 주세요.', 'info');
        } else {
          state.notifRequestNote =
            '알림 허용 창이 닫혔거나 보류되었습니다. 주소창 왼쪽 설정(🔒) 아이콘 → [알림: 허용] 후 [상태 다시 확인]을 눌러 주세요.';
          render();
          showToast('알림 권한 창이 뜨지 않으면 주소창 왼쪽 설정 아이콘 → 알림을 허용해 주세요.', 'info');
        }
      };

      requestBrowserNotificationPermissionDetailed({
        timeoutMs: 2500,
        onSettled: (latePerm) => {
          if (latePerm === 'granted' && state.notifPermission !== 'granted') {
            applyPermissionResult('granted');
          }
        },
      }).then(({ permission, timedOut }) => {
        applyPermissionResult(permission, { timedOut });
      });
      break;
    }

    case 'refresh-notif-status': {
      unlockNotificationAudio();
      refreshEffectiveNotifPermission().then((perm) => {
        if (perm === 'granted') {
          state.notifRequestNote = '';
          render();
          syncDevicePushSubscription().then(() => {
            showToast('알림 허용 상태가 확인되었습니다.', 'success');
          });
        } else {
          state.notifRequestNote = isCapacitorNative()
            ? '앱 알림 권한이 꺼져 있습니다. 휴대폰 [설정 → 앱 → 진주업무공유 → 알림]을 켜신 뒤 다시 확인해 주세요.'
            : perm === 'denied'
              ? '아직 브라우저에서 알림이 [차단] 상태입니다. 주소창 왼쪽 🔒 설정에서 알림을 허용해 주세요.'
              : '아직 알림 권한이 허용되지 않았습니다.';
          render();
          showToast('아직 알림 권한이 허용되지 않았습니다.', 'info');
        }
      });
      break;
    }

    case 'test-notification': {
      unlockNotificationAudio();
      const item = createNotificationItem({
        kind: 'approval',
        title: '[테스트 알림] 진주장례식장 업무공유',
        body: `${state.currentProfile.role || ''} ${state.currentProfile.name || ''}님 기기에서 알림이 정상 동작합니다.`.trim(),
      });
      pushNotifications([item]);
      render();
      if (state.storageConfig?.mode === 'supabase') {
        refreshEffectiveNotifPermission().then((perm) => {
          if (perm !== 'granted') return;
          return syncDevicePushSubscription().then((subRes) => {
            if (!subRes?.ok || !subRes?.endpoint) {
              showToast('백그라운드 푸시 구독이 아직 저장되지 않았습니다. Supabase/Firebase 설정을 확인해 주세요.', 'info');
              return;
            }
            return sendRemoteWebPush(state.storageConfig, {
              title: '[백그라운드 푸시 테스트] 진주장례식장',
              body: `${state.currentProfile.name || ''}님 기기로 서버 푸시 전송을 확인했습니다.`,
              tag: 'jinju-push-test',
              targetEndpoint: subRes.endpoint,
            }).then((pushRes) => {
              if (pushRes?.ok) {
                showToast('백그라운드 푸시 테스트도 정상 전송되었습니다.', 'success');
              } else if (!pushRes?.skipped) {
                showToast('인앱 알림은 동작하며, 백그라운드 푸시 함수(send-push) 설정 확인이 필요합니다.', 'info');
              }
            });
          });
        });
      }
      break;
    }

    case 'mark-all-notifs-read': {
      state.notifications = saveNotifications((state.notifications || []).map((n) => ({ ...n, read: true })));
      render();
      break;
    }

    case 'clear-notifs': {
      state.notifications = saveNotifications([]);
      render();
      showToast('알림 내역을 비웠습니다.', 'info');
      break;
    }

    case 'open-notif-item': {
      const notifId = target.dataset.notifId;
      const taskId = target.dataset.taskId;
      state.notifications = saveNotifications(
        (state.notifications || []).map((n) => (n.id === notifId ? { ...n, read: true } : n))
      );
      state.notificationsOpen = false;
      if (notifId === 'unconfirmed_alert' && maybeOpenUnconfirmedModal({ force: true })) {
        render();
        break;
      }
      if (taskId && (state.data.tasks || []).some((t) => t.id === taskId)) {
        state.detailTaskId = taskId;
      }
      render();
      break;
    }

    case 'logout': {
      unsubscribeDeviceFromWebPush(state.storageConfig, state.pushEndpoint);
      latestNativeFcmToken = '';
      clearSession();
      state.session = null;
      state.pushSubscribed = false;
      state.pushEndpoint = '';
      state.loginError = '';
      state.formDraft = null;
      state.stashedDraft = null;
      state.detailTaskId = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      state.unconfirmedOpen = false;
      state.dismissedUnconfirmedIds.clear();
      state.editingRole = null;
      state.editingStaffId = null;
      state.editingAccountId = null;
      render();
      showToast('로그아웃되었습니다.', 'info');
      break;
    }

    case 'manage-staff-from-form': {
      syncDraftFromFormElement();
      state.stashedDraft = state.formDraft;
      state.formDraft = null;
      state.settingsOpen = true;
      state.settingsTab = 'staff';
      state.editingRole = null;
      state.editingStaffId = null;
      render();
      break;
    }

    case 'manage-types-from-form': {
      syncDraftFromFormElement();
      state.stashedDraft = state.formDraft;
      state.formDraft = null;
      state.settingsOpen = true;
      state.settingsTab = 'types';
      state.editingRole = null;
      state.editingStaffId = null;
      render();
      break;
    }

    case 'return-to-draft': {
      state.formDraft = state.stashedDraft;
      state.stashedDraft = null;
      state.settingsOpen = false;
      state.editingRole = null;
      state.editingStaffId = null;
      render();
      break;
    }

    case 'cycle-status': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      const cur = state.data.tasks[idx];
      const nextStatus = TASK_STATUSES[(TASK_STATUSES.indexOf(cur.status) + 1) % TASK_STATUSES.length];
      state.data.tasks[idx] = {
        ...cur,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
        updatedBy: `${state.currentProfile.role} ${state.currentProfile.name}`.trim(),
      };
      render();
      persistData(`진행상태가 '${nextStatus}'(으)로 변경되었습니다.`);
      break;
    }

    case 'set-task-status': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      const nextStatus = target.dataset.status;
      state.data.tasks[idx] = {
        ...state.data.tasks[idx],
        status: nextStatus,
        updatedAt: new Date().toISOString(),
        updatedBy: `${state.currentProfile.role} ${state.currentProfile.name}`.trim(),
      };
      render();
      persistData(`상태가 '${nextStatus}'(으)로 저장되었습니다.`);
      break;
    }

    case 'toggle-assignee-confirm': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      try {
        const actor = state.session || state.currentProfile;
        const nextTask = toggleAssigneeConfirmation(
          state.data.tasks[idx],
          actor,
          target.dataset.role || '',
          target.dataset.name || ''
        );
        state.data.tasks[idx] = nextTask;
        const aSum = getAssigneeSummary(nextTask);
        const mine = aSum.assignees.find(
          (a) => a.name === (target.dataset.name || actor?.name)
        );
        syncUnconfirmedAlerts({ showToastBox: false });
        render();
        persistData(
          mine?.confirmed
            ? `담당자 ${mine.role} ${mine.name} 확인 (${aSum.confirmedCount}/${aSum.total})`.trim()
            : '담당자 확인이 취소되었습니다.'
        ).then(() => {
          if (mine?.confirmed) dispatchRemotePush('confirm', nextTask);
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'toggle-confirm': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      try {
        const actor = state.session || state.currentProfile;
        const nextTask = toggleVerifierConfirmation(
          state.data.tasks[idx],
          actor,
          target.dataset.role || '',
          target.dataset.name || ''
        );
        state.data.tasks[idx] = nextTask;
        const vSum = getVerificationSummary(nextTask);
        const mine = vSum.verifiers.find(
          (v) => v.name === (target.dataset.name || actor?.name)
        );
        syncUnconfirmedAlerts({ showToastBox: false });
        render();
        persistData(
          mine?.confirmed
            ? `${mine.role} ${mine.name} 확인 완료 (${vSum.confirmedCount}/${vSum.total})`.trim()
            : '확인 완료가 취소되었습니다.'
        ).then(() => {
          if (mine?.confirmed) dispatchRemotePush('confirm', nextTask);
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'quick-approve': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      const task = state.data.tasks[idx];
      const sum = getApprovalSummary(task);
      if (!sum.currentStep) return;
      try {
        const actor = state.session || state.currentProfile;
        const approvedTask = applyApprovalAction(task, sum.currentStep.id, '승인', actor, '');
        state.data.tasks[idx] = approvedTask;
        render();
        persistData(`${sum.currentStep.stepLabel} 승인이 완료되었습니다.`).then(() => {
          dispatchRemotePush('approve_step', approvedTask);
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'approve-step':
    case 'hold-step': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      const stepId = target.dataset.stepId;
      const comment = document.getElementById('approval-comment-input')?.value || '';
      const act = action === 'approve-step' ? '승인' : '보류';
      if (act === '보류' && !comment.trim()) {
        showToast('보류 시 사유를 입력해 주세요.', 'error');
        document.getElementById('approval-comment-input')?.focus();
        return;
      }
      try {
        const actor = state.session || state.currentProfile;
        const updatedTask = applyApprovalAction(
          state.data.tasks[idx],
          stepId,
          act,
          actor,
          comment
        );
        state.data.tasks[idx] = updatedTask;
        render();
        persistData(`결재가 '${act}' 처리되었습니다.`).then(() => {
          dispatchRemotePush(act === '승인' ? 'approve_step' : 'hold_step', updatedTask, {
            reason: comment,
          });
        });
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'resubmit-approval': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      if (!canActorDeleteTask(state.data.tasks[idx], state.session)) {
        showToast('작성자 또는 관리자 계정만 재상신할 수 있습니다.', 'error');
        return;
      }
      const actor = state.session || state.currentProfile;
      const resubmittedTask = resubmitApprovalLine(state.data.tasks[idx], actor);
      state.data.tasks[idx] = resubmittedTask;
      render();
      persistData('결재라인이 초기화되어 재상신되었습니다.').then(() => {
        dispatchRemotePush('resubmit', resubmittedTask);
      });
      break;
    }

    case 'delete-task': {
      const task = state.data.tasks.find((t) => t.id === target.dataset.id);
      if (!task) return;
      if (!canActorDeleteTask(task, state.session)) {
        showToast('작성자 또는 관리자 계정만 삭제할 수 있습니다.', 'error');
        return;
      }
      if (!window.confirm(`"${task.title}" 항목을 삭제하시겠습니까?`)) return;
      state.data.tasks = state.data.tasks.filter((t) => t.id !== task.id);
      state.detailTaskId = null;
      render();
      persistData('업무가 삭제되었습니다.');
      break;
    }

    case 'delete-comment': {
      const idx = state.data.tasks.findIndex((t) => t.id === target.dataset.id);
      if (idx === -1) return;
      const task = state.data.tasks[idx];
      const commentId = target.dataset.commentId;
      const targetComment = (task.comments || []).find((c) => c.id === commentId);
      if (!targetComment) return;
      if (!canActorDeleteComment(targetComment, state.session)) {
        showToast('댓글 작성자 또는 관리자 계정만 삭제할 수 있습니다.', 'error');
        return;
      }
      if (!window.confirm('이 댓글을 삭제하시겠습니까?')) return;
      state.data.tasks[idx] = {
        ...task,
        comments: (task.comments || []).filter((c) => c.id !== commentId),
        updatedAt: new Date().toISOString(),
        updatedBy: `${state.currentProfile.role} ${state.currentProfile.name}`.trim(),
      };
      render();
      persistData('댓글이 삭제되었습니다.');
      break;
    }

    case 'copy-share': {
      const task = state.data.tasks.find((t) => t.id === target.dataset.id);
      if (!task) return;
      copyText(formatShareText(task), '업무공유 요약 텍스트가 복사되었습니다.');
      break;
    }

    case 'set-draft-approval-mode': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      const enable = target.dataset.mode === 'on';
      state.formDraft.useApprovalLine = enable;
      if (enable && (!state.formDraft.approvalLine || state.formDraft.approvalLine.length === 0)) {
        state.formDraft.approvalLine = buildDefaultApprovalLineForType(state.data, state.formDraft.type);
        state.formDraft._approvalAutoApplied = true;
      }
      render();
      break;
    }

    case 'apply-approval-tpl': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      state.formDraft.useApprovalLine = true;
      state.formDraft.approvalLine =
        target.dataset.tpl === 'typeDefault'
          ? buildDefaultApprovalLineForType(state.data, state.formDraft.type)
          : buildApprovalStepsFromTemplate(target.dataset.tpl, state.data);
      state.formDraft._approvalAutoApplied = false;
      render();
      break;
    }

    case 'add-approval-staff-step': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      state.formDraft.useApprovalLine = true;
      state.formDraft._approvalAutoApplied = false;
      const role = target.dataset.role || '';
      const name = target.dataset.name || '';
      const line = state.formDraft.approvalLine || [];
      const existingIdx = line.findIndex((st) => st.role === role && st.name === name);
      if (existingIdx !== -1) {
        line.splice(existingIdx, 1);
      } else {
        const emptyRoleMatch = line.find((st) => !String(st.name || '').trim() && st.role === role);
        if (emptyRoleMatch) {
          emptyRoleMatch.name = name;
        } else {
          const nextNum = line.length + 1;
          line.push({
            id: createId('step'),
            stepLabel: `${nextNum}차 결재`,
            role,
            name,
            status: '대기',
            actedByRole: '',
            actedByName: '',
            comment: '',
            actedAt: '',
          });
        }
      }
      state.formDraft.approvalLine = sortApprovalStepsByRole(line, state.data);
      render();
      break;
    }

    case 'add-approval-step': {
      syncDraftFromFormElement();
      if (!state.formDraft) return;
      state.formDraft.useApprovalLine = true;
      state.formDraft._approvalAutoApplied = false;
      const roles = normalizeRoles(state.data);
      const defaultRole = roles[0] || '';
      const nextNum = (state.formDraft.approvalLine?.length || 0) + 1;
      state.formDraft.approvalLine.push({
        id: createId('step'),
        stepLabel: `${nextNum}차 결재`,
        role: defaultRole,
        name: findDefaultNameByRole(defaultRole),
        status: '대기',
        actedByRole: '',
        actedByName: '',
        comment: '',
        actedAt: '',
      });
      render();
      break;
    }

    case 'remove-approval-step': {
      syncDraftFromFormElement();
      const idx = Number(target.dataset.idx);
      if (!state.formDraft || Number.isNaN(idx)) return;
      state.formDraft._approvalAutoApplied = false;
      state.formDraft.approvalLine.splice(idx, 1);
      state.formDraft.approvalLine = sortApprovalStepsByRole(state.formDraft.approvalLine, state.data);
      render();
      break;
    }

    case 'open-settings': {
      state.formDraft = null;
      state.stashedDraft = null;
      state.detailTaskId = null;
      state.notificationsOpen = false;
      dismissCurrentUnconfirmedModal();
      state.settingsOpen = true;
      state.settingsTab = target.dataset.tab || (state.session?.isAdmin ? 'accounts' : 'profile');
      state.notifRequestNote = '';
      state.editingRole = null;
      state.editingStaffId = null;
      state.editingAccountId = null;
      refreshEffectiveNotifPermission().then(() => render());
      render();
      break;
    }

    case 'set-settings-tab': {
      state.settingsTab = target.dataset.tab || 'accounts';
      state.editingRole = null;
      state.editingStaffId = null;
      state.editingAccountId = null;
      render();
      flushPendingSwReloadIfIdle();
      break;
    }

    case 'start-edit-account': {
      state.editingAccountId = target.dataset.id || null;
      state.editingRole = null;
      state.editingStaffId = null;
      render();
      break;
    }

    case 'cancel-edit-account': {
      state.editingAccountId = null;
      render();
      flushPendingSwReloadIfIdle();
      break;
    }

    case 'delete-account': {
      if (!state.session?.isAdmin) return;
      const accountId = target.dataset.id;
      const acc = (state.data.accounts || []).find((a) => a.id === accountId);
      if (acc && !window.confirm(`계정 "${acc.username}" (${acc.role} ${acc.name})을(를) 삭제하시겠습니까?`)) return;
      try {
        state.data = deleteAccount(state.data, accountId);
        state.editingAccountId = null;
        if (state.session.accountId === accountId) {
          clearSession();
          state.session = null;
        }
        render();
        persistData(`계정 '${acc?.username || ''}'이(가) 삭제되었습니다.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'start-edit-department': {
      state.editingDepartment = target.dataset.dept || null;
      state.editingRole = null;
      state.editingStaffId = null;
      render();
      break;
    }

    case 'cancel-edit-department': {
      state.editingDepartment = null;
      render();
      break;
    }

    case 'delete-department': {
      const targetDept = target.dataset.dept;
      if (!targetDept) return;
      if (!window.confirm(`"${targetDept}" 부서를 목록에서 삭제하시겠습니까? (기존 업무 기록은 유지됩니다)`)) return;
      try {
        state.data = deleteDepartment(state.data, targetDept);
        state.editingDepartment = null;
        render();
        persistData(`부서 '${targetDept}'이(가) 삭제되었습니다.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'start-edit-role': {
      state.editingRole = target.dataset.role || null;
      state.editingDepartment = null;
      state.editingStaffId = null;
      render();
      break;
    }

    case 'cancel-edit-role': {
      state.editingRole = null;
      render();
      break;
    }

    case 'delete-role': {
      const targetRole = target.dataset.role;
      if (!targetRole) return;
      if (!window.confirm(`"${targetRole}" 직책을 목록에서 삭제하시겠습니까? (기존 업무 기록은 유지됩니다)`)) return;
      try {
        state.data = deleteRole(state.data, targetRole);
        state.editingRole = null;
        render();
        persistData(`직책 '${targetRole}'이(가) 삭제되었습니다.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'start-edit-staff': {
      state.editingStaffId = target.dataset.id || null;
      state.editingRole = null;
      render();
      break;
    }

    case 'cancel-edit-staff': {
      state.editingStaffId = null;
      render();
      break;
    }

    case 'remove-staff': {
      const id = target.dataset.id;
      const member = (state.data.staffRoster || []).find((s) => s.id === id);
      if (member && !window.confirm(`"${member.role} ${member.name}" 직원을 명부에서 삭제하시겠습니까?`)) return;
      state.data.staffRoster = (state.data.staffRoster || []).filter((s) => s.id !== id);
      state.editingStaffId = null;
      render();
      persistData('직원 명부가 업데이트되었습니다.');
      break;
    }

    case 'toggle-type-custom-staff': {
      const type = target.dataset.type;
      const role = target.dataset.role || '';
      const name = target.dataset.name || '';
      if (!type) return;
      const cfg = getTaskTypeConfig(state.data, type);
      const existing = Array.isArray(cfg.customSteps) ? [...cfg.customSteps] : [];
      const foundIdx = existing.findIndex((s) => s.role === role && s.name === name);
      if (foundIdx !== -1) {
        existing.splice(foundIdx, 1);
      } else {
        existing.push({ stepLabel: '', role, name });
      }
      const sorted = sortApprovalStepsByRole(existing, state.data).map((s) => ({
        stepLabel: s.stepLabel,
        role: s.role,
        name: s.name,
      }));
      state.data = updateTaskTypeConfig(state.data, type, {
        defaultTemplate: 'custom',
        customSteps: sorted,
      });
      render();
      persistData(`'${type}' 유형 기본 결재선이 업데이트되었습니다.`);
      break;
    }

    case 'remove-type-custom-step': {
      const type = target.dataset.type;
      const idx = Number(target.dataset.idx);
      if (!type || Number.isNaN(idx)) return;
      const cfg = getTaskTypeConfig(state.data, type);
      const nextSteps = sortApprovalStepsByRole(
        (cfg.customSteps || []).filter((_, i) => i !== idx),
        state.data
      ).map((s) => ({ stepLabel: s.stepLabel, role: s.role, name: s.name }));
      state.data = updateTaskTypeConfig(state.data, type, { customSteps: nextSteps });
      render();
      persistData(`'${type}' 유형 결재 단계가 삭제되었습니다.`);
      break;
    }

    case 'delete-task-type': {
      const targetType = target.dataset.type;
      if (!targetType) return;
      if (!window.confirm(`"${targetType}" 업무유형을 목록에서 삭제하시겠습니까? (기존 업무 기록은 유지됩니다)`)) return;
      try {
        state.data = deleteTaskTypeConfig(state.data, targetType);
        render();
        persistData(`업무유형 '${targetType}'이(가) 삭제되었습니다.`);
      } catch (err) {
        showToast(err.message, 'error');
      }
      break;
    }

    case 'export-json': {
      const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `진주장례식장_업무백업_${state.todayISO}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('백업 JSON 파일이 다운로드되었습니다.', 'success');
      break;
    }

    case 'reset-demo-data': {
      if (!state.session?.isAdmin) return;
      if (!window.confirm('등록된 모든 업무와 직원 명부를 비우고 초기 상태로 되돌리시겠습니까? (기본 관리자 계정은 유지됩니다)')) return;
      state.data = createInitialData(new Date());
      render();
      persistData('모든 데이터가 초기화되었습니다.');
      break;
    }

    case 'copy-sql': {
      copyText(SNIPPETS.supabaseSql, 'Supabase SQL이 복사되었습니다.');
      break;
    }

    case 'copy-gs': {
      copyText(SNIPPETS.appsScript, 'Google Apps Script 코드가 복사되었습니다.');
      break;
    }

    case 'install-pwa': {
      const promptEvent = state.pwaInstallPrompt;
      if (!promptEvent) {
        showToast('브라우저 메뉴(⋮)에서 [앱 설치] 또는 [홈 화면에 추가]를 선택해 주세요.', 'info');
        return;
      }
      promptEvent.prompt();
      promptEvent.userChoice
        .then((choice) => {
          if (choice?.outcome === 'accepted') {
            state.pwaInstallPrompt = null;
            state.pwaInstalled = true;
            showToast('진주업무공유 앱 설치를 시작합니다.', 'success');
          } else {
            showToast('앱 설치가 취소되었습니다. 설정에서 언제든 다시 설치할 수 있습니다.', 'info');
          }
          render();
        })
        .catch(() => {});
      break;
    }

    case 'test-storage': {
      const form = document.getElementById('storage-config-form');
      if (!form) return;
      const fd = new FormData(form);
      const testCfg = {
        mode: String(fd.get('mode') || 'auto'),
        supabaseUrl: String(fd.get('supabaseUrl') || ''),
        supabaseAnonKey: String(fd.get('supabaseAnonKey') || ''),
        gsheetsWebAppUrl: String(fd.get('gsheetsWebAppUrl') || ''),
      };
      storage
        .testConnection(testCfg)
        .then((msg) => showToast(msg, 'success'))
        .catch((err) => showToast(err.message, 'error'));
      break;
    }
  }
}

function handleChange(e) {
  const el = e.target;

  if (el.id === 'daily-date-picker' && el.value) {
    state.selectedDate = el.value;
    const dt = parseDateISO(el.value);
    state.selectedYear = dt.getFullYear();
    state.selectedMonth = dt.getMonth() + 1;
    render();
    return;
  }

  if (el.id === 'filter-department') {
    state.filters.department = el.value;
    render();
    return;
  }
  if (el.id === 'filter-type') {
    state.filters.type = el.value;
    render();
    return;
  }
  if (el.id === 'filter-category') {
    state.filters.category = el.value;
    render();
    return;
  }
  if (el.id === 'filter-status') {
    state.filters.status = el.value;
    render();
    return;
  }

  if (el.id === 'form-task-department') {
    syncDraftFromFormElement();
    render();
    return;
  }

  if (el.id === 'form-task-type') {
    syncDraftFromFormElement();
    if (!state.formDraft) return;
    const nextType = el.value;
    state.formDraft.type = nextType;
    const cfg = getTaskTypeConfig(state.data, nextType);
    if (cfg.approvalPolicy === 'required') {
      state.formDraft.useApprovalLine = true;
      if (
        !state.formDraft.id ||
        !state.formDraft.approvalLine ||
        state.formDraft.approvalLine.length === 0 ||
        state.formDraft._approvalAutoApplied
      ) {
        state.formDraft.approvalLine = buildDefaultApprovalLineForType(state.data, nextType);
        state.formDraft._approvalAutoApplied = true;
      }
    } else {
      state.formDraft.useApprovalLine = false;
      if (!state.formDraft.id || state.formDraft._approvalAutoApplied) {
        state.formDraft.approvalLine = [];
      }
      state.formDraft._approvalAutoApplied = false;
    }
    render();
    return;
  }

  if (el.classList.contains('step-role-select') && state.formDraft) {
    const idx = Number(el.dataset.idx);
    const nextRole = el.value;
    syncDraftFromFormElement();
    if (!Number.isNaN(idx) && state.formDraft.approvalLine[idx]) {
      state.formDraft.approvalLine[idx].role = nextRole;
      state.formDraft.approvalLine[idx].name = findStaffNameForRole(state.data, nextRole);
      state.formDraft.approvalLine = sortApprovalStepsByRole(state.formDraft.approvalLine, state.data);
      state.formDraft._approvalAutoApplied = false;
      render();
    }
    return;
  }

  if (el.classList.contains('step-staff-select') && state.formDraft) {
    const idx = Number(el.dataset.idx);
    const val = el.value || '';
    syncDraftFromFormElement();
    if (!Number.isNaN(idx) && state.formDraft.approvalLine[idx]) {
      if (val.startsWith('__custom__:')) {
        const [cRole, cName] = val.slice('__custom__:'.length).split('|');
        state.formDraft.approvalLine[idx].role = cRole || '';
        state.formDraft.approvalLine[idx].name = cName || '';
      } else {
        const [sRole, sName] = val.split('|');
        state.formDraft.approvalLine[idx].role = sRole || '';
        state.formDraft.approvalLine[idx].name = sName || '';
      }
      state.formDraft.approvalLine = sortApprovalStepsByRole(state.formDraft.approvalLine, state.data);
      state.formDraft._approvalAutoApplied = false;
      render();
    }
    return;
  }

  if (el.classList.contains('type-policy-select')) {
    const type = el.dataset.type;
    if (!type) return;
    state.data = updateTaskTypeConfig(state.data, type, { approvalPolicy: el.value });
    render();
    persistData(`'${type}' 업무유형 결재 규칙이 변경되었습니다.`);
    return;
  }

  if (el.classList.contains('type-template-select')) {
    const type = el.dataset.type;
    if (!type) return;
    state.data = updateTaskTypeConfig(state.data, type, { defaultTemplate: el.value });
    render();
    persistData(`'${type}' 업무유형 기본 결재선이 변경되었습니다.`);
    return;
  }

  if (el.id === 'account-staff-picker' && el.value) {
    const [role, name, dept] = el.value.split('|');
    const form = document.getElementById('add-account-form');
    if (form) {
      const deptSelect = form.querySelector('[name="department"]');
      const roleSelect = form.querySelector('[name="role"]');
      const nameInput = form.querySelector('[name="name"]');
      if (deptSelect) deptSelect.value = dept || '';
      if (roleSelect) roleSelect.value = role;
      if (nameInput) nameInput.value = name;
    }
    return;
  }

  if (el.id === 'profile-autologin-toggle') {
    state.autoLoginEnabled = Boolean(el.checked);
    saveAutoLoginPref(state.autoLoginEnabled);
    if (state.session) {
      const acc = (state.data.accounts || []).find((a) => a.id === state.session.accountId);
      if (acc) saveSession(acc, { autoLogin: state.autoLoginEnabled });
    }
    showToast(
      state.autoLoginEnabled ? '자동 로그인이 켜졌습니다.' : '자동 로그인이 해제되었습니다 (브라우저 종료 시 로그아웃).',
      'info'
    );
    return;
  }

  if (el.id === 'toggle-notif-sound') {
    state.notifPrefs = { ...state.notifPrefs, soundEnabled: Boolean(el.checked) };
    saveNotificationPrefs(state.notifPrefs);
    return;
  }

  if (el.id === 'storage-mode-select') {
    const supa = document.getElementById('supabase-fields');
    const gs = document.getElementById('gsheets-fields');
    if (supa) supa.classList.toggle('is-hidden', el.value !== 'supabase');
    if (gs) gs.classList.toggle('is-hidden', el.value !== 'gsheets');
    return;
  }

  if (el.id === 'import-json-input' && el.files?.[0]) {
    const file = el.files[0];
    file
      .text()
      .then((text) => {
        const parsed = JSON.parse(text);
        if (!parsed || !Array.isArray(parsed.tasks)) {
          throw new Error('올바른 진주장례식장 백업 JSON 파일이 아닙니다.');
        }
        state.data = ensureDefaultAccounts(parsed);
        state.data.roles = normalizeRoles(state.data);
        state.data.departments = normalizeDepartments(state.data);
        state.data.taskTypeConfigs = normalizeTaskTypeConfigs(state.data);
        render();
        return persistData('백업 데이터를 성공적으로 불러왔습니다.');
      })
      .catch((err) => showToast(err.message, 'error'));
  }
}

function handleInput(e) {
  const el = e.target;
  if (state.formDraft && el.closest?.('#task-form')) {
    syncDraftFromFormElement();
  }
  if (el.id === 'filter-search') {
    const selStart = el.selectionStart;
    state.filters.search = el.value;
    render();
    const nextInput = document.getElementById('filter-search');
    if (nextInput) {
      nextInput.focus();
      if (typeof selStart === 'number') {
        nextInput.setSelectionRange(selStart, selStart);
      }
    }
  }
}

async function handleSubmit(e) {
  e.preventDefault();
  const form = e.target;

  if (form.id === 'login-form') {
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const autoLogin = Boolean(form.querySelector('[name="autoLogin"]')?.checked);
    try {
      const account = authenticateAccount(state.data, username, password);
      state.loginError = '';
      state.autoLoginEnabled = autoLogin;
      saveAutoLoginPref(autoLogin);
      state.session = {
        accountId: account.id,
        username: account.username,
        role: account.role,
        name: account.name,
        department: account.department || '',
        isAdmin: Boolean(account.isAdmin),
      };
      saveSession(account, { autoLogin });
      state.currentProfile = { role: account.role, name: account.name };
      saveCurrentProfile(state.currentProfile);
      state.dismissedUnconfirmedIds.clear();
      render();
      syncDevicePushSubscription();
      const showedUnconfirmedToast = syncUnconfirmedAlerts({ showToastBox: true, triggerSystemNotif: false });
      render();
      if (!showedUnconfirmedToast) {
        showToast(`${account.role} ${account.name}님 환영합니다.`, 'success');
      }
    } catch (err) {
      state.loginError = err.message;
      render();
    }
    return;
  }

  if (form.id === 'add-account-form') {
    if (!state.session?.isAdmin) return;
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const role = String(fd.get('role') || '').trim();
    const name = String(fd.get('name') || '').trim();
    const department = String(fd.get('department') || '').trim();
    const isAdmin = Boolean(form.querySelector('[name="isAdmin"]')?.checked);
    const syncToRoster = Boolean(form.querySelector('[name="syncToRoster"]')?.checked);
    try {
      state.data = createAccount(state.data, {
        username,
        password,
        role,
        name,
        department,
        isAdmin,
        syncToRoster,
      });
      render();
      await persistData(`계정 '${username}' (${role} ${name})이(가) 생성되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'edit-account-form') {
    if (!state.session?.isAdmin) return;
    const fd = new FormData(form);
    const accountId = form.dataset.id;
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const role = String(fd.get('role') || '').trim();
    const name = String(fd.get('name') || '').trim();
    const department = String(fd.get('department') || '').trim();
    const isAdmin = Boolean(form.querySelector('[name="isAdmin"]')?.checked);
    const active = Boolean(form.querySelector('[name="active"]')?.checked);
    try {
      state.data = updateAccount(state.data, accountId, {
        username,
        password,
        role,
        name,
        department,
        isAdmin,
        active,
      });
      if (state.session.accountId === accountId) {
        const updatedAcc = state.data.accounts.find((a) => a.id === accountId);
        if (updatedAcc) {
          state.session = {
            ...state.session,
            username: updatedAcc.username,
            role: updatedAcc.role,
            name: updatedAcc.name,
            department: updatedAcc.department || '',
            isAdmin: Boolean(updatedAcc.isAdmin),
          };
          saveSession(updatedAcc);
          state.currentProfile = { role: updatedAcc.role, name: updatedAcc.name };
          saveCurrentProfile(state.currentProfile);
        }
      }
      state.editingAccountId = null;
      render();
      await persistData(`계정 '${username}' 정보가 수정되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'change-own-password-form') {
    if (!state.session) return;
    const fd = new FormData(form);
    const currentPassword = String(fd.get('currentPassword') || '');
    const newPassword = String(fd.get('newPassword') || '');
    const confirmPassword = String(fd.get('confirmPassword') || '');
    if (newPassword !== confirmPassword) {
      showToast('새 비밀번호와 확인이 일치하지 않습니다.', 'error');
      return;
    }
    try {
      state.data = changeOwnPassword(state.data, state.session.accountId, currentPassword, newPassword);
      render();
      await persistData('비밀번호가 변경되었습니다.');
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'task-form') {
    syncDraftFromFormElement();
    const d = state.formDraft;
    if (!d.title.trim()) {
      showToast('제목을 입력해 주세요.', 'error');
      return;
    }

    const nowIso = new Date().toISOString();
    const editorName = `${state.currentProfile.role} ${state.currentProfile.name}`.trim();
    const cleanApproval = d.useApprovalLine
      ? (d.approvalLine || []).filter((s) => s.stepLabel.trim() || s.role.trim() || s.name.trim())
      : [];

    const assigneesList = normalizePeopleList(d.assignees).filter(
      (p) => !canActorMatchPerson(p, d.author)
    );
    const verifiersList = normalizePeopleList(d.verifiers);
    const assigneeSummary = summarizePeopleList(assigneesList);
    const verifierSummary = summarizePeopleList(verifiersList);

    let createdTask = null;
    if (d.id) {
      const idx = state.data.tasks.findIndex((t) => t.id === d.id);
      if (idx !== -1) {
        const prev = state.data.tasks[idx];
        if (!canActorEditTask(prev, state.session)) {
          showToast('작성자 본인만 수정할 수 있습니다.', 'error');
          state.formDraft = null;
          render();
          return;
        }
        const prevAssignees = normalizeAssignees(prev);
        const mergedAssignees = assigneesList.map((a) => {
          const existing = prevAssignees.find((pa) => pa.name === a.name && pa.role === a.role);
          return existing
            ? { ...a, confirmed: existing.confirmed, confirmedAt: existing.confirmedAt }
            : { ...a, confirmed: false, confirmedAt: '' };
        });
        const prevVerifiers = normalizeVerifiers(prev);
        const mergedVerifiers = verifiersList.map((v) => {
          const existing = prevVerifiers.find((pv) => pv.name === v.name && pv.role === v.role);
          return existing
            ? { ...v, confirmed: existing.confirmed, confirmedAt: existing.confirmedAt }
            : { ...v, confirmed: false, confirmedAt: '' };
        });
        const allConfirmed = mergedVerifiers.length > 0 && mergedVerifiers.every((v) => v.confirmed);
        state.data.tasks[idx] = {
          ...prev,
          date: d.date,
          type: d.type,
          department: normalizeTaskDepartment(d.department),
          category: d.category,
          priority: d.priority,
          status: d.status,
          title: d.title.trim(),
          location: d.location.trim(),
          content: d.content.trim(),
          author: d.author,
          assignees: mergedAssignees,
          verifiers: mergedVerifiers,
          assignee: assigneeSummary,
          verifier: verifierSummary,
          verifierConfirmed: allConfirmed,
          verifierConfirmedAt: allConfirmed ? prev.verifierConfirmedAt || nowIso : '',
          useApprovalLine: d.useApprovalLine && cleanApproval.length > 0,
          approvalLine: cleanApproval,
          updatedAt: nowIso,
          updatedBy: editorName,
        };
      }
    } else {
      const initialAssignees = assigneesList.map((a) => ({
        ...a,
        confirmed: false,
        confirmedAt: '',
      }));
      const initialVerifiers = verifiersList.map((v) => ({
        ...v,
        confirmed: false,
        confirmedAt: '',
      }));
      const newTask = {
        id: createId('task'),
        date: d.date,
        type: d.type,
        department: normalizeTaskDepartment(d.department),
        category: d.category,
        priority: d.priority,
        status: d.status,
        title: d.title.trim(),
        location: d.location.trim(),
        content: d.content.trim(),
        author: d.author,
        assignees: initialAssignees,
        verifiers: initialVerifiers,
        assignee: assigneeSummary,
        verifier: verifierSummary,
        verifierConfirmed: false,
        verifierConfirmedAt: '',
        useApprovalLine: d.useApprovalLine && cleanApproval.length > 0,
        approvalLine: cleanApproval,
        comments: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedBy: editorName,
      };
      state.data.tasks.unshift(newTask);
      createdTask = newTask;
    }

    state.selectedDate = d.date;
    const dt = parseDateISO(d.date);
    state.selectedYear = dt.getFullYear();
    state.selectedMonth = dt.getMonth() + 1;
    state.formDraft = null;
    render();
    await persistData(d.id ? '업무가 수정되었습니다.' : '새 업무가 등록되었습니다.');
    if (createdTask) {
      dispatchRemotePush('create', createdTask);
    }
    flushPendingSwReloadIfIdle();
    return;
  }

  if (form.id === 'comment-form') {
    const taskId = form.dataset.id;
    const input = document.getElementById('comment-input');
    const text = input?.value.trim();
    if (!text) return;
    const idx = state.data.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return;
    const task = state.data.tasks[idx];
    const nextComments = [
      ...(task.comments || []),
      {
        id: createId('cmt'),
        accountId: state.session?.accountId || '',
        role: state.currentProfile.role,
        name: state.currentProfile.name,
        text,
        createdAt: new Date().toISOString(),
      },
    ];
    const commentedTask = {
      ...task,
      comments: nextComments,
      updatedAt: new Date().toISOString(),
      updatedBy: `${state.currentProfile.role} ${state.currentProfile.name}`.trim(),
    };
    state.data.tasks[idx] = commentedTask;
    render();
    await persistData('전달사항이 등록되었습니다.');
    dispatchRemotePush('comment', commentedTask, { commentText: text });
    return;
  }

  if (form.id === 'profile-form') {
    const fd = new FormData(form);
    const nextProfile = {
      role: String(fd.get('role') || '직원'),
      name: String(fd.get('name') || '').trim() || '담당자',
    };
    state.currentProfile = nextProfile;
    saveCurrentProfile(nextProfile);
    render();
    showToast(`접속자가 '${nextProfile.role} ${nextProfile.name}'(으)로 변경되었습니다.`, 'success');
    return;
  }

  if (form.id === 'add-department-form') {
    const fd = new FormData(form);
    const deptName = String(fd.get('deptName') || '').trim();
    try {
      state.data = addDepartment(state.data, deptName);
      render();
      await persistData(`부서 '${deptName}'이(가) 추가되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'edit-department-form') {
    const fd = new FormData(form);
    const oldDept = form.dataset.oldDept;
    const newDept = String(fd.get('newDept') || '').trim();
    const updateExisting = Boolean(form.querySelector('[name="updateExisting"]')?.checked);
    try {
      state.data = renameDepartment(state.data, oldDept, newDept, { updateExistingTasks: updateExisting });
      if (state.session && state.session.department === oldDept) {
        state.session = { ...state.session, department: newDept };
        const matchedAcc = (state.data.accounts || []).find((a) => a.id === state.session.accountId);
        if (matchedAcc) saveSession(matchedAcc);
      }
      state.editingDepartment = null;
      render();
      await persistData(`부서가 '${oldDept}' → '${newDept}'(으)로 수정되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'add-role-form') {
    const fd = new FormData(form);
    const roleName = String(fd.get('roleName') || '').trim();
    try {
      state.data = addRole(state.data, roleName);
      render();
      await persistData(`직책 '${roleName}'이(가) 추가되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'edit-role-form') {
    const fd = new FormData(form);
    const oldRole = form.dataset.oldRole;
    const newRole = String(fd.get('newRole') || '').trim();
    const updateExisting = Boolean(form.querySelector('[name="updateExisting"]')?.checked);
    try {
      state.data = renameRole(state.data, oldRole, newRole, { updateExistingTasks: updateExisting });
      if (state.currentProfile.role === oldRole) {
        state.currentProfile = { ...state.currentProfile, role: newRole };
        saveCurrentProfile(state.currentProfile);
      }
      if (state.session && state.session.role === oldRole) {
        state.session = { ...state.session, role: newRole };
        const matchedAcc = (state.data.accounts || []).find((a) => a.id === state.session.accountId);
        if (matchedAcc) saveSession(matchedAcc);
      }
      state.editingRole = null;
      render();
      await persistData(`직책이 '${oldRole}' → '${newRole}'(으)로 수정되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'edit-staff-form') {
    const fd = new FormData(form);
    const staffId = form.dataset.id;
    const prevMember = (state.data.staffRoster || []).find((s) => s.id === staffId);
    const role = String(fd.get('role') || '').trim();
    const name = String(fd.get('name') || '').trim();
    const department = String(fd.get('department') || '').trim();
    const updateExisting = Boolean(form.querySelector('[name="updateExisting"]')?.checked);
    try {
      state.data = updateStaffMember(
        state.data,
        staffId,
        { role, name, department },
        { updateExistingTasks: updateExisting }
      );
      if (
        prevMember &&
        state.currentProfile.name === prevMember.name &&
        state.currentProfile.role === prevMember.role
      ) {
        state.currentProfile = { role, name };
        saveCurrentProfile(state.currentProfile);
      }
      if (
        prevMember &&
        state.session &&
        state.session.name === prevMember.name &&
        state.session.role === prevMember.role
      ) {
        state.session = { ...state.session, role, name, department };
        const matchedAcc = (state.data.accounts || []).find((a) => a.id === state.session.accountId);
        if (matchedAcc) saveSession(matchedAcc);
      }
      state.editingStaffId = null;
      render();
      await persistData(`직원 정보가 '${role} ${name}'(으)로 수정되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'add-staff-form') {
    const fd = new FormData(form);
    const role = String(fd.get('role') || '').trim();
    const name = String(fd.get('name') || '').trim();
    const department = String(fd.get('department') || '').trim();
    if (!name) return;
    const roles = normalizeRoles(state.data);
    state.data.roles = roles.includes(role) ? roles : [...roles, role];
    state.data.staffRoster = [
      ...(state.data.staffRoster || []),
      { id: createId('st'), role, name, department },
    ];
    render();
    await persistData(`직원 '${role} ${name}'이(가) 명부에 추가되었습니다.`);
    return;
  }

  if (form.id === 'add-task-type-form') {
    const fd = new FormData(form);
    const typeName = String(fd.get('typeName') || '').trim();
    const approvalPolicy = String(fd.get('approvalPolicy') || 'optional');
    try {
      state.data = addTaskTypeConfig(state.data, {
        type: typeName,
        approvalPolicy,
        defaultTemplate: 'twoStep',
      });
      render();
      await persistData(`업무유형 '${typeName}'이(가) 추가되었습니다.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }

  if (form.id === 'storage-config-form') {
    const fd = new FormData(form);
    const nextCfg = saveStorageConfig({
      mode: String(fd.get('mode') || 'auto'),
      supabaseUrl: String(fd.get('supabaseUrl') || '').trim(),
      supabaseAnonKey: String(fd.get('supabaseAnonKey') || '').trim(),
      gsheetsWebAppUrl: String(fd.get('gsheetsWebAppUrl') || '').trim(),
    });
    state.storageConfig = nextCfg;
    state.data = ensureDefaultAccounts(await storage.init());
    state.data.roles = normalizeRoles(state.data);
    state.data.taskTypeConfigs = normalizeTaskTypeConfigs(state.data);
    state.backendLabel = storage.getBackendLabel();
    render();
    if (storage.lastSyncError) {
      showToast(`연결 오류로 로컬 모드로 전환됨: ${storage.lastSyncError}`, 'error');
    } else {
      showToast(`${state.backendLabel} 연결 및 동기화 완료!`, 'success');
    }
  }
}

async function bootstrap() {
  const unlockOnce = () => {
    unlockNotificationAudio();
  };
  document.addEventListener('pointerdown', unlockOnce, { passive: true });
  document.addEventListener('touchstart', unlockOnce, { passive: true });
  document.addEventListener('keydown', unlockOnce, { passive: true });

  document.addEventListener('click', handleClick);
  document.addEventListener('change', handleChange);
  document.addEventListener('input', handleInput);
  document.addEventListener('submit', handleSubmit);

  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      (state.formDraft ||
        state.detailTaskId ||
        state.settingsOpen ||
        state.notificationsOpen ||
        state.unconfirmedOpen)
    ) {
      state.formDraft = null;
      state.detailTaskId = null;
      state.settingsOpen = false;
      state.notificationsOpen = false;
      dismissCurrentUnconfirmedModal();
      render();
    }
  });

  let swRegistration = null;
  if (
    !isCapacitorNative() &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    window.location.protocol !== 'file:'
  ) {
    const hadSwController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadSwController && !swReloading) {
        if (isUserEditingForm()) {
          pendingSwReload = true;
          showToast('새 버전 업데이트가 준비되었습니다. 작성 완료 후 자동 적용됩니다.', 'info', { durationMs: 4500 });
          return;
        }
        swReloading = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swRegistration = reg;
        reg.update().catch(() => {});
      })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'OPEN_TASK' && event.data?.taskId && state.session) {
        const exists = (state.data.tasks || []).some((t) => t.id === event.data.taskId);
        if (exists) {
          state.detailTaskId = event.data.taskId;
          state.notificationsOpen = false;
          render();
        }
      }
    });
  }

  if (isCapacitorNative()) {
    await ensureNativePushInitialized();
    await refreshEffectiveNotifPermission();
    const appPlugin = getCapacitorAppPlugin();
    if (appPlugin?.addListener) {
      appPlugin.addListener('backButton', ({ canGoBack }) => {
        if (
          state.formDraft ||
          state.detailTaskId ||
          state.settingsOpen ||
          state.notificationsOpen ||
          state.unconfirmedOpen
        ) {
          state.formDraft = null;
          state.stashedDraft = null;
          state.detailTaskId = null;
          state.settingsOpen = false;
          state.notificationsOpen = false;
          dismissCurrentUnconfirmedModal();
          render();
          return;
        }
        if (state.view !== 'daily') {
          state.view = 'daily';
          render();
          return;
        }
        if (canGoBack) {
          window.history.back();
        } else {
          appPlugin.exitApp?.();
        }
      });
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.pwaInstallPrompt = e;
      render();
    });
    window.addEventListener('appinstalled', () => {
      state.pwaInstallPrompt = null;
      state.pwaInstalled = true;
      render();
      showToast('진주업무공유 앱이 홈 화면에 설치되었습니다.', 'success');
    });
  }

  state.data = ensureDefaultAccounts(await storage.init());
  state.data.roles = normalizeRoles(state.data);
  state.data.departments = normalizeDepartments(state.data);
  state.data.taskTypeConfigs = normalizeTaskTypeConfigs(state.data);
  state.backendLabel = storage.getBackendLabel();

  const savedSession = loadSession();
  if (savedSession) {
    const matched = (state.data.accounts || []).find(
      (a) => a.id === savedSession.accountId && a.active !== false
    );
    if (matched) {
      state.session = {
        accountId: matched.id,
        username: matched.username,
        role: matched.role,
        name: matched.name,
        department: matched.department || '',
        isAdmin: Boolean(matched.isAdmin),
      };
      state.currentProfile = { role: matched.role, name: matched.name };
      saveCurrentProfile(state.currentProfile);
    } else {
      clearSession();
      state.session = null;
    }
  }

  if (state.session && typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const paramTaskId = params.get('taskId');
    if (paramTaskId && (state.data.tasks || []).some((t) => t.id === paramTaskId)) {
      state.detailTaskId = paramTaskId;
    } else if (params.get('view') === 'approval') {
      state.view = 'approval';
    } else if (params.get('view') === 'funeral') {
      state.view = 'funeral';
    } else if (params.get('action') === 'create') {
      state.formDraft = makeEmptyDraft({ date: state.selectedDate });
    }
  }

  syncUnconfirmedAlerts({ showToastBox: true, triggerSystemNotif: false });
  render();
  if (state.session) {
    syncDevicePushSubscription();
    loadFuneralStatus({ silent: state.view !== 'funeral' });
  }

  setInterval(pollRemoteUpdates, 8000);
  setInterval(() => {
    if (state.session && state.view === 'funeral' && !isUserEditingForm()) {
      loadFuneralStatus({ silent: true });
    }
  }, 15000);
  setInterval(() => {
    if (state.session && state.view !== 'funeral' && !isUserEditingForm()) {
      loadFuneralStatus({ silent: true });
    }
    swRegistration?.update?.().catch(() => {});
  }, 60000);
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      pollRemoteUpdates();
      if (state.session && state.view === 'funeral' && !isUserEditingForm()) {
        loadFuneralStatus({ silent: true });
      }
    });
    window.addEventListener('online', () => {
      pollRemoteUpdates();
      if (state.session && state.view === 'funeral' && !isUserEditingForm()) {
        loadFuneralStatus({ silent: true });
      }
    });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      pollRemoteUpdates();
      if (state.session && state.view === 'funeral' && !isUserEditingForm()) {
        loadFuneralStatus({ silent: true });
      }
      swRegistration?.update?.().catch(() => {});
    }
  });
}

bootstrap();
