import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  addDaysISO,
  formatDateISO,
  getMonthMatrix,
} from '../src/utils/date.js';
import {
  COMMON_DEPARTMENT,
  DEFAULT_DEPARTMENTS,
  addDepartment,
  addRole,
  addTaskTypeConfig,
  applyApprovalAction,
  buildApprovalStepsFromTemplate,
  buildDefaultApprovalLineForType,
  buildFuneralRoomPeopleDefaults,
  buildYearlyBreakdown,
  canActorActOnApprovalStep,
  canActorConfirmVerifier,
  canActorDeleteComment,
  canActorDeleteTask,
  canActorEditTask,
  canActorViewAllDepartments,
  canActorViewTask,
  deleteDepartment,
  deleteRole,
  deleteTaskTypeConfig,
  filterTasks,
  filterTasksForActor,
  formatPeopleText,
  getApprovalSummary,
  getApprovalTemplates,
  getAssigneeSummary,
  getTaskTypeConfig,
  getTaskTypes,
  getUnconfirmedTasksForActor,
  getVerificationSummary,
  normalizeDepartments,
  normalizePeopleList,
  normalizeRoles,
  normalizeTaskDepartment,
  normalizeTaskTypeConfigs,
  renameDepartment,
  renameRole,
  resubmitApprovalLine,
  sortApprovalStepsByRole,
  sortTasksNewestFirst,
  summarizePeopleList,
  toggleAssigneeConfirmation,
  togglePersonInList,
  toggleVerifierConfirmation,
  updateStaffMember,
  updateTaskTypeConfig,
} from '../src/utils/taskLogic.js';
import {
  buildFuneralSnapshotSignature,
  parseYedamDashboardHtml,
} from '../src/utils/funeralStatus.js';
import {
  buildPushEventForTaskAction,
  diffTasksForNotifications,
  isCapacitorNative,
  requestBrowserNotificationPermissionDetailed,
  syncUnconfirmedNotification,
} from '../src/utils/notifications.js';
import { createInitialData } from '../src/utils/seed.js';
import {
  authenticateAccount,
  changeOwnPassword,
  createAccount,
  deleteAccount,
  updateAccount,
} from '../src/utils/auth.js';
import { renderPeopleButtonPicker, renderTaskFormModal, renderUnconfirmedTasksModal } from '../src/components/modals.js';
import { renderMonthlyView, renderTaskCard } from '../src/components/views.js';
import { createAppServer } from '../server.js';

test('date helpers compute valid ISO dates and 7-column calendar matrices', () => {
  assert.equal(addDaysISO('2026-12-05', 1), '2026-12-06');
  assert.equal(addDaysISO('2026-12-01', -1), '2026-11-30');

  const matrix = getMonthMatrix(2026, 12);
  assert.equal(matrix.length % 7, 0);
  const currentDays = matrix.filter((c) => c.inCurrentMonth);
  assert.equal(currentDays.length, 31);
  assert.equal(currentDays[0].date, '2026-12-01');
  assert.equal(currentDays[30].date, '2026-12-31');

  const today = formatDateISO(new Date(2026, 11, 5));
  assert.equal(today, '2026-12-05');
});

test('approval line enforces sequential approval, supports hold and resubmit, and updates verifier', () => {
  const task = {
    id: 't1',
    date: '2026-12-05',
    title: '지시사항 테스트',
    type: '지시사항',
    category: '빈소·의전',
    priority: '높음',
    status: '대기',
    author: { role: '실장', name: '박성훈' },
    assignee: { role: '의전팀장', name: '이정수' },
    verifier: { role: '원장', name: '김도현' },
    verifierConfirmed: false,
    useApprovalLine: true,
    approvalLine: [
      { id: 's1', stepLabel: '1차 검토', role: '의전팀장', name: '이정수', status: '대기' },
      { id: 's2', stepLabel: '최종 승인', role: '원장', name: '김도현', status: '대기' },
    ],
  };

  // 2차 먼저 승인 시도하면 오류
  assert.throws(
    () => applyApprovalAction(task, 's2', '승인', { role: '원장', name: '김도현' }),
    /이전 단계/
  );

  // 본인 계정이 아니면 결재 시도 시 오류
  assert.throws(
    () => applyApprovalAction(task, 's1', '승인', { role: '실장', name: '박성훈' }),
    /본인 계정/
  );

  // 1차 승인
  const step1Done = applyApprovalAction(task, 's1', '승인', { role: '의전팀장', name: '이정수' }, '확인 완료');
  let sum = getApprovalSummary(step1Done);
  assert.equal(sum.overallStatus, '결재진행중');
  assert.equal(sum.currentStep.id, 's2');

  // 2차 보류
  const held = applyApprovalAction(step1Done, 's2', '보류', { role: '원장', name: '김도현' }, '내용 보완');
  sum = getApprovalSummary(held);
  assert.equal(sum.overallStatus, '보류');

  // 재상신 후 순차 승인
  const resubmitted = resubmitApprovalLine(held, { role: '실장', name: '박성훈' });
  assert.equal(getApprovalSummary(resubmitted).overallStatus, '결재대기');

  const s1Ok = applyApprovalAction(resubmitted, 's1', '승인', { role: '의전팀장', name: '이정수' });
  const finalOk = applyApprovalAction(s1Ok, 's2', '승인', { role: '원장', name: '김도현' }, '최종 승인');
  assert.equal(getApprovalSummary(finalOk).overallStatus, '최종승인');
  assert.equal(finalOk.verifierConfirmed, true);
});

test('verifier confirmation toggle and filtering + yearly breakdown work accurately', () => {
  const emptySeed = createInitialData(new Date(2026, 11, 5));
  assert.equal(emptySeed.tasks.length, 0);
  assert.equal(emptySeed.staffRoster.length, 0);

  const sampleTasks = [
    {
      id: 't1',
      date: '2026-12-05',
      title: '빈소 점검',
      type: '지시사항',
      category: '빈소·의전',
      priority: '긴급',
      status: '진행중',
      author: { role: '실장', name: '홍길동' },
      verifier: { role: '원장', name: '김철수' },
      verifierConfirmed: false,
      useApprovalLine: true,
      approvalLine: [{ id: 's1', stepLabel: '승인', role: '원장', name: '김철수', status: '대기' }],
    },
    {
      id: 't2',
      date: '2026-12-01',
      title: '시설 확인',
      type: '업무공유',
      category: '시설·안전',
      priority: '보통',
      status: '완료',
      author: { role: '시설팀장', name: '이영희' },
      verifier: { role: '실장', name: '홍길동' },
      verifierConfirmed: true,
      useApprovalLine: false,
      approvalLine: [],
    },
  ];

  const toggled = toggleVerifierConfirmation(sampleTasks[0], { role: '원장', name: '김철수' });
  assert.equal(toggled.verifierConfirmed, true);
  assert.ok(toggled.verifierConfirmedAt);

  const searchRes = filterTasks(sampleTasks, { search: '김철수' });
  assert.equal(searchRes.length, 1);

  const yearly = buildYearlyBreakdown(sampleTasks, 2026);
  assert.equal(yearly.length, 12);
  const dec = yearly[11];
  assert.equal(dec.month, 12);
  assert.equal(dec.total, 2);
});

