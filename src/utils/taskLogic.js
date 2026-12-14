/**
 * 진주장례식장 업무공유 & 지시사항 결재라인 핵심 도메인 로직
 */

import { formatTimestamp, getYearMonthPrefix } from './date.js';

export const DEFAULT_ROLES = [
  '대표',
  '원장',
  '실장',
  '의전팀장',
  '의전담당',
  '시설관리팀장',
  '시설담당',
  '상담실장',
  '조리실장',
  '당직자',
  '행정직원',
];

export const ROLES = DEFAULT_ROLES;

export const DEFAULT_DEPARTMENTS = ['사무실', '조리부'];
export const COMMON_DEPARTMENT = '진주장례식장';
export const EXECUTIVE_DEPARTMENTS = ['대표이사', '관리이사'];
const RESERVED_DEPARTMENT_NAMES = new Set([
  COMMON_DEPARTMENT,
  '공통',
  '전체',
  ...EXECUTIVE_DEPARTMENTS,
]);

export function normalizeTaskDepartment(rawDept) {
  const clean = String(rawDept || '').trim();
  if (!clean || clean === '공통' || clean === COMMON_DEPARTMENT) return COMMON_DEPARTMENT;
  if (EXECUTIVE_DEPARTMENTS.includes(clean)) return COMMON_DEPARTMENT;
  return clean;
}

export const CATEGORIES = [
  '빈소·의전',
  '시설·안전',
  '상담·행정',
  '물품·식음',
  '당직·인수인계',
  '공지·기타',
];

export const DEFAULT_TASK_TYPES = ['업무공유', '지시사항', '인수인계', '긴급공지'];
export const TASK_TYPES = DEFAULT_TASK_TYPES;
export const PRIORITIES = ['긴급', '높음', '보통'];
export const TASK_STATUSES = ['대기', '진행중', '완료'];

export const APPROVAL_POLICIES = {
  required: '결재라인 기본 적용',
  optional: '선택 사용 (기본 안 따름)',
  none: '결재라인 안 따름',
};

export const DEFAULT_TASK_TYPE_CONFIGS = [
  { type: '업무공유', approvalPolicy: 'none', defaultTemplate: 'twoStep', customSteps: [] },
  { type: '지시사항', approvalPolicy: 'required', defaultTemplate: 'twoStep', customSteps: [] },
  { type: '인수인계', approvalPolicy: 'none', defaultTemplate: 'oneStep', customSteps: [] },
  { type: '긴급공지', approvalPolicy: 'optional', defaultTemplate: 'oneStep', customSteps: [] },
];

export function normalizeTaskTypeConfigs(data) {
  const raw = Array.isArray(data?.taskTypeConfigs) ? data.taskTypeConfigs : [];
  const baseList = raw.length > 0 ? raw : DEFAULT_TASK_TYPE_CONFIGS;
  const seen = new Set();
  const configs = [];

  const pushConfig = (item) => {
    const type = String(item?.type || '').trim();
    if (!type || seen.has(type)) return;
    seen.add(type);
    const policy =
      item?.approvalPolicy === 'required' ||
      item?.approvalPolicy === 'optional' ||
      item?.approvalPolicy === 'none'
        ? item.approvalPolicy
        : type === '지시사항'
          ? 'required'
          : 'none';
    const tpl =
      item?.defaultTemplate === 'oneStep' ||
      item?.defaultTemplate === 'twoStep' ||
      item?.defaultTemplate === 'threeStep' ||
      item?.defaultTemplate === 'fourStep' ||
      item?.defaultTemplate === 'custom'
        ? item.defaultTemplate
        : type === '지시사항'
          ? 'twoStep'
          : 'oneStep';
    const customSteps = Array.isArray(item?.customSteps)
      ? item.customSteps
          .map((s, idx) => ({
            stepLabel: String(s?.stepLabel || `${idx + 1}차 결재`).trim(),
            role: String(s?.role || '').trim(),
            name: String(s?.name || '').trim(),
          }))
          .filter((s) => s.role || s.name)
      : [];
    configs.push({
      type,
      approvalPolicy: policy,
      defaultTemplate: tpl,
      customSteps,
    });
  };

  for (const item of baseList) {
    pushConfig(item);
  }

  // 기존 업무에 등장하지만 설정에 누락된 유형도 보존
  for (const t of data?.tasks || []) {
    const tType = String(t?.type || '').trim();
    if (tType && !seen.has(tType)) {
      pushConfig({
        type: tType,
        approvalPolicy: tType === '지시사항' ? 'required' : 'none',
        defaultTemplate: tType === '지시사항' ? 'twoStep' : 'oneStep',
        customSteps: [],
      });
    }
  }

  if (configs.length === 0) {
    return DEFAULT_TASK_TYPE_CONFIGS.map((c) => ({ ...c, customSteps: [] }));
  }
  return configs;
}

export function getTaskTypes(data) {
  return normalizeTaskTypeConfigs(data).map((c) => c.type);
}

export function getTaskTypeConfig(data, type) {
  const configs = normalizeTaskTypeConfigs(data);
  const clean = String(type || '').trim();
  const found = configs.find((c) => c.type === clean);
  if (found) return found;
  return {
    type: clean || '업무공유',
    approvalPolicy: clean === '지시사항' ? 'required' : 'none',
    defaultTemplate: clean === '지시사항' ? 'twoStep' : 'oneStep',
    customSteps: [],
  };
}

export function addTaskTypeConfig(data, { type, approvalPolicy = 'optional', defaultTemplate = 'twoStep', customSteps = [] }) {
  const cleanType = String(type || '').trim();
  if (!cleanType) throw new Error('업무유형 이름을 입력해 주세요.');
  const configs = normalizeTaskTypeConfigs(data);
  if (configs.some((c) => c.type === cleanType)) {
    throw new Error('이미 등록된 업무유형입니다.');
  }
  const nextConfigs = normalizeTaskTypeConfigs({
    ...data,
    taskTypeConfigs: [...configs, { type: cleanType, approvalPolicy, defaultTemplate, customSteps }],
  });
  return {
    ...data,
    taskTypeConfigs: nextConfigs,
  };
}