test('HTTP server serves index.html and persists /api/db updates', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jinju-test-'));
  const dbPath = path.join(tmpDir, 'db.json');
  const server = createAppServer({ dbPath });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const dbRes = await fetch(`${baseUrl}/api/db`);
    assert.equal(dbRes.status, 200);
    const dbJson = await dbRes.json();
    assert.ok(Array.isArray(dbJson.tasks));
    assert.equal(dbJson.tasks.length, 0);

    // Add a task and PUT
    const newTask = {
      id: 'test_put_1',
      date: '2026-12-05',
      title: 'API 저장 테스트',
      type: '업무공유',
      category: '공지·기타',
      priority: '보통',
      status: '대기',
      author: { role: '실장', name: '박성훈' },
      verifier: { role: '원장', name: '김도현' },
      verifierConfirmed: false,
      useApprovalLine: false,
      approvalLine: [],
    };
    const putRes = await fetch(`${baseUrl}/api/db`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...dbJson,
        roles: [...(dbJson.roles || []), '부원장'],
        taskTypeConfigs: [
          { type: '업무공유', approvalPolicy: 'none', defaultTemplate: 'oneStep', customSteps: [] },
          { type: '지시사항', approvalPolicy: 'required', defaultTemplate: 'twoStep', customSteps: [] },
        ],
        tasks: [newTask, ...dbJson.tasks],
      }),
    });
    assert.equal(putRes.status, 200);

    const verifyRes = await fetch(`${baseUrl}/api/db`);
    const verifyJson = await verifyRes.json();
    assert.equal(verifyJson.tasks[0].id, 'test_put_1');
    assert.ok(verifyJson.roles.includes('부원장'));
    assert.equal(verifyJson.taskTypeConfigs?.[0]?.approvalPolicy, 'none');

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /진주장례식장 업무공유/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('role and staff management supports adding, renaming, deleting roles and updating staff', () => {
  const base = createInitialData(new Date(2026, 11, 5));
  const fixture = {
    ...base,
    staffRoster: [{ id: 'st_2', role: '실장', name: '홍길동' }],
    tasks: [
      {
        id: 'tx_1',
        date: '2026-12-05',
        title: '테스트 업무',
        author: { role: '실장', name: '홍길동' },
        assignee: { role: '실장', name: '홍길동' },
        verifier: { role: '실장', name: '홍길동' },
        approvalLine: [],
      },
    ],
  };
  assert.ok(normalizeRoles(fixture).includes('의전팀장'));

  const withRole = addRole(fixture, '부원장');
  assert.ok(withRole.roles.includes('부원장'));
  assert.throws(() => addRole(withRole, '부원장'), /이미 등록된/);

  const renamed = renameRole(withRole, '실장', '총괄실장', { updateExistingTasks: true });
  assert.ok(renamed.roles.includes('총괄실장'));
  assert.ok(!renamed.roles.includes('실장'));
  assert.ok(renamed.staffRoster.some((s) => s.role === '총괄실장' && s.name === '홍길동'));
  assert.ok(renamed.tasks.some((t) => t.verifier?.role === '총괄실장'));

  const updatedStaff = updateStaffMember(
    renamed,
    'st_2',
    { role: '부원장', name: '홍길동수정' },
    { updateExistingTasks: true }
  );
  assert.ok(updatedStaff.staffRoster.some((s) => s.id === 'st_2' && s.role === '부원장' && s.name === '홍길동수정'));
  assert.ok(updatedStaff.tasks.some((t) => t.verifier?.role === '부원장' && t.verifier?.name === '홍길동수정'));

  const afterDel = deleteRole(updatedStaff, '행정직원');
  assert.ok(!afterDel.roles.includes('행정직원'));
});

test('admin account auth (admin/admin1234) and admin account management CRUD work properly', () => {
  const base = createInitialData(new Date(2026, 11, 5));
  assert.equal(base.accounts.length, 1);
  assert.equal(base.accounts[0].username, 'admin');
  assert.equal(base.accounts[0].isAdmin, true);
  assert.ok(!base.accounts[0].passwordHash.includes('admin1234'));

  const adminAcc = authenticateAccount(base, 'admin', 'admin1234');
  assert.equal(adminAcc.username, 'admin');
  assert.throws(() => authenticateAccount(base, 'admin', 'wrong'), /비밀번호가 올바르지/);
  assert.throws(() => authenticateAccount(base, 'unknown', 'admin1234'), /존재하지 않는/);

  // Create staff account
  const withUser = createAccount(base, {
    username: 'staff01',
    password: 'pass1234',
    role: '의전팀장',
    name: '홍길동',
    isAdmin: false,
    syncToRoster: true,
  });
  assert.equal(withUser.accounts.length, 2);
  assert.ok(withUser.staffRoster.some((s) => s.role === '의전팀장' && s.name === '홍길동'));
  assert.equal(authenticateAccount(withUser, 'staff01', 'pass1234').name, '홍길동');

  // Update staff account ID & password
  const createdId = withUser.accounts.find((a) => a.username === 'staff01').id;
  const updated = updateAccount(withUser, createdId, {
    username: 'staff01_new',
    password: 'newpass99',
    role: '실장',
    name: '홍길동',
    isAdmin: false,
    active: true,
  });
  assert.throws(() => authenticateAccount(updated, 'staff01', 'pass1234'), /존재하지/);
  assert.equal(authenticateAccount(updated, 'staff01_new', 'newpass99').role, '실장');
  // updateAccount syncs matching staffRoster entry
  assert.ok(updated.staffRoster.some((s) => s.role === '실장' && s.name === '홍길동'));

  // renameRole & updateStaffMember sync matching accounts
  const roleRenamed = renameRole(updated, '실장', '수석실장');
  assert.equal(authenticateAccount(roleRenamed, 'staff01_new', 'newpass99').role, '수석실장');
  const rosterStaffId = roleRenamed.staffRoster.find((s) => s.name === '홍길동').id;
  const staffUpdated = updateStaffMember(roleRenamed, rosterStaffId, { role: '부원장', name: '홍길동B' });
  const syncedAcc = authenticateAccount(staffUpdated, 'staff01_new', 'newpass99');
  assert.equal(syncedAcc.role, '부원장');
  assert.equal(syncedAcc.name, '홍길동B');

  // Own password change
  const pwChanged = changeOwnPassword(staffUpdated, createdId, 'newpass99', 'selfpass77');
  assert.equal(authenticateAccount(pwChanged, 'staff01_new', 'selfpass77').username, 'staff01_new');

  // Cannot delete last admin
  assert.throws(() => deleteAccount(pwChanged, 'acc_admin'), /마지막 관리자/);

  // Delete staff account
  const deleted = deleteAccount(pwChanged, createdId);
  assert.equal(deleted.accounts.length, 1);
});