export function updateTaskTypeConfig(data, targetType, patch = {}) {
  const configs = normalizeTaskTypeConfigs(data);
  const idx = configs.findIndex((c) => c.type === targetType);
  if (idx === -1) throw new Error('수정할 업무유형을 찾을 수 없습니다.');
  const nextConfigs = configs.map((c, i) => (i === idx ? { ...c, ...patch } : c));
  return {
    ...data,
    taskTypeConfigs: normalizeTaskTypeConfigs({ ...data, taskTypeConfigs: nextConfigs }),
  };
}

export function deleteTaskTypeConfig(data, targetType) {
  const configs = normalizeTaskTypeConfigs(data);
  if (configs.length <= 1) {
    throw new Error('최소 1개 이상의 업무유형이 남아 있어야 합니다.');
  }
  return {
    ...data,
    taskTypeConfigs: configs.filter((c) => c.type !== targetType),
  };
}

export function findStaffNameForRole(data, role) {
  const match = (data?.staffRoster || []).find((s) => s.role === role);
  return match ? match.name : '';
}

export function getApprovalTemplates(data) {
  const roles = normalizeRoles(data);
  const buildChain = (count) => {
    const selected = roles.slice(0, Math.max(1, count)).reverse();
    const len = selected.length;
    return selected.map((role, idx) => {
      const stepLabel =
        idx === len - 1
          ? '최종 승인'
          : idx === 0
            ? len === 2
              ? '1차 검토'
              : '1차 확인'
            : `${idx + 1}차 검토`;
      return {
        stepLabel,
        role,
        name: findStaffNameForRole(data, role),
      };
    });
  };

  const oneSteps = buildChain(1);
  const twoSteps = buildChain(2);
  const threeSteps = buildChain(3);
  const fourSteps = buildChain(4);

  const formatRolesLabel = (stageNum, steps) =>
    `${stageNum}단계 (${steps.map((s) => s.role).join('→')})`;

  return {
    oneStep: {
      label: formatRolesLabel(1, oneSteps),
      steps: oneSteps,
    },
    twoStep: {
      label: formatRolesLabel(2, twoSteps),
      steps: twoSteps,
    },
    threeStep: {
      label: formatRolesLabel(3, threeSteps),
      steps: threeSteps,
    },
    fourStep: {
      label: formatRolesLabel(4, fourSteps),
      steps: fourSteps,
    },
  };
}

export function buildApprovalStepsFromTemplate(templateKey, data) {
  const templates = getApprovalTemplates(data);
  const chosen = templates[templateKey] || templates.twoStep;
  return chosen.steps.map((s) => ({
    id: createId('step'),
    stepLabel: s.stepLabel,
    role: s.role,
    name: s.name || '',
    status: '대기',
    actedByRole: '',
    actedByName: '',
    comment: '',
    actedAt: '',
  }));
}

export function buildDefaultApprovalLineForType(data, type) {
  const config = getTaskTypeConfig(data, type);
  if (config.defaultTemplate === 'custom' && Array.isArray(config.customSteps) && config.customSteps.length > 0) {
    const raw = config.customSteps.map((s, idx) => ({
      id: createId('step'),
      stepLabel: s.stepLabel || `${idx + 1}차 결재`,
      role: s.role || '',
      name: s.name || '',
      status: '대기',
      actedByRole: '',
      actedByName: '',
      comment: '',
      actedAt: '',
    }));
    return sortApprovalStepsByRole(raw, data);
  }
  const tplKey =
    config.defaultTemplate === 'oneStep' ||
    config.defaultTemplate === 'twoStep' ||
    config.defaultTemplate === 'threeStep' ||
    config.defaultTemplate === 'fourStep'
      ? config.defaultTemplate
      : 'twoStep';
  return buildApprovalStepsFromTemplate(tplKey, data);
}

const GENERIC_STEP_LABEL_RE = /^\d+차\s*(확인|검토|결재)$/;

export function isGenericStepLabel(label) {
  const clean = String(label || '').trim();
  return !clean || clean === '최종 승인' || GENERIC_STEP_LABEL_RE.test(clean);
}

export function defaultStepLabelForIndex(idx, total) {
  if (idx === total - 1) return '최종 승인';
  if (total === 2 && idx === 0) return '1차 검토';
  if (idx === 0) return '1차 확인';
  return `${idx + 1}차 검토`;
}

/**
 * 결재 단계를 직책 서열(하위 직책 -> 상위 직책, 동급은 선택 순서 유지) 순으로 정렬하고 기본 단계명 보정
 */
export function sortApprovalStepsByRole(steps, data) {
  const list = Array.isArray(steps) ? [...steps] : [];
  if (list.length === 0) return [];
  const roles = normalizeRoles(data);
  const rankOf = (role) => {
    const idx = roles.indexOf(String(role || '').trim());
    return idx === -1 ? roles.length : idx;
  };

  // roles[0]이 최고 직책이므로 인덱스가 큰 하위 직책부터 먼저 결재하고 최고 직책이 마지막(최종 승인)에 위치
  const sorted = list
    .map((step, origIdx) => ({ step, origIdx, rank: rankOf(step.role) }))
    .sort((a, b) => {
      if (a.rank !== b.rank) return b.rank - a.rank;
      return a.origIdx - b.origIdx;
    })
    .map((entry) => entry.step);

  const total = sorted.length;
  return sorted.map((step, idx) => ({
    ...step,
    stepLabel: isGenericStepLabel(step.stepLabel)
      ? defaultStepLabelForIndex(idx, total)
      : step.stepLabel,
  }));
}

export function canActorActOnApprovalStep(step, actor) {
  if (!step || !actor) return false;
  const stepName = String(step.name || '').trim();
  const stepRole = String(step.role || '').trim();
  if (stepName) {
    return canActorMatchPerson(step, actor);
  }
  if (stepRole) {
    return String(actor.role || '').trim() === stepRole;
  }
  return true;
}

export function createId(prefix = 'task') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * 결재라인 요약 상태 계산
 */
export function getApprovalSummary(task) {
  const line = Array.isArray(task?.approvalLine) ? task.approvalLine : [];
  if (!task?.useApprovalLine || line.length === 0) {
    return {
      enabled: false,
      overallStatus: '없음',
      approvedCount: 0,
      totalCount: 0,
      currentStepIndex: -1,
      currentStep: null,
    };
  }

  const approvedCount = line.filter((s) => s.status === '승인').length;
  const rejectedStep = line.find((s) => s.status === '보류');
  if (rejectedStep) {
    return {
      enabled: true,
      overallStatus: '보류',
      approvedCount,
      totalCount: line.length,
      currentStepIndex: line.indexOf(rejectedStep),
      currentStep: rejectedStep,
    };
  }

  const pendingIdx = line.findIndex((s) => s.status === '대기');
  if (pendingIdx === -1) {
    return {
      enabled: true,
      overallStatus: '최종승인',
      approvedCount,
      totalCount: line.length,
      currentStepIndex: line.length - 1,
      currentStep: null,
    };
  }

  return {
    enabled: true,
    overallStatus: approvedCount > 0 ? '결재진행중' : '결재대기',
    approvedCount,
    totalCount: line.length,
    currentStepIndex: pendingIdx,
    currentStep: line[pendingIdx],
  };
}

/**
 * 지시사항 결재 단계 처리 (승인 / 보류)
 */
export function applyApprovalAction(task, stepId, action, actor, comment = '') {
  if (!task || !Array.isArray(task.approvalLine)) {
    throw new Error('결재라인이 없는 업무입니다.');
  }
  if (action !== '승인' && action !== '보류') {
    throw new Error('유효하지 않은 결재 동작입니다.');
  }

  const summary = getApprovalSummary(task);
  const idx = task.approvalLine.findIndex((s) => s.id === stepId);
  if (idx === -1) {
    throw new Error('결재 단계를 찾을 수 없습니다.');
  }
  if (summary.overallStatus === '보류') {
    throw new Error('보류된 결재는 재상신 후 처리할 수 있습니다.');
  }
  if (idx !== summary.currentStepIndex) {
    throw new Error('이전 단계 결재가 먼저 완료되어야 합니다.');
  }

  const targetStep = task.approvalLine[idx];
  if (!canActorActOnApprovalStep(targetStep, actor)) {
    const who = `${targetStep.role || ''} ${targetStep.name || ''}`.trim() || '지정된 결재자';
    throw new Error(`해당 결재 단계(${who}) 본인 계정으로 로그인해야 처리할 수 있습니다.`);
  }

  const nowIso = new Date().toISOString();
  const nextLine = task.approvalLine.map((step, i) => {
    if (i !== idx) return step;
    return {
      ...step,
      status: action,
      actedByRole: actor?.role || step.role,
      actedByName: actor?.name || step.name || '미지정',
      comment: comment.trim(),
      actedAt: nowIso,
    };
  });

  const updated = {
    ...task,
    approvalLine: nextLine,
    updatedAt: nowIso,
    updatedBy: actor ? `${actor.role} ${actor.name}`.trim() : task.updatedBy,
  };

  // 최종 승인 시 확인자 목록이 비어있다면 최종 결재자를 확인자로 기록, 이미 있으면 본인 일치 확인자만 동기화
  const nextSummary = getApprovalSummary(updated);
  if (nextSummary.overallStatus === '최종승인') {
    const lastStep = nextLine[nextLine.length - 1];
    const existingVerifiers = normalizeVerifiers(updated);
    if (existingVerifiers.length === 0) {
      const fallbackPerson = {
        role: lastStep.actedByRole || lastStep.role,
        name: lastStep.actedByName || lastStep.name,
        confirmed: true,
        confirmedAt: nowIso,
      };
      updated.verifiers = [fallbackPerson];
      updated.verifier = { role: fallbackPerson.role, name: fallbackPerson.name };
      updated.verifierConfirmed = true;
      updated.verifierConfirmedAt = nowIso;
    } else {
      const syncedVerifiers = existingVerifiers.map((v) =>
        canActorMatchPerson(v, actor)
          ? { ...v, confirmed: true, confirmedAt: v.confirmedAt || nowIso }
          : v
      );
      const allConfirmed = syncedVerifiers.every((v) => v.confirmed);
      updated.verifiers = syncedVerifiers;
      updated.verifierConfirmed = allConfirmed;
      updated.verifierConfirmedAt = allConfirmed ? nowIso : '';
    }
  }

  return updated;
}

/**
 * 보류된 결재라인 재상신 (모든 단계 대기 초기화)
 */
export function resubmitApprovalLine(task, actor) {
  const nowIso = new Date().toISOString();
  const nextLine = (task.approvalLine || []).map((step) => ({
    ...step,
    status: '대기',
    comment: '',
    actedAt: '',
    actedByRole: '',
    actedByName: '',
  }));

  return {
    ...task,
    approvalLine: nextLine,
    updatedAt: nowIso,
    updatedBy: actor ? `${actor.role} ${actor.name}`.trim() : task.updatedBy,
  };
}