test('notification diff detects urgent tasks, approval turns, and comments while ignoring self updates', () => {
  const session = { role: '실장', name: '김진주' };
  const prevTasks = [
    {
      id: 't_1',
      title: '빈소 준비 지시',
      type: '지시사항',
      priority: '높음',
      useApprovalLine: true,
      approvalLine: [
        { id: 's1', stepLabel: '1차 검토', role: '의전팀장', name: '이철수', status: '대기' },
        { id: 's2', stepLabel: '2차 승인', role: '실장', name: '김진주', status: '대기' },
      ],
      comments: [],
      updatedBy: '원장 박원장',
    },
  ];

  const nextTasks = [
    {
      ...prevTasks[0],
      approvalLine: [
        { id: 's1', stepLabel: '1차 검토', role: '의전팀장', name: '이철수', status: '승인' },
        { id: 's2', stepLabel: '2차 승인', role: '실장', name: '김진주', status: '대기' },
      ],
      comments: [{ id: 'c1', role: '의전팀장', name: '이철수', text: '1차 완료했습니다.' }],
      updatedBy: '의전팀장 이철수',
    },
    {
      id: 't_2',
      title: '긴급 냉방 점검',
      type: '긴급공지',
      priority: '긴급',
      category: '시설·안전',
      author: { role: '시설팀장', name: '정우성' },
      updatedBy: '시설팀장 정우성',
    },
    {
      id: 't_3',
      title: '내가 등록한 업무',
      type: '업무공유',
      priority: '보통',
      author: { role: '실장', name: '김진주' },
      updatedBy: '실장 김진주',
    },
  ];

  const notifs = diffTasksForNotifications(prevTasks, nextTasks, session);
  assert.ok(notifs.some((n) => n.kind === 'comment' && n.taskId === 't_1'));
  assert.ok(notifs.some((n) => n.kind === 'approval' && n.taskId === 't_1'));
  assert.ok(notifs.some((n) => n.kind === 'urgent' && n.taskId === 't_2'));
  assert.ok(!notifs.some((n) => n.taskId === 't_3'));
});

test('multi-person toggle and summary helpers format assignees and verifiers cleanly', () => {
  let list = [];
  list = togglePersonInList(list, { role: '부장', name: '손현덕' });
  assert.equal(list.length, 1);
  assert.equal(formatPeopleText(list), '부장 손현덕');
  assert.deepEqual(summarizePeopleList(list), { role: '부장', name: '손현덕' });

  list = togglePersonInList(list, { role: '과장', name: '김정민' });
  assert.equal(list.length, 2);
  assert.equal(formatPeopleText(list), '부장 손현덕, 과장 김정민');
  assert.deepEqual(summarizePeopleList(list), { role: '', name: '부장 손현덕, 과장 김정민' });

  // Toggle again removes
  list = togglePersonInList(list, { role: '부장', name: '손현덕' });
  assert.equal(list.length, 1);
  assert.equal(normalizePeopleList(list)[0].name, '김정민');
});

test('per-verifier confirmation only allows matching logged-in verifier and tracks individual completion', () => {
  let task = {
    id: 'tv_1',
    date: '2026-12-05',
    title: '확인자 개별 체크 테스트',
    author: { role: '과장', name: '김정민' },
    verifiers: [
      { role: '대표이사', name: '김은종', confirmed: false, confirmedAt: '' },
      { role: '부장', name: '손현덕', confirmed: false, confirmedAt: '' },
    ],
    verifierConfirmed: false,
  };

  assert.equal(canActorConfirmVerifier(task.verifiers[0], { role: '과장', name: '김정민' }), false);
  assert.equal(canActorConfirmVerifier(task.verifiers[0], { role: '대표이사', name: '김은종' }), true);

  // Author or non-verifier cannot check on behalf of others
  assert.throws(
    () => toggleVerifierConfirmation(task, { role: '과장', name: '김정민' }, '대표이사', '김은종'),
    /본인 계정/
  );

  // Verifier 1 checks -> 1/2 confirmed, overall still false
  task = toggleVerifierConfirmation(task, { role: '대표이사', name: '김은종' }, '대표이사', '김은종');
  let vSum = getVerificationSummary(task);
  assert.equal(vSum.confirmedCount, 1);
  assert.equal(vSum.total, 2);
  assert.equal(vSum.allConfirmed, false);
  assert.equal(task.verifierConfirmed, false);
  assert.equal(vSum.verifiers[0].confirmed, true);
  assert.equal(vSum.verifiers[1].confirmed, false);

  // Verifier 2 checks -> 2/2 confirmed, overall now true
  task = toggleVerifierConfirmation(task, { role: '부장', name: '손현덕' }, '부장', '손현덕');
  vSum = getVerificationSummary(task);
  assert.equal(vSum.confirmedCount, 2);
  assert.equal(vSum.allConfirmed, true);
  assert.equal(task.verifierConfirmed, true);
});

test('per-assignee confirmation only allows matching logged-in assignee and tracks individual completion', () => {
  let task = {
    id: 'ta_1',
    date: '2026-12-05',
    title: '담당자 개별 확인 테스트',
    author: { role: '관리자', name: '관리자' },
    assignees: [
      { role: '과장', name: '김정민', confirmed: false, confirmedAt: '' },
      { role: '부장', name: '손현덕', confirmed: false, confirmedAt: '' },
    ],
  };

  assert.throws(
    () => toggleAssigneeConfirmation(task, { role: '관리자', name: '관리자' }, '과장', '김정민'),
    /본인 계정/
  );

  task = toggleAssigneeConfirmation(task, { role: '과장', name: '김정민' }, '과장', '김정민');
  let aSum = getAssigneeSummary(task);
  assert.equal(aSum.confirmedCount, 1);
  assert.equal(aSum.total, 2);
  assert.equal(aSum.allConfirmed, false);
  assert.equal(aSum.assignees[0].confirmed, true);
  assert.equal(aSum.assignees[1].confirmed, false);

  task = toggleAssigneeConfirmation(task, { role: '부장', name: '손현덕' }, '부장', '손현덕');
  aSum = getAssigneeSummary(task);
  assert.equal(aSum.confirmedCount, 2);
  assert.equal(aSum.allConfirmed, true);
});

test('dynamic approval templates adapt to custom roles and staffRoster and enforce approver identity', () => {
  const customData = {
    roles: ['대표이사', '관리이사', '상무', '부장', '과장', '대리'],
    staffRoster: [
      { id: '1', role: '대표이사', name: '김은종' },
      { id: '2', role: '관리이사', name: '박성율' },
      { id: '3', role: '상무', name: '김봉준' },
      { id: '4', role: '부장', name: '하준봉' },
    ],
  };

  const tpls = getApprovalTemplates(customData);
  assert.equal(tpls.oneStep.label, '1단계 (대표이사)');
  assert.equal(tpls.twoStep.label, '2단계 (관리이사→대표이사)');
  assert.equal(tpls.threeStep.label, '3단계 (상무→관리이사→대표이사)');
  assert.equal(tpls.fourStep.label, '4단계 (부장→상무→관리이사→대표이사)');

  const twoSteps = buildApprovalStepsFromTemplate('twoStep', customData);
  assert.equal(twoSteps.length, 2);
  assert.equal(twoSteps[0].role, '관리이사');
  assert.equal(twoSteps[0].name, '박성율');
  assert.equal(twoSteps[1].role, '대표이사');
  assert.equal(twoSteps[1].name, '김은종');

  const fourSteps = buildApprovalStepsFromTemplate('fourStep', customData);
  assert.equal(fourSteps.length, 4);
  assert.deepEqual(
    fourSteps.map((s) => `${s.role} ${s.name}`),
    ['부장 하준봉', '상무 김봉준', '관리이사 박성율', '대표이사 김은종']
  );

  assert.equal(canActorActOnApprovalStep(fourSteps[0], { role: '부장', name: '하준봉' }), true);
  assert.equal(canActorActOnApprovalStep(fourSteps[0], { role: '관리자', name: '관리자' }), false);
});