function normalizeTrackedPeople(rawList, fallbackSingle, inheritBool = false, inheritAt = '') {
  const raw =
    Array.isArray(rawList) && rawList.length > 0
      ? rawList
      : fallbackSingle && (fallbackSingle.name || fallbackSingle.role)
        ? [fallbackSingle]
        : [];

  const seen = new Set();
  const out = [];
  for (const p of raw) {
    const role = String(p?.role || '').trim();
    const name = String(p?.name || '').trim();
    if (!role && !name) continue;
    const key = `${role}|${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const confirmed =
      p?.confirmed !== undefined
        ? Boolean(p.confirmed)
        : raw.length === 1 && Boolean(inheritBool);
    out.push({
      role,
      name,
      confirmed,
      confirmedAt: confirmed ? p?.confirmedAt || inheritAt || '' : '',
    });
  }
  return out;
}

/**
 * 담당자 목록 정규화 (개별 확인 상태 포함)
 */
export function normalizeAssignees(task) {
  return normalizeTrackedPeople(task?.assignees, task?.assignee, false, '');
}

export function getAssigneeSummary(task) {
  const assignees = normalizeAssignees(task);
  const total = assignees.length;
  const confirmedCount = assignees.filter((a) => a.confirmed).length;
  const allConfirmed = total > 0 && confirmedCount === total;
  return {
    assignees,
    total,
    confirmedCount,
    allConfirmed,
  };
}

/**
 * 확인자 목록 정규화 (개별 확인 상태 포함)
 */
export function normalizeVerifiers(task) {
  return normalizeTrackedPeople(
    task?.verifiers,
    task?.verifier,
    Boolean(task?.verifierConfirmed),
    task?.verifierConfirmedAt || ''
  );
}

export function getVerificationSummary(task) {
  const verifiers = normalizeVerifiers(task);
  const total = verifiers.length;
  const confirmedCount = verifiers.filter((v) => v.confirmed).length;
  const allConfirmed = total > 0 ? confirmedCount === total : Boolean(task?.verifierConfirmed);
  return {
    verifiers,
    total,
    confirmedCount,
    allConfirmed,
  };
}

export function canActorConfirmVerifier(person, actor) {
  if (!person || !actor) return false;
  const pName = String(person.name || '').trim();
  const aName = String(actor.name || '').trim();
  if (!pName || !aName || pName !== aName) return false;
  const pRole = String(person.role || '').trim();
  const aRole = String(actor.role || '').trim();
  if (pRole && aRole && pRole !== aRole) return false;
  return true;
}

export const canActorMatchPerson = canActorConfirmVerifier;

export function isTaskAuthor(task, actor) {
  if (!task || !actor) return false;
  const authorAccId = String(task.author?.accountId || '').trim();
  const actorAccId = String(actor.accountId || '').trim();
  if (authorAccId && actorAccId && authorAccId === actorAccId) {
    return true;
  }
  return canActorMatchPerson(task.author, actor);
}

export function canActorEditTask(task, actor) {
  return isTaskAuthor(task, actor);
}

export function canActorDeleteTask(task, actor) {
  if (!task || !actor) return false;
  return Boolean(actor.isAdmin) || isTaskAuthor(task, actor);
}

export function isCommentAuthor(comment, actor) {
  if (!comment || !actor) return false;
  const commentAccId = String(comment.accountId || '').trim();
  const actorAccId = String(actor.accountId || '').trim();
  if (commentAccId && actorAccId && commentAccId === actorAccId) {
    return true;
  }
  return canActorMatchPerson(comment, actor);
}

export function canActorDeleteComment(comment, actor) {
  if (!comment || !actor) return false;
  return Boolean(actor.isAdmin) || isCommentAuthor(comment, actor);
}

/**
 * 담당자별 개별 확인 토글 (본인 계정으로 로그인한 담당자만 처리 가능)
 */
export function toggleAssigneeConfirmation(task, actor, targetRole = '', targetName = '') {
  const nowIso = new Date().toISOString();
  const assignees = normalizeAssignees(task);
  if (assignees.length === 0) {
    throw new Error('지정된 담당자가 없습니다.');
  }

  const targetIdx = assignees.findIndex((a) => {
    if (targetName) {
      return a.name === targetName && (!targetRole || a.role === targetRole);
    }
    return canActorMatchPerson(a, actor);
  });

  if (targetIdx === -1) {
    throw new Error('본인 계정으로 지정된 담당자 항목만 확인 처리할 수 있습니다.');
  }

  const targetAssignee = assignees[targetIdx];
  if (!canActorMatchPerson(targetAssignee, actor)) {
    throw new Error('본인 계정으로 로그인한 담당자만 확인 체크할 수 있습니다.');
  }

  const nextAssignees = assignees.map((a, idx) => {
    if (idx !== targetIdx) return a;
    const nextConfirmed = !a.confirmed;
    return {
      ...a,
      confirmed: nextConfirmed,
      confirmedAt: nextConfirmed ? nowIso : '',
    };
  });

  return {
    ...task,
    assignees: nextAssignees,
    assignee: summarizePeopleList(nextAssignees),
    updatedAt: nowIso,
    updatedBy: actor ? `${actor.role} ${actor.name}`.trim() : task.updatedBy,
  };
}

/**
 * 확인자별 개별 확인 토글 (본인 계정으로 로그인한 확인자만 처리 가능)
 */
export function toggleVerifierConfirmation(task, actor, targetRole = '', targetName = '') {
  const nowIso = new Date().toISOString();
  const verifiers = normalizeVerifiers(task);

  if (verifiers.length === 0) {
    const nextConfirmed = !task.verifierConfirmed;
    const fallbackVerifier = { role: actor?.role || '', name: actor?.name || '' };
    return {
      ...task,
      verifier: fallbackVerifier,
      verifiers: [{ ...fallbackVerifier, confirmed: nextConfirmed, confirmedAt: nextConfirmed ? nowIso : '' }],
      verifierConfirmed: nextConfirmed,
      verifierConfirmedAt: nextConfirmed ? nowIso : '',
      verifierActedBy: nextConfirmed && actor ? `${actor.role} ${actor.name}`.trim() : '',
      updatedAt: nowIso,
      updatedBy: actor ? `${actor.role} ${actor.name}`.trim() : task.updatedBy,
    };
  }

  const targetIdx = verifiers.findIndex((v) => {
    if (targetName) {
      return v.name === targetName && (!targetRole || v.role === targetRole);
    }
    return canActorConfirmVerifier(v, actor);
  });

  if (targetIdx === -1) {
    throw new Error('본인 계정으로 지정된 확인자 항목만 확인 처리할 수 있습니다.');
  }

  const targetVerifier = verifiers[targetIdx];
  if (!canActorConfirmVerifier(targetVerifier, actor)) {
    throw new Error('본인 계정으로 로그인한 확인자만 확인 체크할 수 있습니다.');
  }

  const nextVerifiers = verifiers.map((v, idx) => {
    if (idx !== targetIdx) return v;
    const nextConfirmed = !v.confirmed;
    return {
      ...v,
      confirmed: nextConfirmed,
      confirmedAt: nextConfirmed ? nowIso : '',
    };
  });

  const allConfirmed = nextVerifiers.every((v) => v.confirmed);
  const confirmedActors = nextVerifiers
    .filter((v) => v.confirmed)
    .map((v) => `${v.role} ${v.name}`.trim())
    .join(', ');

  return {
    ...task,
    verifiers: nextVerifiers,
    verifier: summarizePeopleList(nextVerifiers),
    verifierConfirmed: allConfirmed,
    verifierConfirmedAt: allConfirmed ? nowIso : '',
    verifierActedBy: confirmedActors,
    updatedAt: nowIso,
    updatedBy: actor ? `${actor.role} ${actor.name}`.trim() : task.updatedBy,
  };
}

/**
 * 조건에 따른 업무 필터링
 */
export function filterTasks(tasks, filters = {}) {
  const {
    search = '',
    type = '전체',
    status = '전체',
    category = '전체',
    department = '전체',
    approvalFilter = '전체',
  } = filters;

  const q = search.trim().toLowerCase();

  return (tasks || [])
    .filter((t) => {
      if (type !== '전체' && t.type !== type) return false;
      if (status !== '전체' && t.status !== status) return false;
      if (category !== '전체' && t.category !== category) return false;
      if (department !== '전체') {
        if (normalizeTaskDepartment(t.department) !== normalizeTaskDepartment(department)) {
          return false;
        }
      }

      if (approvalFilter !== '전체') {
        const sum = getApprovalSummary(t);
        if (approvalFilter === '결재필요') {
          if (!sum.enabled || (sum.overallStatus !== '결재대기' && sum.overallStatus !== '결재진행중')) {
            return false;
          }
        } else if (approvalFilter === '최종승인') {
          if (sum.overallStatus !== '최종승인') return false;
        } else if (approvalFilter === '보류') {
          if (sum.overallStatus !== '보류') return false;
        } else if (approvalFilter === '미확인') {
          if (getVerificationSummary(t).allConfirmed) return false;
        }
      }

      if (q) {
        const haystack = [
          t.title,
          t.content,
          t.location,
          normalizeTaskDepartment(t.department),
          t.category,
          t.type,
          t.author?.role,
          t.author?.name,
          t.assignee?.role,
          t.assignee?.name,
          t.verifier?.role,
          t.verifier?.name,
          ...(t.assignees || []).flatMap((p) => [p.role, p.name]),
          ...(t.verifiers || []).flatMap((p) => [p.role, p.name]),
          ...(t.approvalLine || []).flatMap((s) => [s.role, s.name, s.stepLabel]),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    })
    .sort((a, b) => {
      // 날짜 내림차순 -> 긴급도 순 -> 최신 수정순
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      const prioOrder = { 긴급: 0, 높음: 1, 보통: 2 };
      const pa = prioOrder[a.priority] ?? 2;
      const pb = prioOrder[b.priority] ?? 2;
      if (pa !== pb) return pa - pb;
      return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
    });
}

/**
 * 일자/월별/연별 통계 요약 계산
 */
export function summarizeTasks(tasks) {
  const list = tasks || [];
  let directiveCount = 0;
  let pendingApprovalCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let completedCount = 0;
  let urgentCount = 0;
  let unconfirmedCount = 0;

  for (const t of list) {
    if (t.type === '지시사항' || t.useApprovalLine) directiveCount++;
    if (t.status === '완료') completedCount++;
    if (t.priority === '긴급' && t.status !== '완료') urgentCount++;
    if (!getVerificationSummary(t).allConfirmed) unconfirmedCount++;

    const sum = getApprovalSummary(t);
    if (sum.enabled) {
      if (sum.overallStatus === '결재대기' || sum.overallStatus === '결재진행중') {
        pendingApprovalCount++;
      } else if (sum.overallStatus === '최종승인') {
        approvedCount++;
      } else if (sum.overallStatus === '보류') {
        rejectedCount++;
      }
    }
  }

  const total = list.length;
  const completionRate = total > 0 ? Math.round((completedCount / total) * 100) : 0;

  return {
    total,
    directiveCount,
    pendingApprovalCount,
    approvedCount,
    rejectedCount,
    completedCount,
    urgentCount,
    unconfirmedCount,
    completionRate,
  };
}

/**
 * 연간(1~12월) 월별 요약 데이터 생성
 */
export function buildYearlyBreakdown(tasks, year) {
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const prefix = getYearMonthPrefix(year, m);
    const monthTasks = (tasks || []).filter((t) => (t.date || '').startsWith(prefix));
    months.push({
      month: m,
      prefix,
      ...summarizeTasks(monthTasks),
    });
  }
  return months;
}

export function normalizePeopleList(list, fallbackPerson) {
  const raw = Array.isArray(list) && list.length > 0 ? list : fallbackPerson ? [fallbackPerson] : [];
  const seen = new Set();
  const out = [];
  for (const p of raw) {
    const role = String(p?.role || '').trim();
    const name = String(p?.name || '').trim();
    if (!role && !name) continue;
    const key = `${role}|${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ role, name });
  }
  return out;
}

export function summarizePeopleList(list) {
  const clean = normalizePeopleList(list);
  if (clean.length === 0) return { role: '', name: '' };
  if (clean.length === 1) return { role: clean[0].role, name: clean[0].name };
  return {
    role: '',
    name: clean.map((p) => `${p.role} ${p.name}`.trim()).join(', '),
  };
}

export function formatPeopleText(list, fallbackPerson) {
  const clean = normalizePeopleList(list, fallbackPerson);
  if (clean.length === 0) return '미지정';
  return clean.map((p) => `${p.role} ${p.name}`.trim()).join(', ');
}

export function togglePersonInList(list, person) {
  const role = String(person?.role || '').trim();
  const name = String(person?.name || '').trim();
  if (!role && !name) return normalizePeopleList(list);
  const current = normalizePeopleList(list);
  const exists = current.some((p) => p.role === role && p.name === name);
  if (exists) {
    return current.filter((p) => !(p.role === role && p.name === name));
  }
  return [...current, { role, name }];
}

/**
 * 카카오톡/문자 업무공유용 요약 텍스트 생성
 */
export function formatShareText(task) {
  const sum = getApprovalSummary(task);
  const aSum = getAssigneeSummary(task);
  const vSum = getVerificationSummary(task);
  const authorText = `${task.author?.role || ''} ${task.author?.name || ''}`.trim() || '미지정';
  const assigneeText =
    aSum.total > 0
      ? aSum.assignees
          .map((a) => `${a.role} ${a.name}(${a.confirmed ? '확인' : '미확인'})`.trim())
          .join(', ')
      : '미지정';
  const verifierText =
    vSum.total > 0
      ? vSum.verifiers
          .map((v) => `${v.role} ${v.name}(${v.confirmed ? '확인완료' : '미확인'})`.trim())
          .join(', ')
      : '미지정';
  const lines = [
    `[진주장례식장 ${task.type || '업무공유'}] ${task.title}`,
    `• 일자: ${task.date}${task.location ? ` / 장소: ${task.location}` : ''}`,
    `• 부서: ${normalizeTaskDepartment(task.department)} | 분야: ${task.category} | 중요도: ${task.priority} | 상태: ${task.status}`,
    `• 작성자: ${authorText} | 담당자: ${assigneeText} | 확인자: ${verifierText}`,
  ];

  if (sum.enabled) {
    const stepsText = task.approvalLine
      .map((s) => `${s.stepLabel}(${s.role} ${s.name || ''}:${s.status})`)
      .join(' → ');
    lines.push(`• 결재라인 [${sum.overallStatus}]: ${stepsText}`);
  }

  if (task.content) {
    lines.push(`• 내용:\n${task.content}`);
  }

  if (task.comments && task.comments.length > 0) {
    const latest = task.comments[task.comments.length - 1];
    lines.push(`• 최근 전달(${latest.role} ${latest.name}, ${formatTimestamp(latest.createdAt)}): ${latest.text}`);
  }

  return lines.join('\n');
}