test('task type approval policies support none/optional/required, custom approval lines, and staff updates', () => {
  let data = {
    roles: ['대표이사', '관리이사', '부장'],
    staffRoster: [
      { id: 'st1', role: '대표이사', name: '김은종' },
      { id: 'st2', role: '관리이사', name: '박성율' },
      { id: 'st3', role: '부장', name: '손현덕' },
    ],
    tasks: [],
  };

  // Defaults: 업무공유=none, 지시사항=required, 인수인계=none, 긴급공지=optional
  assert.equal(getTaskTypeConfig(data, '업무공유').approvalPolicy, 'none');
  assert.equal(getTaskTypeConfig(data, '지시사항').approvalPolicy, 'required');
  assert.equal(getTaskTypeConfig(data, '인수인계').approvalPolicy, 'none');
  assert.equal(getTaskTypeConfig(data, '긴급공지').approvalPolicy, 'optional');
  assert.deepEqual(getTaskTypes(data), ['업무공유', '지시사항', '인수인계', '긴급공지']);

  // Add custom task type with custom approval line
  data = addTaskTypeConfig(data, {
    type: '발주·지출',
    approvalPolicy: 'required',
    defaultTemplate: 'custom',
    customSteps: [
      { stepLabel: '1차 검토', role: '관리이사', name: '박성율' },
      { stepLabel: '최종 승인', role: '대표이사', name: '김은종' },
    ],
  });
  assert.ok(getTaskTypes(data).includes('발주·지출'));

  const customLine = buildDefaultApprovalLineForType(data, '발주·지출');
  assert.equal(customLine.length, 2);
  assert.equal(customLine[0].role, '관리이사');
  assert.equal(customLine[0].name, '박성율');
  assert.equal(customLine[1].name, '김은종');

  // Update policy & propagate staff rename into taskTypeConfigs.customSteps
  data = updateTaskTypeConfig(data, '긴급공지', { approvalPolicy: 'none' });
  assert.equal(getTaskTypeConfig(data, '긴급공지').approvalPolicy, 'none');

  data = updateStaffMember(data, 'st2', { role: '전무이사', name: '박성율2' });
  const updatedCfg = getTaskTypeConfig(data, '발주·지출');
  assert.equal(updatedCfg.customSteps[0].role, '전무이사');
  assert.equal(updatedCfg.customSteps[0].name, '박성율2');

  // Delete custom task type
  data = deleteTaskTypeConfig(data, '발주·지출');
  assert.ok(!getTaskTypes(data).includes('발주·지출'));
  assert.ok(normalizeTaskTypeConfigs(data).length >= 4);
});

test('sortApprovalStepsByRole orders clicked staff bottom-up by role hierarchy and preserves equal ranks', () => {
  const data = {
    roles: ['대표이사', '관리이사', '상무', '부장', '과장', '대리'],
  };

  // User clicks higher ranks first, then lower ranks, plus two equal-rank 부장s
  const clicked = [
    { id: '1', stepLabel: '1차 결재', role: '대표이사', name: '김은종' },
    { id: '2', stepLabel: '2차 결재', role: '상무', name: '김봉준' },
    { id: '3', stepLabel: '3차 결재', role: '부장', name: '손현덕' },
    { id: '4', stepLabel: '4차 결재', role: '관리이사', name: '박성율' },
    { id: '5', stepLabel: '5차 결재', role: '대리', name: '윤미숙' },
    { id: '6', stepLabel: '6차 결재', role: '부장', name: '하준봉' },
  ];

  const sorted = sortApprovalStepsByRole(clicked, data);
  assert.deepEqual(
    sorted.map((s) => `${s.role} ${s.name}`),
    [
      '대리 윤미숙',
      '부장 손현덕',
      '부장 하준봉',
      '상무 김봉준',
      '관리이사 박성율',
      '대표이사 김은종',
    ]
  );
  assert.deepEqual(
    sorted.map((s) => s.stepLabel),
    ['1차 확인', '2차 검토', '3차 검토', '4차 검토', '5차 검토', '최종 승인']
  );
});

test('only task author can edit, and only author or admin account can delete', () => {
  const staffTask = {
    id: 'tp_1',
    author: { accountId: 'acc_kim', role: '과장', name: '김정민' },
  };
  const legacyAdminTask = {
    id: 'tp_2',
    author: { role: '관리자', name: '관리자' },
  };

  const authorSession = { accountId: 'acc_kim', role: '과장', name: '김정민', isAdmin: false };
  const otherStaffSession = { accountId: 'acc_son', role: '부장', name: '손현덕', isAdmin: false };
  const adminSession = { accountId: 'acc_admin', role: '관리자', name: '관리자', isAdmin: true };

  // Author can edit & delete own task
  assert.equal(canActorEditTask(staffTask, authorSession), true);
  assert.equal(canActorDeleteTask(staffTask, authorSession), true);

  // Other non-admin staff can neither edit nor delete
  assert.equal(canActorEditTask(staffTask, otherStaffSession), false);
  assert.equal(canActorDeleteTask(staffTask, otherStaffSession), false);

  // Admin cannot edit another author's task, but CAN delete any task
  assert.equal(canActorEditTask(staffTask, adminSession), false);
  assert.equal(canActorDeleteTask(staffTask, adminSession), true);

  // Legacy task authored by admin matches admin for both edit & delete
  assert.equal(canActorEditTask(legacyAdminTask, adminSession), true);
  assert.equal(canActorDeleteTask(legacyAdminTask, adminSession), true);
  assert.equal(canActorEditTask(legacyAdminTask, otherStaffSession), false);
  assert.equal(canActorDeleteTask(legacyAdminTask, otherStaffSession), false);

  // Task card renders delete button directly for author and admin, not other non-admin users
  const cardInput = {
    ...staffTask,
    date: '2026-12-07',
    title: '테스트 업무',
    type: '업무공유',
    category: '빈소·의전',
    priority: '보통',
    status: '대기',
  };
  assert.ok(renderTaskCard(cardInput, { session: authorSession }).includes('data-action="delete-task"'));
  assert.ok(renderTaskCard(cardInput, { session: adminSession }).includes('data-action="delete-task"'));
  assert.ok(!renderTaskCard(cardInput, { session: otherStaffSession }).includes('data-action="delete-task"'));
});