/**
 * 직책 목록 정규화 (저장된 roles가 없으면 기본 직책 + 명부 내 직책 병합)
 */
export function normalizeRoles(data) {
  const base = Array.isArray(data?.roles) && data.roles.length > 0 ? data.roles : DEFAULT_ROLES;
  const set = new Set();
  for (const r of base) {
    const clean = String(r || '').trim();
    if (clean) set.add(clean);
  }
  for (const s of data?.staffRoster || []) {
    const clean = String(s?.role || '').trim();
    if (clean) set.add(clean);
  }
  return Array.from(set);
}

/**
 * 새 직책 추가
 */
export function addRole(data, newRole) {
  const clean = String(newRole || '').trim();
  if (!clean) throw new Error('직책명을 입력해 주세요.');
  const roles = normalizeRoles(data);
  if (roles.includes(clean)) throw new Error('이미 등록된 직책입니다.');
  return {
    ...data,
    roles: [...roles, clean],
  };
}

/**
 * 직책명 수정 (명부 및 선택 시 기존 업무 내역까지 일괄 반영)
 */
export function renameRole(data, oldRole, newRole, { updateExistingTasks = true } = {}) {
  const oldClean = String(oldRole || '').trim();
  const newClean = String(newRole || '').trim();
  if (!newClean) throw new Error('변경할 직책명을 입력해 주세요.');

  const roles = normalizeRoles(data);
  if (!roles.includes(oldClean)) throw new Error('수정할 기존 직책을 찾을 수 없습니다.');
  if (oldClean !== newClean && roles.includes(newClean)) {
    throw new Error('이미 존재하는 직책명입니다.');
  }

  const nextRoles = roles.map((r) => (r === oldClean ? newClean : r));
  const nextRoster = (data.staffRoster || []).map((s) =>
    s.role === oldClean ? { ...s, role: newClean } : s
  );

  const nextAccounts = Array.isArray(data.accounts)
    ? data.accounts.map((a) => (a.role === oldClean ? { ...a, role: newClean } : a))
    : data.accounts;

  const replacePersonRole = (p) =>
    p && p.role === oldClean ? { ...p, role: newClean } : p;

  const nextTasks = updateExistingTasks
    ? (data.tasks || []).map((t) => {
        const nextAssignees = Array.isArray(t.assignees)
          ? t.assignees.map((a) => ({ ...a, ...replacePersonRole(a) }))
          : t.assignees;
        const nextVerifiers = Array.isArray(t.verifiers)
          ? t.verifiers.map((v) => ({ ...v, ...replacePersonRole(v) }))
          : t.verifiers;
        return {
          ...t,
          author: replacePersonRole(t.author),
          assignees: nextAssignees,
          assignee: Array.isArray(nextAssignees) && nextAssignees.length > 0 ? summarizePeopleList(nextAssignees) : replacePersonRole(t.assignee),
          verifiers: nextVerifiers,
          verifier: Array.isArray(nextVerifiers) && nextVerifiers.length > 0 ? summarizePeopleList(nextVerifiers) : replacePersonRole(t.verifier),
          approvalLine: Array.isArray(t.approvalLine)
            ? t.approvalLine.map((step) => ({
                ...step,
                role: step.role === oldClean ? newClean : step.role,
                actedByRole: step.actedByRole === oldClean ? newClean : step.actedByRole,
              }))
            : t.approvalLine,
        };
      })
    : data.tasks || [];

  const nextTaskTypeConfigs = normalizeTaskTypeConfigs(data).map((cfg) => ({
    ...cfg,
    customSteps: (cfg.customSteps || []).map((step) => ({
      ...step,
      role: step.role === oldClean ? newClean : step.role,
    })),
  }));

  return {
    ...data,
    roles: nextRoles,
    staffRoster: nextRoster,
    accounts: nextAccounts,
    taskTypeConfigs: nextTaskTypeConfigs,
    tasks: nextTasks,
  };
}

/**
 * 직책 삭제 (목록에서만 제거, 기존 업무 기록은 보존)
 */
export function deleteRole(data, targetRole) {
  const roles = normalizeRoles(data);
  if (roles.length <= 1) {
    throw new Error('최소 1개 이상의 직책이 남아 있어야 합니다.');
  }
  return {
    ...data,
    roles: roles.filter((r) => r !== targetRole),
  };
}

/**
 * 직원 명부의 직책/이름 수정 (선택 시 기존 업무 내 동일 인물 정보도 일괄 반영)
 */
export function updateStaffMember(data, staffId, { role, name, department }, { updateExistingTasks = true } = {}) {
  const nextRole = String(role || '').trim();
  const nextName = String(name || '').trim();
  const nextDepartment = department !== undefined ? String(department || '').trim() : undefined;
  if (!nextRole || !nextName) {
    throw new Error('직책과 이름을 모두 입력해 주세요.');
  }

  const roster = data.staffRoster || [];
  const prev = roster.find((s) => s.id === staffId);
  if (!prev) throw new Error('수정할 직원을 찾을 수 없습니다.');

  const roles = normalizeRoles(data);
  const nextRoles = roles.includes(nextRole) ? roles : [...roles, nextRole];
  const resolvedDept = nextDepartment !== undefined ? nextDepartment : String(prev.department || '').trim();
  const nextDepartments = normalizeDepartments({
    ...data,
    departments: [
      ...normalizeDepartments(data),
      ...(resolvedDept && resolvedDept !== COMMON_DEPARTMENT ? [resolvedDept] : []),
    ],
  });

  const nextRoster = roster.map((s) =>
    s.id === staffId ? { ...s, role: nextRole, name: nextName, department: resolvedDept } : s
  );

  const nextAccounts = Array.isArray(data.accounts)
    ? data.accounts.map((a) =>
        a.name === prev.name && a.role === prev.role
          ? { ...a, role: nextRole, name: nextName, department: resolvedDept }
          : a
      )
    : data.accounts;

  const matchesPrev = (p) =>
    p && p.name === prev.name && (!prev.role || p.role === prev.role);
  const replacePerson = (p) =>
    matchesPrev(p) ? { ...p, role: nextRole, name: nextName } : p;

  const nextTasks = updateExistingTasks
    ? (data.tasks || []).map((t) => {
        const nextAssignees = Array.isArray(t.assignees)
          ? t.assignees.map((a) => ({ ...a, ...replacePerson(a) }))
          : t.assignees;
        const nextVerifiers = Array.isArray(t.verifiers)
          ? t.verifiers.map((v) => ({ ...v, ...replacePerson(v) }))
          : t.verifiers;
        return {
          ...t,
          author: replacePerson(t.author),
          assignees: nextAssignees,
          assignee: Array.isArray(nextAssignees) && nextAssignees.length > 0 ? summarizePeopleList(nextAssignees) : replacePerson(t.assignee),
          verifiers: nextVerifiers,
          verifier: Array.isArray(nextVerifiers) && nextVerifiers.length > 0 ? summarizePeopleList(nextVerifiers) : replacePerson(t.verifier),
          approvalLine: Array.isArray(t.approvalLine)
            ? t.approvalLine.map((step) => ({
                ...step,
                role: step.name === prev.name && step.role === prev.role ? nextRole : step.role,
                name: step.name === prev.name && step.role === prev.role ? nextName : step.name,
                actedByRole:
                  step.actedByName === prev.name && step.actedByRole === prev.role
                    ? nextRole
                    : step.actedByRole,
                actedByName:
                  step.actedByName === prev.name && step.actedByRole === prev.role
                    ? nextName
                    : step.actedByName,
              }))
            : t.approvalLine,
        };
      })
    : data.tasks || [];

  const nextTaskTypeConfigs = normalizeTaskTypeConfigs(data).map((cfg) => ({
    ...cfg,
    customSteps: (cfg.customSteps || []).map((step) => ({
      ...step,
      role: step.name === prev.name && step.role === prev.role ? nextRole : step.role,
      name: step.name === prev.name && step.role === prev.role ? nextName : step.name,
    })),
  }));

  return {
    ...data,
    roles: nextRoles,
    departments: nextDepartments,
    staffRoster: nextRoster,
    accounts: nextAccounts,
    taskTypeConfigs: nextTaskTypeConfigs,
    tasks: nextTasks,
  };
}

/**
 * 부서 카테고리 목록 정규화
 */
export function normalizeDepartments(data) {
  const base =
    Array.isArray(data?.departments) && data.departments.length > 0
      ? data.departments
      : DEFAULT_DEPARTMENTS;
  const set = new Set();
  for (const d of base) {
    const clean = String(d || '').trim();
    if (clean && !RESERVED_DEPARTMENT_NAMES.has(clean)) {
      set.add(clean);
    }
  }
  for (const s of data?.staffRoster || []) {
    const clean = String(s?.department || '').trim();
    if (clean && !RESERVED_DEPARTMENT_NAMES.has(clean)) set.add(clean);
  }
  for (const a of data?.accounts || []) {
    const clean = String(a?.department || '').trim();
    if (clean && !RESERVED_DEPARTMENT_NAMES.has(clean)) set.add(clean);
  }
  return set.size > 0 ? Array.from(set) : [...DEFAULT_DEPARTMENTS];
}

export function addDepartment(data, newDept) {
  const clean = String(newDept || '').trim();
  if (!clean) throw new Error('부서명을 입력해 주세요.');
  if (RESERVED_DEPARTMENT_NAMES.has(clean)) {
    throw new Error(`'${clean}'은(는) 기본 예약 이름이므로 추가할 수 없습니다.`);
  }
  const current = normalizeDepartments(data);
  if (current.includes(clean)) {
    throw new Error('이미 등록된 부서입니다.');
  }
  return {
    ...data,
    departments: [...current, clean],
  };
}

export function renameDepartment(data, oldDept, newDept, { updateExistingTasks = true } = {}) {
  const oldClean = String(oldDept || '').trim();
  const newClean = String(newDept || '').trim();
  if (!oldClean || !newClean) {
    throw new Error('변경할 부서명을 입력해 주세요.');
  }
  if (RESERVED_DEPARTMENT_NAMES.has(newClean)) {
    throw new Error(`'${newClean}'은(는) 부서명으로 사용할 수 없습니다.`);
  }
  const current = normalizeDepartments(data);
  if (oldClean !== newClean && current.includes(newClean)) {
    throw new Error('이미 존재하는 부서명입니다.');
  }
  const nextDepartments = current.map((d) => (d === oldClean ? newClean : d));
  if (!nextDepartments.includes(newClean)) nextDepartments.push(newClean);

  const nextRoster = (data?.staffRoster || []).map((s) =>
    s.department === oldClean ? { ...s, department: newClean } : s
  );
  const nextAccounts = Array.isArray(data?.accounts)
    ? data.accounts.map((a) =>
        a.department === oldClean ? { ...a, department: newClean } : a
      )
    : data?.accounts;
  const nextTasks = updateExistingTasks
    ? (data?.tasks || []).map((t) =>
        t.department === oldClean ? { ...t, department: newClean } : t
      )
    : data?.tasks || [];

  return {
    ...data,
    departments: nextDepartments,
    staffRoster: nextRoster,
    accounts: nextAccounts,
    tasks: nextTasks,
  };
}