test('buildPushEventForTaskAction targets exact recipients and broadcasts urgent tasks', () => {
  const actor = { accountId: 'acc_son', role: '부장', name: '손현덕' };
  const sampleTask = {
    id: 'task_100',
    title: '빈소 냉방 점검',
    priority: '일반',
    author: { role: '관리이사', name: '박성율' },
    assignees: [{ role: '과장', name: '김정민' }, { role: '부장', name: '손현덕' }],
    verifiers: [{ role: '관리이사', name: '박성율' }],
    useApprovalLine: true,
    approvalLine: [
      { id: 's1', stepLabel: '1차 검토', role: '부장', name: '하준봉', status: '대기' },
      { id: 's2', stepLabel: '최종 승인', role: '대표이사', name: '김은종', status: '대기' },
    ],
  };

  const createNormal = buildPushEventForTaskAction('create', sampleTask, actor);
  assert.equal(createNormal.broadcastExceptSender, false);
  assert.deepEqual(
    createNormal.targetPeople.map((p) => p.name).sort(),
    ['김정민', '하준봉'].sort()
  );
  assert.equal(createNormal.senderAccountId, 'acc_son');

  const urgentTask = { ...sampleTask, priority: '긴급' };
  const createUrgent = buildPushEventForTaskAction('create', urgentTask, actor);
  assert.equal(createUrgent.broadcastExceptSender, true);
  assert.match(createUrgent.title, /긴급 업무/);

  const midApproveTask = {
    ...sampleTask,
    approvalLine: [
      { id: 's1', stepLabel: '1차 검토', role: '부장', name: '하준봉', status: '승인' },
      { id: 's2', stepLabel: '최종 승인', role: '대표이사', name: '김은종', status: '대기' },
    ],
  };
  const nextTurn = buildPushEventForTaskAction('approve_step', midApproveTask, {
    accountId: 'acc_ha',
    role: '부장',
    name: '하준봉',
  });
  assert.deepEqual(nextTurn.targetPeople, [{ role: '대표이사', name: '김은종' }]);

  const finalApproveTask = {
    ...sampleTask,
    approvalLine: [
      { id: 's1', stepLabel: '1차 검토', role: '부장', name: '하준봉', status: '승인' },
      { id: 's2', stepLabel: '최종 승인', role: '대표이사', name: '김은종', status: '승인' },
    ],
  };
  const finalPush = buildPushEventForTaskAction('approve_step', finalApproveTask, {
    accountId: 'acc_kim_ceo',
    role: '대표이사',
    name: '김은종',
  });
  assert.deepEqual(finalPush.targetPeople, [{ role: '관리이사', name: '박성율' }]);

  const holdPush = buildPushEventForTaskAction('hold_step', sampleTask, actor, { reason: '비용 재확인' });
  assert.deepEqual(holdPush.targetPeople, [{ role: '관리이사', name: '박성율' }]);
  assert.match(holdPush.body, /비용 재확인/);

  const resubmitPush = buildPushEventForTaskAction('resubmit', sampleTask, {
    accountId: 'acc_park',
    role: '관리이사',
    name: '박성율',
  });
  assert.deepEqual(resubmitPush.targetPeople, [{ role: '부장', name: '하준봉' }]);

  const commentPush = buildPushEventForTaskAction('comment', sampleTask, actor, { commentText: '확인 부탁드립니다' });
  const commentNames = commentPush.targetPeople.map((p) => p.name);
  assert.ok(!commentNames.includes('손현덕'));
  assert.ok(commentNames.includes('박성율'));
  assert.ok(commentNames.includes('김정민'));

  const confirmPush = buildPushEventForTaskAction('confirm', sampleTask, {
    accountId: 'acc_kjm',
    role: '과장',
    name: '김정민',
  });
  assert.deepEqual(confirmPush.targetPeople, [{ role: '관리이사', name: '박성율' }]);
});

test('requestBrowserNotificationPermissionDetailed handles promise, callback, and hanging webview timeouts', async () => {
  const prevWindow = globalThis.window;
  try {
    // 1. Promise-based browser
    globalThis.window = {
      Notification: {
        permission: 'default',
        requestPermission: () => Promise.resolve('granted'),
      },
    };
    const promiseRes = await requestBrowserNotificationPermissionDetailed({ timeoutMs: 200 });
    assert.deepEqual(promiseRes, { permission: 'granted', timedOut: false });

    // 2. Callback-only browser
    globalThis.window = {
      Notification: {
        permission: 'default',
        requestPermission: (cb) => {
          setTimeout(() => cb('denied'), 10);
        },
      },
    };
    const cbRes = await requestBrowserNotificationPermissionDetailed({ timeoutMs: 200 });
    assert.deepEqual(cbRes, { permission: 'denied', timedOut: false });

    // 3. Hanging webview times out safely and still triggers onSettled if later granted
    let lateSeen = '';
    globalThis.window = {
      Notification: {
        permission: 'default',
        requestPermission: () =>
          new Promise((resolve) => {
            setTimeout(() => resolve('granted'), 60);
          }),
      },
    };
    const timedOutRes = await requestBrowserNotificationPermissionDetailed({
      timeoutMs: 20,
      onSettled: (p) => {
        lateSeen = p;
      },
    });
    assert.deepEqual(timedOutRes, { permission: 'default', timedOut: true });
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(lateSeen, 'granted');

    // 4. Native Capacitor PushNotifications plugin path
    globalThis.window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          PushNotifications: {
            checkPermissions: async () => ({ receive: 'prompt' }),
            requestPermissions: async () => ({ receive: 'granted' }),
          },
        },
      },
    };
    assert.equal(isCapacitorNative(), true);
    const nativeRes = await requestBrowserNotificationPermissionDetailed();
    assert.deepEqual(nativeRes, { permission: 'granted', timedOut: false });
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

test('parseYedamDashboardHtml parses rooms, deceased info, mourners, and detects updates', () => {
  const sampleHtml = `
    <div style="display:flex;">
      <div class="item-wrap" data-id="9117148" data-room="2층2호실" data-state="onair">
        <div class="item-body"><div class="section-title"><div class="zone-title">2층2호실</div></div>
          <div class="section-info">
            <div class="zone-photo"><img src="/data/obituary/20261206_photo.jpg" class="photo"></div>
            <div class="zone-info">
              <div><span class="info-title">고인명 :</span><span class="info-content">정월근(77세/남)</span></div>
              <div><span class="info-title">입관일 :</span><span class="info-content">12월 07일 10시 00분</span></div>
              <div><span class="info-title">발인일 :</span><span class="info-content">12월 08일 08시 00분</span></div>
              <div><span class="info-title">장지(화장장) :</span><span class="info-content">진주안락공원&gt;사천 선영</span></div>
            </div>
          </div>
          <div class="section-sangju"><table>
            <tr><td>아들</td><td class="sangju-name"><span class='sangju-name-division'>정홍섭</span></td></tr>
            <tr><td>손</td><td class="sangju-name"><span class='sangju-name-division'>정희원</span><span class='sangju-name-division'>정희윤</span></td></tr>
          </table></div>
        </div>
      </div>
    </div>
  `;

  const rooms = parseYedamDashboardHtml(sampleHtml);
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].id, '9117148');
  assert.equal(rooms[0].room, '2층2호실');
  assert.equal(rooms[0].state, 'onair');
  assert.equal(rooms[0].stateLabel, '빈소 운영중');
  assert.equal(rooms[0].photoUrl, 'https://yedam15444858.com/data/obituary/20261206_photo.jpg');
  assert.equal(rooms[0].deceased, '정월근(77세/남)');
  assert.equal(rooms[0].casketTime, '12월 07일 10시 00분');
  assert.equal(rooms[0].burialTime, '12월 08일 08시 00분');
  assert.equal(rooms[0].burialPlace, '진주안락공원>사천 선영');
  assert.deepEqual(rooms[0].mourners, [
    { relation: '아들', names: ['정홍섭'] },
    { relation: '손', names: ['정희원', '정희윤'] },
  ]);

  const sig1 = buildFuneralSnapshotSignature(rooms);
  const sig2 = buildFuneralSnapshotSignature([{ ...rooms[0], state: 'standby' }]);
  assert.notEqual(sig1, sig2);
  assert.deepEqual(parseYedamDashboardHtml('<div>empty</div>'), []);
});