export function deleteDepartment(data, targetDept) {
  const cleanTarget = String(targetDept || '').trim();
  const current = normalizeDepartments(data);
  if (current.length <= 1) {
    throw new Error('최소 1개 이상의 부서가 남아 있어야 합니다.');
  }
  const nextDepartments = current.filter((d) => d !== cleanTarget);
  const nextRoster = (data?.staffRoster || []).map((s) =>
    s.department === cleanTarget ? { ...s, department: '' } : s
  );
  const nextAccounts = Array.isArray(data?.accounts)
    ? data.accounts.map((a) =>
        a.department === cleanTarget ? { ...a, department: '' } : a
      )
    : data?.accounts;
  const nextTasks = (data?.tasks || []).map((t) =>
    t.department === cleanTarget ? { ...t, department: COMMON_DEPARTMENT } : t
  );
  return {
    ...data,
    departments: nextDepartments,
    staffRoster: nextRoster,
    accounts: nextAccounts,
    tasks: nextTasks,
  };
}

/**
 * 사용자의 소속 부서 판별 및 부서별 열람 권한 검사
 */
export function resolveActorDepartment(actor, data) {
  if (!actor) return '';
  const direct = String(actor.department || '').trim();
  if (direct && direct !== COMMON_DEPARTMENT) return direct;

  const actorAccId = String(actor.accountId || actor.id || '').trim();
  const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
  const matchedAcc =
    (actorAccId && accounts.find((a) => a.id === actorAccId)) ||
    accounts.find((a) => a.name && a.name === actor.name && (!a.role || !actor.role || a.role === actor.role));
  if (matchedAcc?.department) {
    return String(matchedAcc.department).trim();
  }

  const roster = Array.isArray(data?.staffRoster) ? data.staffRoster : [];
  const matchedStaff =
    roster.find((s) => s.name === actor.name && s.role === actor.role) ||
    roster.find((s) => s.name === actor.name);
  if (matchedStaff?.department) {
    return String(matchedStaff.department).trim();
  }

  const actorRole = String(actor.role || '').trim();
  if (EXECUTIVE_DEPARTMENTS.includes(actorRole)) {
    return actorRole;
  }
  return '';
}

export function canActorViewAllDepartments(actor, data) {
  if (!actor) return false;
  if (actor.isAdmin) return true;
  const dept = resolveActorDepartment(actor, data);
  if (EXECUTIVE_DEPARTMENTS.includes(dept)) return true;
  const role = String(actor.role || '').trim();
  if (EXECUTIVE_DEPARTMENTS.includes(role)) return true;
  return false;
}

export function canActorViewTask(task, actor, data) {
  if (!task || !actor) return false;
  if (canActorViewAllDepartments(actor, data)) return true;

  if (isTaskAuthor(task, actor)) return true;
  if (normalizeAssignees(task).some((a) => canActorMatchPerson(a, actor))) return true;
  if (normalizeVerifiers(task).some((v) => canActorMatchPerson(v, actor))) return true;
  if ((Array.isArray(task.approvalLine) ? task.approvalLine : []).some((s) => canActorMatchPerson(s, actor))) {
    return true;
  }
  return false;
}

export function filterTasksForActor(tasks, actor, data) {
  return (tasks || []).filter((t) => canActorViewTask(t, actor, data));
}

export function sortTasksNewestFirst(tasks) {
  return [...(tasks || [])].sort((a, b) => {
    const dA = String(a?.date || '');
    const dB = String(b?.date || '');
    if (dA !== dB) return dB.localeCompare(dA);
    const tA = String(a?.createdAt || a?.updatedAt || '');
    const tB = String(b?.createdAt || b?.updatedAt || '');
    if (tA !== tB) return tB.localeCompare(tA);
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

export function getActorUnconfirmedStatus(task, actor) {
  if (!task || !actor) {
    return { assignee: null, verifier: null, hasUnconfirmed: false };
  }
  const assignee =
    normalizeAssignees(task).find((a) => !a.confirmed && canActorMatchPerson(a, actor)) || null;
  const verifier =
    normalizeVerifiers(task).find((v) => !v.confirmed && canActorConfirmVerifier(v, actor)) || null;
  return {
    assignee,
    verifier,
    hasUnconfirmed: Boolean(assignee || verifier),
  };
}

export function getUnconfirmedTasksForActor(tasks, actor, data) {
  if (!actor) return [];
  const list = (tasks || []).filter(
    (t) => canActorViewTask(t, actor, data) && getActorUnconfirmedStatus(t, actor).hasUnconfirmed
  );
  return sortTasksNewestFirst(list);
}

/**
 * 상가현황 -> '이 빈소 업무 등록' 기본 인원 자동 지정
 * - 담당자(수행자): 주방(조리부) 전직원 + 사무실 직원 (사무실 부장, 작성자 제외)
 * - 확인자: 사무실 상무, 관리이사
 */
export function buildFuneralRoomPeopleDefaults(staffRoster = [], author = null) {
  const assignees = [];
  const verifiers = [];
  const seenA = new Set();
  const seenV = new Set();

  for (const s of staffRoster || []) {
    const role = String(s?.role || '').trim();
    const name = String(s?.name || '').trim();
    const dept = String(s?.department || '').trim();
    if (!name) continue;
    const key = `${role}|${name}`;

    const isKitchen = dept === '조리부' || role.includes('조리부');
    const isOffice = dept === '사무실';
    const isOfficeBujang = isOffice && role === '부장';
    const isOfficeSangmu = isOffice && role === '상무';
    const isManagingDirector = role === '관리이사';

    if (
      !canActorMatchPerson({ role, name }, author) &&
      (isKitchen || (isOffice && !isOfficeBujang)) &&
      !seenA.has(key)
    ) {
      seenA.add(key);
      assignees.push({ role, name });
    }

    if ((isOfficeSangmu || isManagingDirector) && !seenV.has(key)) {
      seenV.add(key);
      verifiers.push({ role, name });
    }
  }

  return { assignees, verifiers };
}