test('only comment author or admin account can delete a comment', () => {
  const commentWithId = {
    id: 'cmt_1',
    accountId: 'acc_kim',
    role: '과장',
    name: '김정민',
    text: '확인했습니다.',
  };
  const legacyComment = {
    id: 'cmt_2',
    role: '과장',
    name: '김정민',
    text: '기존 댓글입니다.',
  };

  const authorSession = { accountId: 'acc_kim', role: '과장', name: '김정민', isAdmin: false };
  const otherSession = { accountId: 'acc_son', role: '부장', name: '손현덕', isAdmin: false };
  const adminSession = { accountId: 'acc_admin', role: '관리자', name: '관리자', isAdmin: true };

  assert.equal(canActorDeleteComment(commentWithId, authorSession), true);
  assert.equal(canActorDeleteComment(commentWithId, adminSession), true);
  assert.equal(canActorDeleteComment(commentWithId, otherSession), false);

  assert.equal(canActorDeleteComment(legacyComment, authorSession), true);
  assert.equal(canActorDeleteComment(legacyComment, adminSession), true);
  assert.equal(canActorDeleteComment(legacyComment, otherSession), false);
});

test('department management CRUD syncs roster, accounts, and tasks', () => {
  const seed = createInitialData();
  assert.equal(COMMON_DEPARTMENT, '진주장례식장');
  assert.deepEqual(DEFAULT_DEPARTMENTS, ['사무실', '조리부']);
  assert.deepEqual(normalizeDepartments(seed), DEFAULT_DEPARTMENTS);
  assert.equal(normalizeTaskDepartment(''), '진주장례식장');
  assert.equal(normalizeTaskDepartment('공통'), '진주장례식장');
  assert.equal(normalizeTaskDepartment('대표이사'), '진주장례식장');
  assert.equal(normalizeTaskDepartment('관리이사'), '진주장례식장');
  assert.equal(normalizeTaskDepartment('사무실'), '사무실');
  // Legacy executive/common department entries are cleaned from normalized list
  assert.deepEqual(
    normalizeDepartments({ departments: ['대표이사', '관리이사', '사무실', '조리부'] }),
    ['사무실', '조리부']
  );

  const added = addDepartment(seed, '시설관리팀');
  assert.ok(normalizeDepartments(added).includes('시설관리팀'));
  // Duplicate or reserved insert throws
  assert.throws(() => addDepartment(added, '시설관리팀'), /이미 등록된 부서/);
  assert.throws(() => addDepartment(added, '진주장례식장'), /기본 예약 이름/);

  const withData = {
    ...added,
    staffRoster: [
      ...(added.staffRoster || []),
      { role: '과장', name: '김시설', department: '시설관리팀' },
    ],
    accounts: [
      ...(added.accounts || []),
      { id: 'acc_fac', username: 'fac1', role: '과장', name: '김시설', department: '시설관리팀', isAdmin: false },
    ],
    tasks: [
      { id: 't_fac', title: '보일러 점검', department: '시설관리팀', scope: 'daily', date: '2026-12-07' },
    ],
  };

  const renamed = renameDepartment(withData, '시설관리팀', '시설부');
  assert.ok(renamed.departments.includes('시설부'));
  assert.ok(!renamed.departments.includes('시설관리팀'));
  assert.equal(renamed.staffRoster.find((s) => s.name === '김시설').department, '시설부');
  assert.equal(renamed.accounts.find((a) => a.id === 'acc_fac').department, '시설부');
  assert.equal(renamed.tasks.find((t) => t.id === 't_fac').department, '시설부');

  const deleted = deleteDepartment(renamed, '시설부');
  assert.ok(!deleted.departments.includes('시설부'));
  assert.equal(deleted.staffRoster.find((s) => s.name === '김시설').department, '');
  assert.equal(deleted.accounts.find((a) => a.id === 'acc_fac').department, '');
  assert.equal(deleted.tasks.find((t) => t.id === 't_fac').department, '진주장례식장');
});

test('renderPeopleButtonPicker shows all departments for 진주장례식장 and only matching staff for each department', () => {
  const roster = [
    { role: '대표이사', name: '김은종', department: '' },
    { role: '상무', name: '김봉준', department: '사무실' },
    { role: '부장', name: '손현덕', department: '사무실' },
    { role: '부장', name: '하명자', department: '조리부' },
    { role: '대리', name: '김숙자', department: '조리부' },
  ];
  const opts = {
    fieldKey: 'verifiers',
    title: '확인자 *',
    selectedList: [],
    roster,
    roles: ['대표이사', '상무', '부장', '대리'],
    departments: ['사무실', '조리부'],
  };

  const allHtml = renderPeopleButtonPicker({ ...opts, selectedDepartment: '진주장례식장' });
  const mainGridAll = allHtml.split('<details')[0];
  assert.ok(mainGridAll.includes('김은종'));
  assert.ok(mainGridAll.includes('김봉준'));
  assert.ok(mainGridAll.includes('하명자'));

  const officeHtml = renderPeopleButtonPicker({ ...opts, selectedDepartment: '사무실' });
  const mainGridOffice = officeHtml.split('<details')[0];
  assert.ok(mainGridOffice.includes('김봉준'));
  assert.ok(mainGridOffice.includes('손현덕'));
  assert.ok(!mainGridOffice.includes('하명자'));
  assert.ok(!mainGridOffice.includes('김은종'));

  const kitchenHtml = renderPeopleButtonPicker({ ...opts, selectedDepartment: '조리부' });
  const mainGridKitchen = kitchenHtml.split('<details')[0];
  assert.ok(mainGridKitchen.includes('하명자'));
  assert.ok(mainGridKitchen.includes('김숙자'));
  assert.ok(!mainGridKitchen.includes('김봉준'));
  assert.ok(!mainGridKitchen.includes('손현덕'));

  // Author is excluded from assignees picker buttons, bulk counts, and selected chips
  const assigneeWithoutAuthor = renderPeopleButtonPicker({
    ...opts,
    fieldKey: 'assignees',
    title: '담당자 (수행자)',
    selectedList: [{ role: '부장', name: '손현덕' }, { role: '상무', name: '김봉준' }],
    selectedDepartment: '사무실',
    excludePerson: { role: '부장', name: '손현덕' },
  });
  const mainAssignee = assigneeWithoutAuthor.split('<details')[0];
  assert.ok(!mainAssignee.includes('손현덕'));
  assert.ok(mainAssignee.includes('김봉준'));
  assert.ok(mainAssignee.includes('+ 사무실 (1명)'));
});

test('department visibility scopes non-executives to checked verifiers/assignees/approvers while executives and admin see all', () => {
  const data = {
    departments: [...DEFAULT_DEPARTMENTS],
    staffRoster: [
      { role: '대표이사', name: '김대표', department: '대표이사' },
      { role: '관리이사', name: '박이사', department: '관리이사' },
      { role: '과장', name: '이사무', department: '사무실' },
      { role: '대리', name: '한사무', department: '사무실' },
      { role: '조리사', name: '최조리', department: '조리부' },
      { role: '조리원', name: '강조리', department: '조리부' },
    ],
    accounts: [],
  };

  const adminActor = { accountId: 'acc_admin', role: '관리자', name: '관리자', isAdmin: true };
  const ceoActor = { accountId: 'acc_ceo', role: '대표이사', name: '김대표', department: '대표이사', isAdmin: false };
  const dirActor = { accountId: 'acc_dir', role: '관리이사', name: '박이사', department: '관리이사', isAdmin: false };
  const officeCheckedActor = { accountId: 'acc_office', role: '과장', name: '이사무', department: '사무실', isAdmin: false };
  const officeUncheckedActor = { accountId: 'acc_office2', role: '대리', name: '한사무', department: '사무실', isAdmin: false };
  const kitchenActor = { accountId: 'acc_kitchen', role: '조리사', name: '최조리', department: '조리부', isAdmin: false };
  const kitchenUncheckedActor = { accountId: 'acc_kitchen2', role: '조리원', name: '강조리', department: '조리부', isAdmin: false };

  assert.equal(canActorViewAllDepartments(adminActor, data), true);
  assert.equal(canActorViewAllDepartments(ceoActor, data), true);
  assert.equal(canActorViewAllDepartments(dirActor, data), true);
  assert.equal(canActorViewAllDepartments(officeCheckedActor, data), false);
  assert.equal(canActorViewAllDepartments(kitchenActor, data), false);

  const tasks = [
    {
      id: 't_common_for_office',
      title: '전체 공지(확인자 지정)',
      department: '공통',
      author: { role: '관리이사', name: '박이사' },
      verifiers: [{ role: '과장', name: '이사무', confirmed: false }],
    },
    {
      id: 't_office',
      title: '사무실 정산',
      department: '사무실',
      author: { role: '과장', name: '이사무' },
    },
    {
      id: 't_kitchen',
      title: '주방 식자재 발주',
      department: '조리부',
      author: { role: '조리사', name: '최조리' },
    },
    {
      id: 't_kitchen_checked_office',
      title: '주방→사무실 확인 요청',
      department: '조리부',
      author: { role: '조리사', name: '최조리' },
      verifiers: [{ role: '과장', name: '이사무', confirmed: false }],
    },
  ];

  // Admin, CEO, Director see all tasks regardless of verifier checkmarks
  assert.equal(filterTasksForActor(tasks, adminActor, data).length, 4);
  assert.equal(filterTasksForActor(tasks, ceoActor, data).length, 4);
  assert.equal(filterTasksForActor(tasks, dirActor, data).length, 4);

  // Checked office employee sees tasks she authored or is checked on (including cross-dept kitchen task)
  const officeCheckedIds = filterTasksForActor(tasks, officeCheckedActor, data).map((t) => t.id);
  assert.deepEqual(officeCheckedIds, ['t_common_for_office', 't_office', 't_kitchen_checked_office']);

  // Unchecked office employee sees NONE (even same-dept or 공통)
  assert.deepEqual(filterTasksForActor(tasks, officeUncheckedActor, data), []);

  // Kitchen author sees her own tasks; unchecked kitchen coworker sees NONE
  const kitchenIds = filterTasksForActor(tasks, kitchenActor, data).map((t) => t.id);
  assert.deepEqual(kitchenIds, ['t_kitchen', 't_kitchen_checked_office']);
  assert.deepEqual(filterTasksForActor(tasks, kitchenUncheckedActor, data), []);

  // Filter by explicit department
  const onlyKitchen = filterTasks(tasks, { department: '조리부' });
  assert.deepEqual(onlyKitchen.map((t) => t.id), ['t_kitchen', 't_kitchen_checked_office']);
  assert.equal(canActorViewTask(tasks[2], officeCheckedActor, data), false);
});

test('diffTasksForNotifications and urgent create push respect checked verifiers and executives', () => {
  const data = {
    departments: [...DEFAULT_DEPARTMENTS],
    staffRoster: [
      { role: '대표이사', name: '김대표', department: '대표이사' },
      { role: '관리이사', name: '박이사', department: '관리이사' },
      { role: '과장', name: '이사무', department: '사무실' },
      { role: '대리', name: '한사무', department: '사무실' },
      { role: '조리사', name: '최조리', department: '조리부' },
      { role: '조리원', name: '강조리', department: '조리부' },
    ],
    accounts: [],
  };

  const officeCheckedSession = { role: '과장', name: '이사무', department: '사무실', isAdmin: false };
  const officeUncheckedSession = { role: '대리', name: '한사무', department: '사무실', isAdmin: false };
  const kitchenCheckedSession = { role: '조리사', name: '최조리', department: '조리부', isAdmin: false };
  const kitchenUncheckedSession = { role: '조리원', name: '강조리', department: '조리부', isAdmin: false };
  const dirSession = { role: '관리이사', name: '박이사', department: '관리이사', isAdmin: false };

  const urgentKitchenTask = {
    id: 't_urgent_kitchen',
    title: '주방 냉장고 긴급 점검',
    department: '조리부',
    priority: '긴급',
    type: '지시',
    author: { role: '관리이사', name: '박이사' },
    assignees: [{ role: '조리사', name: '최조리', confirmed: false }],
    verifiers: [{ role: '과장', name: '이사무', confirmed: false }],
    approvalLine: [],
  };

  assert.equal(diffTasksForNotifications([], [urgentKitchenTask], officeCheckedSession, data).length, 1);
  assert.equal(diffTasksForNotifications([], [urgentKitchenTask], officeUncheckedSession, data).length, 0);
  assert.equal(diffTasksForNotifications([], [urgentKitchenTask], kitchenCheckedSession, data).length, 1);
  assert.equal(diffTasksForNotifications([], [urgentKitchenTask], kitchenUncheckedSession, data).length, 0);

  const urgentPush = buildPushEventForTaskAction('create', urgentKitchenTask, dirSession, { data });
  const targetNames = urgentPush.targetPeople.map((p) => p.name);
  assert.ok(targetNames.includes('김대표'));
  assert.ok(targetNames.includes('최조리'));
  assert.ok(targetNames.includes('이사무'));
  assert.ok(!targetNames.includes('한사무'));
  assert.ok(!targetNames.includes('강조리'));
});

test('getUnconfirmedTasksForActor and renderUnconfirmedTasksModal surface unconfirmed verifier/assignee tasks', () => {
  const data = {
    departments: [...DEFAULT_DEPARTMENTS],
    staffRoster: [
      { role: '과장', name: '김정민', department: '사무실' },
      { role: '부장', name: '손현덕', department: '사무실' },
    ],
    accounts: [],
    tasks: [
      {
        id: 't_old_unconfirmed',
        date: '2026-12-08',
        createdAt: '2026-12-08T09:00:00.000Z',
        title: '이전 미확인 문서',
        department: '사무실',
        type: '업무공유',
        priority: '보통',
        author: { role: '부장', name: '손현덕' },
        verifiers: [{ role: '과장', name: '김정민', confirmed: false }],
      },
      {
        id: 't_already_confirmed',
        date: '2026-12-09',
        createdAt: '2026-12-09T09:00:00.000Z',
        title: '이미 확인한 문서',
        department: '사무실',
        type: '업무공유',
        priority: '보통',
        author: { role: '부장', name: '손현덕' },
        verifiers: [{ role: '과장', name: '김정민', confirmed: true }],
      },
      {
        id: 't_new_assignee_unconfirmed',
        date: '2026-12-10',
        createdAt: '2026-12-10T08:00:00.000Z',
        title: '최신 담당 미확인 문서',
        department: '사무실',
        type: '지시사항',
        priority: '긴급',
        author: { role: '부장', name: '손현덕' },
        assignees: [{ role: '과장', name: '김정민', confirmed: false }],
      },
    ],
  };

  const session = { role: '과장', name: '김정민', department: '사무실', isAdmin: false };
  const unconfirmed = getUnconfirmedTasksForActor(data.tasks, session, data);
  assert.deepEqual(
    unconfirmed.map((t) => t.id),
    ['t_new_assignee_unconfirmed', 't_old_unconfirmed']
  );

  const modalHtml = renderUnconfirmedTasksModal({
    unconfirmedOpen: true,
    session,
    data,
  });
  assert.ok(modalHtml.includes('미확인 문서 안내 (2건)'));
  assert.ok(modalHtml.includes('최신 담당 미확인 문서'));
  assert.ok(modalHtml.includes('이전 미확인 문서'));
  assert.ok(!modalHtml.includes('이미 확인한 문서'));
  assert.ok(modalHtml.includes('data-action="toggle-assignee-confirm"'));
  assert.ok(modalHtml.includes('data-action="toggle-confirm"'));

  const closedHtml = renderUnconfirmedTasksModal({ unconfirmedOpen: false, session, data });
  assert.equal(closedHtml, '');
});

test('monthly view orders dates and tasks newest-first', () => {
  const tasks = [
    {
      id: 'm_01',
      date: '2026-12-01',
      createdAt: '2026-12-01T08:00:00.000Z',
      title: '12월 1일 문서',
      department: '진주장례식장',
      type: '업무공유',
      category: '빈소·의전',
      priority: '보통',
      status: '대기',
      author: { role: '관리자', name: '관리자' },
    },
    {
      id: 'm_10_early',
      date: '2026-12-10',
      createdAt: '2026-12-10T07:00:00.000Z',
      title: '12월 10일 오전 문서',
      department: '진주장례식장',
      type: '업무공유',
      category: '빈소·의전',
      priority: '보통',
      status: '대기',
      author: { role: '관리자', name: '관리자' },
    },
    {
      id: 'm_10_late',
      date: '2026-12-10',
      createdAt: '2026-12-10T11:00:00.000Z',
      title: '12월 10일 최신 문서',
      department: '진주장례식장',
      type: '업무공유',
      category: '빈소·의전',
      priority: '보통',
      status: '대기',
      author: { role: '관리자', name: '관리자' },
    },
  ];

  assert.deepEqual(
    sortTasksNewestFirst(tasks).map((t) => t.id),
    ['m_10_late', 'm_10_early', 'm_01']
  );

  const monthlyHtml = renderMonthlyView({
    selectedYear: 2026,
    selectedMonth: 12,
    selectedDate: '2026-12-10',
    todayISO: '2026-12-10',
    monthlySubMode: 'list',
    filters: { search: '', department: '전체', type: '전체', category: '전체', status: '전체' },
    session: { role: '관리자', name: '관리자', isAdmin: true },
    data: { departments: [...DEFAULT_DEPARTMENTS], tasks },
  });

  const idxLate = monthlyHtml.indexOf('12월 10일 최신 문서');
  const idxEarly = monthlyHtml.indexOf('12월 10일 오전 문서');
  const idxOld = monthlyHtml.indexOf('12월 1일 문서');
  assert.ok(idxLate !== -1 && idxEarly !== -1 && idxOld !== -1);
  assert.ok(idxLate < idxEarly);
  assert.ok(idxEarly < idxOld);
});

test('syncUnconfirmedNotification maintains unconfirmed document alert entry in notifications', () => {
  const existing = [{ id: 'n_1', kind: 'info', title: '기존 알림', read: true }];
  const unconfirmed = [
    { id: 't_1', title: '식자재 점검', priority: '보통', createdAt: '2026-12-10T01:00:00.000Z' },
    { id: 't_2', title: '빈소 긴급 요청', priority: '긴급', createdAt: '2026-12-10T02:00:00.000Z' },
  ];

  const added = syncUnconfirmedNotification(existing, unconfirmed);
  assert.equal(added.changed, true);
  assert.equal(added.notifications[0].id, 'unconfirmed_alert');
  assert.equal(added.notifications[0].read, false);
  assert.match(added.notifications[0].title, /확인하지 않은 문서가 있습니다 \(2건\)/);

  // Marking as read stays read while unconfirmed set is unchanged
  const markedRead = added.notifications.map((n) =>
    n.id === 'unconfirmed_alert' ? { ...n, read: true } : n
  );
  const unchanged = syncUnconfirmedNotification(markedRead, unconfirmed);
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.notifications[0].read, true);

  // Once all confirmed, unconfirmed_alert is removed cleanly
  const cleared = syncUnconfirmedNotification(unchanged.notifications, []);
  assert.equal(cleared.changed, true);
  assert.equal(cleared.notifications.length, 1);
  assert.equal(cleared.notifications[0].id, 'n_1');
});

test('buildFuneralRoomPeopleDefaults assigns all kitchen + non-bujang office (excluding author) and verifies with office sangmu + director', () => {
  const roster = [
    { role: '대표이사', name: '김은종', department: '' },
    { role: '관리이사', name: '박성율', department: '' },
    { role: '상무', name: '김봉준', department: '사무실' },
    { role: '부장', name: '하준봉', department: '사무실' },
    { role: '부장', name: '손현덕', department: '사무실' },
    { role: '과장', name: '김정민', department: '사무실' },
    { role: '대리', name: '윤미숙', department: '사무실' },
    { role: '[조리부]부장', name: '하명자', department: '조리부' },
    { role: '[조리부]과장', name: '김성희', department: '조리부' },
    { role: '[조리부]대리', name: '정선애', department: '조리부' },
  ];

  // Author is 과장 김정민 (사무실)
  const officeAuthorRes = buildFuneralRoomPeopleDefaults(roster, { role: '과장', name: '김정민' });
  assert.deepEqual(
    officeAuthorRes.assignees.map((p) => p.name),
    ['김봉준', '윤미숙', '하명자', '김성희', '정선애']
  );
  assert.deepEqual(
    officeAuthorRes.verifiers.map((p) => p.name),
    ['박성율', '김봉준']
  );

  // Author is [조리부]대리 정선애 (조리부)
  const kitchenAuthorRes = buildFuneralRoomPeopleDefaults(roster, { role: '[조리부]대리', name: '정선애' });
  assert.deepEqual(
    kitchenAuthorRes.assignees.map((p) => p.name),
    ['김봉준', '김정민', '윤미숙', '하명자', '김성희']
  );
  assert.deepEqual(
    kitchenAuthorRes.verifiers.map((p) => p.name),
    ['박성율', '김봉준']
  );

  // Rendered task form modal shows selected chips cleanly (no empty notice)
  const formHtml = renderTaskFormModal({
    session: { role: '과장', name: '김정민', isAdmin: false },
    data: { staffRoster: roster, roles: ['대표이사', '관리이사', '상무', '부장', '과장', '대리'], departments: ['사무실', '조리부'], taskTypeConfigs: [] },
    formDraft: {
      id: null,
      date: '2026-12-14',
      type: '업무공유',
      department: '진주장례식장',
      category: '빈소·의전',
      priority: '보통',
      status: '대기',
      location: '2층2호실',
      title: '[2층2호실] ',
      content: '',
      author: { role: '과장', name: '김정민' },
      assignees: officeAuthorRes.assignees,
      verifiers: officeAuthorRes.verifiers,
      useApprovalLine: false,
      approvalLine: [],
    },
  });
  assert.ok(formHtml.includes('5명 선택됨'));
  assert.ok(formHtml.includes('2명 선택됨'));
  assert.ok(!formHtml.includes('선택된 인원이 없습니다.'));
});
