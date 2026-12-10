/**
 * 모달 UI (업무 등록/수정, 상세·결재·댓글, 설정·직원명부·무료저장소 가이드)
 */

import { formatDateDisplay, formatTimestamp } from '../utils/date.js';
import { escapeHtml, icon } from '../utils/dom.js';
import { getMobileNotificationContext, isCapacitorNative } from '../utils/notifications.js';
import {
  APPROVAL_POLICIES,
  CATEGORIES,
  COMMON_DEPARTMENT,
  PRIORITIES,
  TASK_STATUSES,
  TASK_TYPES,
  buildDefaultApprovalLineForType,
  canActorActOnApprovalStep,
  canActorConfirmVerifier,
  canActorDeleteComment,
  canActorDeleteTask,
  canActorEditTask,
  getApprovalSummary,
  getApprovalTemplates,
  getAssigneeSummary,
  getActorUnconfirmedStatus,
  getTaskTypeConfig,
  getTaskTypes,
  getUnconfirmedTasksForActor,
  getVerificationSummary,
  normalizeDepartments,
  normalizePeopleList,
  normalizeRoles,
  normalizeTaskDepartment,
  normalizeTaskTypeConfigs,
} from '../utils/taskLogic.js';
import { renderAssigneeStatusChips } from './views.js';

const SUPABASE_SQL_SNIPPET = `create table if not exists public.jinju_store (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.jinju_store enable row level security;
grant usage on schema public to anon, authenticated;
grant select, insert, update on table public.jinju_store to anon, authenticated;
drop policy if exists "jinju_read" on public.jinju_store;
create policy "jinju_read" on public.jinju_store for select using (true);
drop policy if exists "jinju_insert" on public.jinju_store;
create policy "jinju_insert" on public.jinju_store for insert with check (true);
drop policy if exists "jinju_update" on public.jinju_store;
create policy "jinju_update" on public.jinju_store for update using (true) with check (true);`;

const APPS_SCRIPT_SNIPPET = `const SHEET_NAME = '진주장례식장_DB';
function getOrCreateSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.getRange('A1:B1').setValues([['updatedAt', 'jsonPayload']]);
  }
  return sheet;
}
function doGet() {
  const raw = getOrCreateSheet().getRange('B2').getValue();
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: raw ? JSON.parse(raw) : null })).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  const body = JSON.parse(e.postData.contents || '{}');
  if (body.action === 'save' && body.data) {
    const now = new Date().toISOString();
    getOrCreateSheet().getRange('A2:B2').setValues([[now, JSON.stringify(body.data)]]);
    return ContentService.createTextOutput(JSON.stringify({ ok: true, updatedAt: now })).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: false })).setMimeType(ContentService.MimeType.JSON);
}`;

function renderRoleOptions(selectedRole, rolesList) {
  const roles = [...(rolesList || [])];
  if (selectedRole && !roles.includes(selectedRole)) roles.unshift(selectedRole);
  return roles
    .map((r) => `<option value="${escapeHtml(r)}" ${r === selectedRole ? 'selected' : ''}>${escapeHtml(r)}</option>`)
    .join('');
}

function renderDepartmentOptions(
  selectedDept,
  deptList,
  { includeCommon = false, includeUnset = false } = {}
) {
  const depts = [...(deptList || [])];
  const cleanRaw = String(selectedDept || '').trim();
  const normalizedSelected = includeCommon
    ? normalizeTaskDepartment(cleanRaw)
    : depts.includes(cleanRaw)
      ? cleanRaw
      : '';
  const opts = [];
  if (includeCommon) {
    const isCommon = normalizedSelected === COMMON_DEPARTMENT;
    opts.push(
      `<option value="${escapeHtml(COMMON_DEPARTMENT)}" ${isCommon ? 'selected' : ''}>${escapeHtml(COMMON_DEPARTMENT)}</option>`
    );
  } else if (includeUnset) {
    opts.push(`<option value="" ${!normalizedSelected ? 'selected' : ''}>부서 미지정</option>`);
  }
  for (const d of depts) {
    opts.push(`<option value="${escapeHtml(d)}" ${d === normalizedSelected ? 'selected' : ''}>${escapeHtml(d)}</option>`);
  }
  return opts.join('');
}

function renderStepStaffOptions(step, roster, rolesList = []) {
  const list = roster || [];
  const roles = rolesList || [];
  const stepRole = String(step?.role || '').trim();
  const stepName = String(step?.name || '').trim();
  const sameRole = list.filter((s) => s.role === stepRole);
  const otherRole = list.filter((s) => s.role !== stepRole);
  const ordered = [...sameRole, ...otherRole];

  const exactMatch = ordered.find((s) => s.role === stepRole && s.name === stepName);
  const nameMatch = !exactMatch && stepName ? ordered.find((s) => s.name === stepName) : null;
  const matched = exactMatch || nameMatch || null;

  const staffOpts = ordered.map((s) => {
    const val = `${s.role}|${s.name}`;
    const isSelected = matched && matched.role === s.role && matched.name === s.name;
    return `<option value="${escapeHtml(val)}" ${isSelected ? 'selected' : ''}>${escapeHtml(s.role)} ${escapeHtml(s.name)}</option>`;
  });

  const roleOnlyOpts = roles.map((r) => {
    const val = `${r}|`;
    const isSelected = !stepName && stepRole === r;
    return `<option value="${escapeHtml(val)}" ${isSelected ? 'selected' : ''}>${escapeHtml(r)} (직책 전체)</option>`;
  });

  const opts = [...staffOpts];
  if (stepName && !matched) {
    opts.unshift(
      `<option value="__custom__:${escapeHtml(stepRole)}|${escapeHtml(stepName)}" selected>${escapeHtml(`${stepRole} ${stepName}`.trim())} (직접입력)</option>`
    );
  }
  if (roleOnlyOpts.length > 0) {
    opts.push(`<optgroup label="직책 전체 지정">${roleOnlyOpts.join('')}</optgroup>`);
  }

  return opts.join('');
}

export function renderPeopleButtonPicker({
  fieldKey,
  title,
  selectedList,
  roster,
  roles,
  departments,
  selectedDepartment = COMMON_DEPARTMENT,
  excludePerson = null,
}) {
  const isExcluded = (p) => Boolean(excludePerson && canActorConfirmVerifier(p, excludePerson));
  const eligibleRoster = (roster || []).filter((s) => !isExcluded(s));
  const selected = normalizePeopleList(selectedList).filter((p) => !isExcluded(p));
  const isSelected = (role, name) => selected.some((p) => p.role === role && p.name === name);
  const activeDept = normalizeTaskDepartment(selectedDepartment);
  const isAllDept = activeDept === COMMON_DEPARTMENT;
  const visibleRoster = isAllDept
    ? eligibleRoster
    : eligibleRoster.filter((s) => String(s?.department || '').trim() === activeDept);
  const otherRoster = isAllDept
    ? []
    : eligibleRoster.filter((s) => String(s?.department || '').trim() !== activeDept);

  const deptCounts = new Map();
  for (const s of eligibleRoster) {
    const d = String(s?.department || '').trim();
    if (d && d !== COMMON_DEPARTMENT) {
      deptCounts.set(d, (deptCounts.get(d) || 0) + 1);
    }
  }
  const allDeptButtons = (Array.isArray(departments) && departments.length > 0
    ? departments
    : Array.from(deptCounts.keys())
  ).filter((d) => deptCounts.has(d));
  const deptButtons = isAllDept
    ? allDeptButtons
    : deptCounts.has(activeDept)
      ? [activeDept]
      : [];

  return `
    <div id="picker-wrap-${escapeHtml(fieldKey)}" class="person-input-group">
      <div class="person-input-head">
        <strong>${escapeHtml(title)}</strong>
        <span class="muted">${selected.length > 0 ? `${selected.length}명 선택됨` : '클릭하여 추가'}</span>
      </div>

      <div class="selected-people-chips">
        ${
          selected.length > 0
            ? selected
                .map(
                  (p) => `
              <span class="selected-person-chip">
                <span>${escapeHtml(`${p.role} ${p.name}`.trim())}</span>
                <button
                  type="button"
                  data-action="toggle-draft-person"
                  data-target="${escapeHtml(fieldKey)}"
                  data-role="${escapeHtml(p.role)}"
                  data-name="${escapeHtml(p.name)}"
                  aria-label="제거"
                >×</button>
              </span>
            `
                )
                .join('')
            : '<span class="muted">선택된 인원이 없습니다. 아래 직원 버튼을 눌러 추가하세요.</span>'
        }
      </div>

      ${
        deptButtons.length > 0
          ? `<div class="dept-quick-pick-row">
              <span class="muted">부서 일괄:</span>
              ${deptButtons
                .map(
                  (d) => `<button
                    type="button"
                    class="btn-chip btn-dept-pick"
                    data-action="add-dept-draft-people"
                    data-target="${escapeHtml(fieldKey)}"
                    data-dept="${escapeHtml(d)}"
                  >+ ${escapeHtml(d)} (${deptCounts.get(d)}명)</button>`
                )
                .join('')}
            </div>`
          : ''
      }

      <div class="staff-btn-grid">
        ${
          visibleRoster.length > 0
            ? visibleRoster
                .map((s) => {
                  const active = isSelected(s.role, s.name);
                  return `
                    <button
                      type="button"
                      class="staff-pick-btn ${active ? 'is-active' : ''}"
                      data-action="toggle-draft-person"
                      data-target="${escapeHtml(fieldKey)}"
                      data-role="${escapeHtml(s.role)}"
                      data-name="${escapeHtml(s.name)}"
                    >
                      <span>${active ? '✓' : '+'}</span>
                      <span>${escapeHtml(s.role)} ${escapeHtml(s.name)}</span>
                      ${s.department ? `<em class="staff-dept-tag">${escapeHtml(s.department)}</em>` : ''}
                    </button>
                  `;
                })
                .join('')
            : `<span class="muted">${
                isAllDept
                  ? '직원 명부에 등록된 직원이 없습니다.'
                  : `${escapeHtml(activeDept)} 소속으로 등록된 직원이 없습니다.`
              }</span>`
        }
      </div>

      <details class="manual-person-details">
        <summary>${
          otherRoster.length > 0
            ? `타 부서 인원 (${otherRoster.length}명) · 명부 외 직접 추가`
            : '명부 외 인원 직접 추가'
        }</summary>
        ${
          otherRoster.length > 0
            ? `<div class="staff-btn-grid" style="margin-top:8px;">
                ${otherRoster
                  .map((s) => {
                    const active = isSelected(s.role, s.name);
                    return `
                      <button
                        type="button"
                        class="staff-pick-btn ${active ? 'is-active' : ''}"
                        data-action="toggle-draft-person"
                        data-target="${escapeHtml(fieldKey)}"
                        data-role="${escapeHtml(s.role)}"
                        data-name="${escapeHtml(s.name)}"
                      >
                        <span>${active ? '✓' : '+'}</span>
                        <span>${escapeHtml(s.role)} ${escapeHtml(s.name)}</span>
                        ${s.department ? `<em class="staff-dept-tag">${escapeHtml(s.department)}</em>` : ''}
                      </button>
                    `;
                  })
                  .join('')}
              </div>`
            : ''
        }
        <div class="manual-person-row">
          <select id="manual-${escapeHtml(fieldKey)}-role" aria-label="직책">
            ${renderRoleOptions(roles[0] || '', roles)}
          </select>
          <input type="text" id="manual-${escapeHtml(fieldKey)}-name" autocomplete="off" placeholder="이름 입력" />
          <button
            type="button"
            class="btn-secondary btn-sm"
            data-action="add-manual-draft-person"
            data-target="${escapeHtml(fieldKey)}"
          >추가</button>
        </div>
      </details>
    </div>
  `;
}

export function renderTaskFormModal(state) {
  const draft = state.formDraft;
  if (!draft) return '';
  const isEdit = Boolean(draft.id);
  const roster = state.data.staffRoster || [];
  const roles = normalizeRoles(state.data);
  const departments = normalizeDepartments(state.data);
  const templates = getApprovalTemplates(state.data);
  const taskTypesRaw = getTaskTypes(state.data);
  const taskTypes = draft.type && !taskTypesRaw.includes(draft.type) ? [draft.type, ...taskTypesRaw] : taskTypesRaw;
  const typeConfig = getTaskTypeConfig(state.data, draft.type);
  const typeHintText =
    typeConfig.approvalPolicy === 'required'
      ? '결재라인 기본 적용 유형'
      : typeConfig.approvalPolicy === 'optional'
        ? '결재라인 선택 가능 (기본 안 따름)'
        : '결재라인 안 따름 (바로 공유)';
  const typeHintClass =
    typeConfig.approvalPolicy === 'required'
      ? 'is-required'
      : typeConfig.approvalPolicy === 'optional'
        ? 'is-optional'
        : 'is-none';

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="task-form-title">
        <div class="modal-header">
          <h2 id="task-form-title">${isEdit ? '업무 · 지시사항 수정' : '새 업무 · 지시사항 등록'}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="닫기">${icon('close', 'icon-sm')}</button>
        </div>

        <form id="task-form" class="modal-body form-stack" autocomplete="off">

          <div class="form-row-2">
            <label class="form-field">
              <span>일자 *</span>
              <input type="date" name="date" required value="${escapeHtml(draft.date)}" />
            </label>
            <label class="form-field">
              <span>업무 유형 *</span>
              <select name="type" id="form-task-type">
                ${taskTypes.map((t) => `<option value="${escapeHtml(t)}" ${draft.type === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
              </select>
              <small class="type-rule-hint ${typeHintClass}">${escapeHtml(typeHintText)}</small>
            </label>
          </div>

          <div class="form-row-2">
            <label class="form-field">
              <span>부서 카테고리</span>
              <select name="department" id="form-task-department">
                ${renderDepartmentOptions(draft.department || COMMON_DEPARTMENT, departments, { includeCommon: true })}
              </select>
              <small class="muted">진주장례식장은 전체 부서 인원 선택 · 각 부서 선택 시 해당 부서원만 표시</small>
            </label>
            <label class="form-field">
              <span>업무 분야</span>
              <select name="category">
                ${CATEGORIES.map((c) => `<option value="${c}" ${draft.category === c ? 'selected' : ''}>${c}</option>`).join('')}
              </select>
            </label>
          </div>

          <div class="form-row-2">
            <label class="form-field">
              <span>중요도</span>
              <select name="priority">
                ${PRIORITIES.map((p) => `<option value="${p}" ${draft.priority === p ? 'selected' : ''}>${p}</option>`).join('')}
              </select>
            </label>
            <label class="form-field">
              <span>진행 상태</span>
              <select name="status">
                ${TASK_STATUSES.map((s) => `<option value="${s}" ${draft.status === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </label>
          </div>

          <label class="form-field">
            <span>제목 *</span>
            <input type="text" name="title" autocomplete="off" required placeholder="예: VIP 1호실 입관 준비 및 주차 동선 확인" value="${escapeHtml(draft.title)}" />
          </label>

          <label class="form-field">
            <span>빈소 / 장소</span>
            <input type="text" name="location" autocomplete="off" placeholder="예: VIP 1호실, 특2호실, 1층 조리실, 정문 주차장" value="${escapeHtml(draft.location || '')}" />
          </label>

          <label class="form-field">
            <span>상세 내용 / 전달사항</span>
            <textarea name="content" rows="4" autocomplete="off" placeholder="공유할 업무 내용, 지시사항 세부 내용, 유의사항을 입력하세요.">${escapeHtml(draft.content || '')}</textarea>
          </label>

          <div class="people-form-section">
            <div class="section-head-between">
              <h3 class="sub-section-title">담당 및 확인자 (직책 · 이름)</h3>
              ${
                state.session?.isAdmin
                  ? '<button type="button" class="btn-chip" data-action="manage-staff-from-form">직책·이름 수정/추가</button>'
                  : ''
              }
            </div>

            <div class="author-readonly-box">
              <span class="person-label">작성자</span>
              <strong>${escapeHtml(`${draft.author?.role || ''} ${draft.author?.name || ''}`.trim() || '로그인 사용자')}</strong>
              <span class="muted">${isEdit ? '기존 작성자' : '로그인 계정 자동 지정'}</span>
            </div>

            ${renderPeopleButtonPicker({
              fieldKey: 'assignees',
              title: '담당자 (수행자)',
              selectedList: draft.assignees,
              roster,
              roles,
              departments,
              selectedDepartment: draft.department || COMMON_DEPARTMENT,
              excludePerson: draft.author,
            })}

            ${renderPeopleButtonPicker({
              fieldKey: 'verifiers',
              title: '확인자 *',
              selectedList: draft.verifiers,
              roster,
              roles,
              departments,
              selectedDepartment: draft.department || COMMON_DEPARTMENT,
            })}
          </div>

          <div class="approval-builder-section">
            <div class="section-head-between">
              <div class="approval-head-title-wrap">
                <strong class="sub-section-title">결재라인 선택 (${escapeHtml(draft.type)})</strong>
                <span class="badge ${draft.useApprovalLine ? 'badge-directive' : 'badge-share'}">
                  ${draft.useApprovalLine ? `결재 사용 (${(draft.approvalLine || []).length}단계)` : '결재라인 안 따름'}
                </span>
              </div>
              ${
                state.session?.isAdmin
                  ? '<button type="button" class="btn-chip" data-action="manage-types-from-form">유형별 결재 설정</button>'
                  : ''
              }
            </div>

            <div class="approval-mode-pills" role="group" aria-label="결재라인 사용 여부">
              <button
                type="button"
                class="approval-mode-btn ${!draft.useApprovalLine ? 'is-active' : ''}"
                data-action="set-draft-approval-mode"
                data-mode="off"
              >결재라인 안 따름 (결재 불필요)</button>
              <button
                type="button"
                class="approval-mode-btn ${draft.useApprovalLine ? 'is-active' : ''}"
                data-action="set-draft-approval-mode"
                data-mode="on"
              >결재라인 사용 (단계 선택)</button>
            </div>

            ${
              !draft.useApprovalLine
                ? `<div class="approval-none-notice">
                    ${
                      typeConfig.approvalPolicy === 'none'
                        ? `<strong>「${escapeHtml(draft.type)}」</strong> 유형은 결재라인을 따르지 않고 바로 공유·진행됩니다.`
                        : typeConfig.approvalPolicy === 'optional'
                          ? `<strong>「${escapeHtml(draft.type)}」</strong> 유형은 기본으로 결재라인을 따르지 않습니다. 필요한 건만 위 [결재라인 사용]을 눌러 지정하세요.`
                          : `이 업무는 결재라인을 따르지 않도록 선택되었습니다. 필요 시 [결재라인 사용]으로 전환할 수 있습니다.`
                    }
                  </div>`
                : `
                  <div class="template-btns">
                    ${
                      typeConfig.defaultTemplate === 'custom' && (typeConfig.customSteps || []).length > 0
                        ? `<button type="button" class="btn-chip" data-action="apply-approval-tpl" data-tpl="typeDefault">유형 기본 결재선</button>`
                        : ''
                    }
                    <button type="button" class="btn-chip" data-action="apply-approval-tpl" data-tpl="oneStep">${escapeHtml(templates.oneStep.label)}</button>
                    <button type="button" class="btn-chip" data-action="apply-approval-tpl" data-tpl="twoStep">${escapeHtml(templates.twoStep.label)}</button>
                    <button type="button" class="btn-chip" data-action="apply-approval-tpl" data-tpl="threeStep">${escapeHtml(templates.threeStep.label)}</button>
                    <button type="button" class="btn-chip" data-action="apply-approval-tpl" data-tpl="fourStep">${escapeHtml(templates.fourStep.label)}</button>
                  </div>

                  <div id="approval-steps-editor">
                    ${
                      roster.length > 0
                        ? `<div class="approval-staff-picker">
                            <span class="muted">직원 클릭 시 직책 순서에 맞춰 결재 단계에 자동 배치됩니다:</span>
                            <div class="staff-btn-grid">
                              ${roster
                                .map((s) => {
                                  const inLine = (draft.approvalLine || []).some(
                                    (st) => st.role === s.role && st.name === s.name
                                  );
                                  return `
                                    <button
                                      type="button"
                                      class="staff-pick-btn ${inLine ? 'is-active' : ''}"
                                      data-action="add-approval-staff-step"
                                      data-role="${escapeHtml(s.role)}"
                                      data-name="${escapeHtml(s.name)}"
                                    >
                                      <span>${inLine ? '✓' : '+'}</span>
                                      <span>${escapeHtml(s.role)} ${escapeHtml(s.name)}</span>
                                    </button>
                                  `;
                                })
                                .join('')}
                            </div>
                          </div>`
                        : ''
                    }
                    <div class="approval-editor-list">
                      ${(draft.approvalLine || [])
                        .map(
                          (step, idx) => `
                        <div class="approval-editor-row ${roster.length > 0 ? '' : 'is-split'}" data-step-idx="${idx}">
                          <span class="step-num">${idx + 1}차</span>
                          <input type="text" class="step-label-input" data-step-field="stepLabel" data-idx="${idx}" autocomplete="off" value="${escapeHtml(step.stepLabel)}" placeholder="단계명(검토/승인)" />
                          ${
                            roster.length > 0
                              ? `<select class="step-staff-select" data-step-field="staff" data-idx="${idx}" aria-label="결재자(직책·이름) 선택">
                                  ${renderStepStaffOptions(step, roster, roles)}
                                </select>`
                              : `<select class="step-role-select" data-step-field="role" data-idx="${idx}">
                                  ${renderRoleOptions(step.role, roles)}
                                </select>
                                <input type="text" class="step-name-input" data-step-field="name" data-idx="${idx}" autocomplete="off" value="${escapeHtml(step.name || '')}" placeholder="결재자 이름" />`
                          }
                          <button type="button" class="icon-btn danger" data-action="remove-approval-step" data-idx="${idx}" title="단계 삭제">
                            ${icon('trash', 'icon-sm')}
                          </button>
                        </div>
                      `
                        )
                        .join('')}
                    </div>
                    <button type="button" class="btn-secondary btn-sm" data-action="add-approval-step">
                      ${icon('plus', 'icon-sm')}
                      <span>직접 단계 추가</span>
                    </button>
                  </div>
                `
            }
          </div>

          <div class="modal-footer">
            <button type="button" class="btn-secondary" data-action="close-modal">취소</button>
            <button type="submit" class="btn-primary">${isEdit ? '수정 저장' : '등록 저장'}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function renderTaskDetailModal(state) {
  const task = state.data.tasks.find((t) => t.id === state.detailTaskId);
  if (!task) return '';
  const sum = getApprovalSummary(task);
  const aSum = getAssigneeSummary(task);
  const vSum = getVerificationSummary(task);
  const profile = state.currentProfile;
  const session = state.session;

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="detail-title">
        <div class="modal-header">
          <div class="detail-head-badges">
            <span class="badge">${escapeHtml(task.type)}</span>
            <span class="badge badge-dept">${escapeHtml(normalizeTaskDepartment(task.department))}</span>
            <span class="badge badge-category">${escapeHtml(task.category)}</span>
            <span class="badge">${escapeHtml(task.priority)}</span>
          </div>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="닫기">${icon('close', 'icon-sm')}</button>
        </div>

        <div class="modal-body detail-stack">
          <h2 id="detail-title" class="detail-title">${escapeHtml(task.title)}</h2>
          <div class="detail-submeta">
            <span>일자: <strong>${escapeHtml(formatDateDisplay(task.date))}</strong></span>
            ${task.location ? `<span>장소: <strong>${escapeHtml(task.location)}</strong></span>` : ''}
            ${task.updatedAt ? `<span>최종 수정: ${escapeHtml(formatTimestamp(task.updatedAt))} (${escapeHtml(task.updatedBy || '')})</span>` : ''}
          </div>

          <div class="detail-status-bar">
            <span>진행상태 변경:</span>
            <div class="segmented-control">
              ${TASK_STATUSES.map(
                (st) => `
                <button
                  type="button"
                  class="${task.status === st ? 'active' : ''}"
                  data-action="set-task-status"
                  data-id="${escapeHtml(task.id)}"
                  data-status="${st}"
                >${st}</button>
              `
              ).join('')}
            </div>
          </div>

          <div class="detail-content-box">
            ${task.content ? escapeHtml(task.content).replace(/\n/g, '<br/>') : '<span class="muted">상세 내용이 없습니다.</span>'}
          </div>

          <div class="detail-people-box">
            <div><span class="muted">작성자</span><strong>${escapeHtml(task.author?.role || '')} ${escapeHtml(task.author?.name || '')}</strong></div>
            <div class="detail-verifiers-wrap">
              <div class="detail-verifiers-head">
                <span class="muted">담당자 현황</span>
                ${
                  aSum.total > 0
                    ? `<span class="verifier-count-badge ${aSum.allConfirmed ? 'all-done' : ''}">${aSum.confirmedCount}/${aSum.total}명 확인</span>`
                    : '<strong>미지정</strong>'
                }
              </div>
              ${aSum.total > 0 ? renderAssigneeStatusChips(task, session) : ''}
            </div>
            <div class="detail-verifiers-wrap">
              <div class="detail-verifiers-head">
                <span class="muted">확인자 현황</span>
                ${
                  vSum.total > 0
                    ? `<span class="verifier-count-badge ${vSum.allConfirmed ? 'all-done' : ''}">${vSum.confirmedCount}/${vSum.total}명 확인완료</span>`
                    : '<strong>미지정</strong>'
                }
              </div>
              ${
                vSum.total > 0
                  ? `<div class="detail-verifiers-list">
                      ${vSum.verifiers
                        .map((v) => {
                          const isMe = canActorConfirmVerifier(v, session);
                          const timeTxt = v.confirmed && v.confirmedAt ? ` (${formatTimestamp(v.confirmedAt)})` : '';
                          return `
                            <div class="detail-verifier-row ${v.confirmed ? 'is-confirmed' : ''}">
                              <strong class="verifier-name-pill ${v.confirmed ? 'is-confirmed' : ''}">${escapeHtml(`${v.role} ${v.name}`.trim())}</strong>
                              ${
                                isMe
                                  ? `<button
                                      type="button"
                                      class="btn-sm ${v.confirmed ? 'btn-confirmed' : 'btn-primary'}"
                                      data-action="toggle-confirm"
                                      data-id="${escapeHtml(task.id)}"
                                      data-role="${escapeHtml(v.role)}"
                                      data-name="${escapeHtml(v.name)}"
                                    >
                                      ${v.confirmed ? `확인완료${escapeHtml(timeTxt)}` : '확인체크'}
                                    </button>`
                                  : `<span class="verifier-state-pill ${v.confirmed ? 'confirmed' : 'waiting'}">
                                      ${v.confirmed ? `확인완료${escapeHtml(timeTxt)}` : '확인체크 (미확인)'}
                                    </span>`
                              }
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
                  : ''
              }
            </div>
          </div>

          ${
            sum.enabled
              ? `
            <section class="detail-approval-section">
              <div class="approval-box-head">
                <h3>${task.type === '지시사항' ? '지시사항 결재라인' : `${escapeHtml(task.type)} 결재라인`} (${escapeHtml(sum.overallStatus)})</h3>
                ${
                  sum.overallStatus === '보류' && canActorDeleteTask(task, session)
                    ? `<button type="button" class="btn-secondary btn-sm" data-action="resubmit-approval" data-id="${escapeHtml(task.id)}">재상신 (결재 초기화)</button>`
                    : ''
                }
              </div>

              <div class="detail-approval-list">
                ${task.approvalLine
                  .map((step, idx) => {
                    const isTurn =
                      sum.currentStepIndex === idx && step.status === '대기' && sum.overallStatus !== '보류';
                    const canActOnTurn = isTurn && canActorActOnApprovalStep(step, session);
                    return `
                      <div class="detail-approval-item ${isTurn ? 'is-turn' : ''} step-${step.status === '승인' ? 'approved' : step.status === '보류' ? 'hold' : 'wait'}">
                        <div class="dai-main">
                          <span class="dai-badge">${idx + 1}차 · ${escapeHtml(step.stepLabel)}</span>
                          <strong>${escapeHtml(step.role)} ${escapeHtml(step.name || '(미지정)')}</strong>
                          <span class="dai-status">${escapeHtml(step.status)}</span>
                        </div>
                        ${
                          step.actedAt
                            ? `<div class="dai-meta">처리: ${escapeHtml(step.actedByRole)} ${escapeHtml(step.actedByName)} · ${escapeHtml(formatTimestamp(step.actedAt))}</div>`
                            : ''
                        }
                        ${step.comment ? `<div class="dai-comment">의견: ${escapeHtml(step.comment)}</div>` : ''}
                        ${
                          canActOnTurn
                            ? `
                          <div class="dai-action-box">
                            <div class="dai-signer-note">현재 접속 결재자: <strong>${escapeHtml(`${session?.role || profile.role || ''} ${session?.name || profile.name || ''}`.trim())}</strong></div>
                            <input type="text" id="approval-comment-input" autocomplete="off" placeholder="결재 의견 또는 보류 사유 입력 (선택)" />
                            <div class="dai-action-btns">
                              <button type="button" class="btn-primary btn-sm" data-action="approve-step" data-id="${escapeHtml(task.id)}" data-step-id="${escapeHtml(step.id)}">승인</button>
                              <button type="button" class="btn-danger btn-sm" data-action="hold-step" data-id="${escapeHtml(task.id)}" data-step-id="${escapeHtml(step.id)}">보류</button>
                            </div>
                          </div>
                        `
                            : isTurn
                              ? `<div class="dai-meta">결재 대기 중 (${escapeHtml(`${step.role} ${step.name || ''}`.trim())} 본인 로그인 시 결재 가능)</div>`
                              : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `
              : ''
          }

          <section class="comments-section">
            <h3>업무 공유 댓글 · 처리 이력 (${(task.comments || []).length})</h3>
            <div class="comments-list">
              ${
                task.comments && task.comments.length > 0
                  ? task.comments
                      .map(
                        (c) => `
                    <div class="comment-item">
                      <div class="comment-head">
                        <strong>${escapeHtml(c.role)} ${escapeHtml(c.name)}</strong>
                        <div class="comment-head-right">
                          <span class="muted">${escapeHtml(formatTimestamp(c.createdAt))}</span>
                          ${
                            canActorDeleteComment(c, session)
                              ? `<button type="button" class="btn-comment-delete" data-action="delete-comment" data-id="${escapeHtml(task.id)}" data-comment-id="${escapeHtml(c.id)}" aria-label="댓글 삭제">삭제</button>`
                              : ''
                          }
                        </div>
                      </div>
                      <p>${escapeHtml(c.text)}</p>
                    </div>
                  `
                      )
                      .join('')
                  : '<p class="muted">아직 등록된 전달사항이 없습니다.</p>'
              }
            </div>
            <form id="comment-form" data-id="${escapeHtml(task.id)}" class="comment-form" autocomplete="off">
              <textarea id="comment-input" rows="2" enterkeyhint="enter" autocomplete="off" placeholder="${escapeHtml(`${profile.role || ''} ${profile.name || ''}`.trim() || '작성자')}님으로 전달사항 남기기 (Enter로 줄바꿈, 등록 버튼으로 저장)..." required></textarea>
              <button type="submit" class="btn-primary btn-sm">등록</button>
            </form>
          </section>

          <div class="modal-footer space-between">
            <div class="footer-left-btns">
              ${
                canActorDeleteTask(task, session)
                  ? `<button type="button" class="btn-danger btn-sm" data-action="delete-task" data-id="${escapeHtml(task.id)}">삭제</button>`
                  : ''
              }
              <button type="button" class="btn-secondary btn-sm" data-action="copy-share" data-id="${escapeHtml(task.id)}">공유텍스트 복사</button>
            </div>
            <div class="footer-right-btns">
              ${
                canActorEditTask(task, session)
                  ? `<button type="button" class="btn-secondary" data-action="open-edit" data-id="${escapeHtml(task.id)}">수정</button>`
                  : `<span class="muted">수정(작성자) · 삭제(작성자·관리자)</span>`
              }
              <button type="button" class="btn-primary" data-action="close-modal">닫기</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderApkDownloadCard({ compact = false } = {}) {
  if (isCapacitorNative()) return '';
  if (typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent || '')) {
    return '';
  }
  const mobileCtx = getMobileNotificationContext();
  const isAndroidKakao =
    mobileCtx.isInAppBrowser &&
    typeof navigator !== 'undefined' &&
    /Android/i.test(navigator.userAgent || '');

  const chromeIntentUrl =
    'intent://sonhyunduck-glitch.github.io/jinjugroup/apk.html?ext=1#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' +
    encodeURIComponent('https://sonhyunduck-glitch.github.io/jinjugroup/apk.html?ext=1') +
    ';end';

  const actionHref = isAndroidKakao ? chromeIntentUrl : './apk.html';
  const btnText = isAndroidKakao ? 'Chrome에서 APK 받기' : 'APK 설치하기';

  if (compact) {
    return `
      <div class="pwa-install-card apk-install-card">
        <div class="pwa-install-text">
          <strong>안드로이드 전용 앱(APK) 설치</strong>
          <span class="muted">앱이 완전히 꺼져도 소리·진동 알림이 오는 전용 앱입니다.</span>
        </div>
        <a class="btn-primary btn-sm pwa-install-btn" href="${escapeHtml(actionHref)}">${escapeHtml(btnText)}</a>
      </div>
    `;
  }

  return `
    <div class="pwa-install-card apk-install-card">
      <div class="pwa-install-text">
        <strong>안드로이드 전용 앱(APK) 설치 (권장)</strong>
        <span class="muted">카카오톡 안에서 눌러도 Chrome으로 전환해 전용 APK를 설치할 수 있습니다.</span>
      </div>
      <a class="btn-primary btn-sm pwa-install-btn" href="${escapeHtml(actionHref)}">${escapeHtml(btnText)}</a>
    </div>
  `;
}

export function renderPwaInstallCard(state, { compact = false } = {}) {
  if (state.pwaInstalled) {
    if (compact) return '';
    return `
      <div class="pwa-install-card is-installed">
        <div class="pwa-install-text">
          <strong>앱(PWA) 모드로 실행 중</strong>
          <span class="muted">홈 화면에서 바로 실행되는 독립 앱 상태입니다.</span>
        </div>
        <span class="badge badge-handover">설치됨</span>
      </div>
    `;
  }

  if (state.pwaInstallPrompt) {
    return `
      <div class="pwa-install-card">
        <div class="pwa-install-text">
          <strong>휴대폰·PC 앱으로 설치하기</strong>
          <span class="muted">홈 화면에 아이콘을 추가해 일반 앱처럼 빠르게 열고 알림을 받을 수 있습니다.</span>
        </div>
        <button type="button" class="btn-primary btn-sm pwa-install-btn" data-action="install-pwa">앱 설치하기</button>
      </div>
    `;
  }

  if (state.isIosBrowser) {
    return `
      <div class="pwa-install-card">
        <div class="pwa-install-text">
          <strong>아이폰 · iPad 홈 화면에 앱 추가</strong>
          <span class="muted">Safari 하단 <strong>공유(↑)</strong> 버튼 → <strong>[홈 화면에 추가]</strong>를 누르면 앱으로 설치됩니다.</span>
        </div>
      </div>
    `;
  }

  if (compact) return '';
  return `
    <div class="pwa-install-card">
      <div class="pwa-install-text">
        <strong>모바일 · PC 앱 설치 (PWA)</strong>
        <span class="muted">크롬/엣지 브라우저 메뉴(⋮)에서 <strong>[앱 설치]</strong> 또는 <strong>[홈 화면에 추가]</strong>를 선택하면 앱처럼 실행할 수 있습니다.</span>
      </div>
    </div>
  `;
}

export function renderLoginScreen(state) {
  return `
    <div class="login-shell">
      <div class="login-card">
        <div class="login-brand">
          <div class="brand-mark lg" aria-hidden="true">
            <img class="brand-logo-img" src="./assets/jinju-logo.png?v=20261207b" alt="진주장례식장 로고" />
          </div>
          <div>
            <h1>진주장례식장 업무공유</h1>
            <p class="muted">일·월·연 업무관리 및 지시사항 결재 시스템</p>
          </div>
        </div>

        <form id="login-form" class="form-stack">
          <label class="form-field">
            <span>계정 ID</span>
            <input type="text" name="username" autocomplete="username" placeholder="계정 ID 입력" required autofocus />
          </label>

          <label class="form-field">
            <span>비밀번호</span>
            <input type="password" name="password" autocomplete="current-password" placeholder="비밀번호 입력" required />
          </label>

          <label class="inline-check">
            <input type="checkbox" name="autoLogin" ${state.autoLoginEnabled ? 'checked' : ''} />
            <span>자동 로그인 (이 기기에서 로그인 유지)</span>
          </label>

          ${
            state.loginError
              ? `<div class="login-error" role="alert">${escapeHtml(state.loginError)}</div>`
              : ''
          }

          <button type="submit" class="btn-primary login-submit-btn">로그인</button>
        </form>

        ${renderPwaInstallCard(state, { compact: true })}
        ${renderApkDownloadCard({ compact: true })}
        <p class="login-help">계정 발급 및 비밀번호 문의는 관리자에게 요청해 주세요.</p>
      </div>
    </div>
  `;
}

export function renderSettingsModal(state) {
  if (!state.settingsOpen || !state.session) return '';
  const isLoggedIn = Boolean(state.session);
  const isAdmin = Boolean(state.session?.isAdmin);
  let tab = state.settingsTab || (isAdmin ? 'accounts' : 'profile');
  if (tab === 'storage') tab = isAdmin ? 'accounts' : 'profile';
  if (!isAdmin && (tab === 'accounts' || tab === 'staff' || tab === 'types')) tab = 'profile';

  const profile = state.currentProfile;
  const roster = state.data.staffRoster || [];
  const roles = normalizeRoles(state.data);
  const departments = normalizeDepartments(state.data);
  const accounts = state.data.accounts || [];
  const typeConfigs = normalizeTaskTypeConfigs(state.data);
  const templates = getApprovalTemplates(state.data);

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div class="modal-header">
          <h2 id="settings-title">${isAdmin ? '관리자 설정 · 계정 · 직책 · 결재' : '내 계정 · 환경설정'}</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="닫기">${icon('close', 'icon-sm')}</button>
        </div>

        <div class="modal-tabs">
          ${
            isAdmin
              ? `
            <button type="button" class="${tab === 'accounts' ? 'active' : ''}" data-action="set-settings-tab" data-tab="accounts">계정 관리</button>
            <button type="button" class="${tab === 'staff' ? 'active' : ''}" data-action="set-settings-tab" data-tab="staff">부서 · 직책 · 직원</button>
            <button type="button" class="${tab === 'types' ? 'active' : ''}" data-action="set-settings-tab" data-tab="types">유형 · 결재</button>
          `
              : ''
          }
          ${
            isLoggedIn
              ? `<button type="button" class="${tab === 'profile' ? 'active' : ''}" data-action="set-settings-tab" data-tab="profile">내 정보 · 백업</button>`
              : ''
          }
        </div>

        <div class="modal-body form-stack">
          ${
            state.stashedDraft
              ? `<div class="return-draft-banner">
                  <span>업무 작성 중 관리 화면으로 이동했습니다.</span>
                  <button type="button" class="btn-primary btn-sm" data-action="return-to-draft">작성 화면으로 돌아가기</button>
                </div>`
              : ''
          }
          ${
            tab === 'accounts' && isAdmin
              ? `
            <section class="settings-card">
              <h3>계정 목록 및 ID·비밀번호 관리 (${accounts.length}개)</h3>
              <p class="muted">관리자가 직원별 로그인 계정 ID, 비밀번호, 직책, 권한을 지정·수정할 수 있습니다.</p>
              <div class="manage-list">
                ${accounts
                  .map((acc) => {
                    const isEditing = state.editingAccountId === acc.id;
                    if (isEditing) {
                      return `
                        <form id="edit-account-form" data-id="${escapeHtml(acc.id)}" class="manage-edit-row" autocomplete="off">
                          <div class="manage-edit-inputs">
                            <div class="form-row-2">
                              <label class="form-field">
                                <span>계정 ID *</span>
                                <input type="text" name="username" autocomplete="off" value="${escapeHtml(acc.username)}" required />
                              </label>
                              <label class="form-field">
                                <span>새 비밀번호 (변경 시 입력)</span>
                                <input type="password" name="password" autocomplete="new-password" placeholder="미입력 시 기존 비밀번호 유지" />
                              </label>
                            </div>
                            <div class="form-row-3">
                              <label class="form-field">
                                <span>소속 부서</span>
                                <select name="department">${renderDepartmentOptions(acc.department || '', departments, { includeUnset: true })}</select>
                              </label>
                              <label class="form-field">
                                <span>직책 *</span>
                                <select name="role">${renderRoleOptions(acc.role, roles)}</select>
                              </label>
                              <label class="form-field">
                                <span>이름 *</span>
                                <input type="text" name="name" autocomplete="off" value="${escapeHtml(acc.name)}" required />
                              </label>
                            </div>
                            <div class="account-flags-row">
                              <label class="inline-check">
                                <input type="checkbox" name="isAdmin" ${acc.isAdmin ? 'checked' : ''} />
                                <span>관리자 권한</span>
                              </label>
                              <label class="inline-check">
                                <input type="checkbox" name="active" ${acc.active !== false ? 'checked' : ''} />
                                <span>계정 사용 가능 (활성)</span>
                              </label>
                            </div>
                          </div>
                          <div class="manage-row-actions">
                            <button type="submit" class="btn-primary btn-sm">저장</button>
                            <button type="button" class="btn-secondary btn-sm" data-action="cancel-edit-account">취소</button>
                          </div>
                        </form>
                      `;
                    }
                    return `
                      <div class="manage-row">
                        <div class="manage-staff-info">
                          <span class="badge ${acc.isAdmin ? 'badge-directive' : 'badge-category'}">${acc.isAdmin ? '관리자' : '일반'}</span>
                          ${acc.department ? `<span class="badge badge-dept">${escapeHtml(acc.department)}</span>` : ''}
                          <strong>${escapeHtml(acc.username)}</strong>
                          <span class="muted">${escapeHtml(acc.role)} ${escapeHtml(acc.name)}</span>
                          ${acc.active === false ? '<span class="badge badge-urgent">중지됨</span>' : ''}
                        </div>
                        <div class="manage-row-actions">
                          <button type="button" class="btn-secondary btn-sm" data-action="start-edit-account" data-id="${escapeHtml(acc.id)}">수정·비번변경</button>
                          <button type="button" class="btn-danger btn-sm" data-action="delete-account" data-id="${escapeHtml(acc.id)}">삭제</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </section>

            <section class="settings-card">
              <div class="section-head-between">
                <h3>새 계정 발급 (ID · 패스워드 지정)</h3>
                <button type="button" class="btn-chip" data-action="set-settings-tab" data-tab="staff">직책·직원 탭에서 편집 (${roles.length}직책 · ${roster.length}명)</button>
              </div>
              <form id="add-account-form" class="form-stack" autocomplete="off">
                <label class="form-field">
                  <span>직원 명부에서 불러오기 (직책·직원 탭 연동)</span>
                  <select id="account-staff-picker" aria-label="직원 명부에서 불러오기">
                    <option value="">${roster.length > 0 ? '직접 입력하거나 등록된 직원을 선택하세요' : '등록된 직원이 없습니다 (직책·직원 탭에서 등록하거나 아래 직접 입력)'}</option>
                    ${roster
                      .map((s) => {
                        const existingAcc = accounts.find((a) => a.role === s.role && a.name === s.name);
                        const statusTxt = existingAcc ? `계정 있음: ${existingAcc.username}` : '계정 미발급';
                        return `<option value="${escapeHtml(s.role)}|${escapeHtml(s.name)}|${escapeHtml(s.department || '')}">${escapeHtml(s.department ? `[${s.department}] ` : '')}${escapeHtml(s.role)} · ${escapeHtml(s.name)} (${escapeHtml(statusTxt)})</option>`;
                      })
                      .join('')}
                  </select>
                </label>
                <div class="form-row-2">
                  <label class="form-field">
                    <span>계정 ID *</span>
                    <input type="text" name="username" autocomplete="off" placeholder="예: staff01" required />
                  </label>
                  <label class="form-field">
                    <span>비밀번호 * (4자 이상)</span>
                    <input type="password" name="password" autocomplete="new-password" placeholder="초기 비밀번호 입력" required />
                  </label>
                </div>
                <div class="form-row-3">
                  <label class="form-field">
                    <span>소속 부서</span>
                    <select name="department">${renderDepartmentOptions('', departments, { includeUnset: true })}</select>
                  </label>
                  <label class="form-field">
                    <span>직책 *</span>
                    <select name="role">${renderRoleOptions(roles[0] || '', roles)}</select>
                  </label>
                  <label class="form-field">
                    <span>이름 *</span>
                    <input type="text" name="name" autocomplete="off" placeholder="직원 이름" required />
                  </label>
                </div>
                <div class="account-flags-row">
                  <label class="inline-check">
                    <input type="checkbox" name="isAdmin" />
                    <span>관리자 권한 부여</span>
                  </label>
                  <label class="inline-check">
                    <input type="checkbox" name="syncToRoster" checked />
                    <span>직원 명부에도 함께 등록</span>
                  </label>
                </div>
                <div>
                  <button type="submit" class="btn-primary btn-sm">계정 생성</button>
                </div>
              </form>
            </section>
          `
              : tab === 'staff' && isAdmin
                ? `
              <section class="settings-card">
                <h3>부서 카테고리 관리 (${1 + departments.length}개)</h3>
                <p class="muted">진주장례식장(전체 인원 선택) · ${escapeHtml(departments.join(' · '))}로 구분되며, 대표이사·관리이사·관리자는 전체를, 일반 직원은 확인자·담당자로 지정된 업무만 열람합니다.</p>
                <div class="manage-list">
                  <div class="manage-row">
                    <span class="manage-role-name">${escapeHtml(COMMON_DEPARTMENT)} <span class="badge badge-dept">전체 부서</span></span>
                    <div class="manage-row-actions">
                      <span class="muted">기본 카테고리</span>
                    </div>
                  </div>
                  ${departments
                    .map((d) => {
                      const isEditing = state.editingDepartment === d;
                      if (isEditing) {
                        return `
                          <form id="edit-department-form" data-old-dept="${escapeHtml(d)}" class="manage-edit-row" autocomplete="off">
                            <div class="manage-edit-inputs">
                              <input type="text" name="newDept" autocomplete="off" value="${escapeHtml(d)}" placeholder="부서명" required autofocus />
                              <label class="inline-check">
                                <input type="checkbox" name="updateExisting" checked />
                                <span>기존 업무·직원의 부서명도 함께 변경</span>
                              </label>
                            </div>
                            <div class="manage-row-actions">
                              <button type="submit" class="btn-primary btn-sm">저장</button>
                              <button type="button" class="btn-secondary btn-sm" data-action="cancel-edit-department">취소</button>
                            </div>
                          </form>
                        `;
                      }
                      return `
                        <div class="manage-row">
                          <span class="manage-role-name">${escapeHtml(d)}</span>
                          <div class="manage-row-actions">
                            <button type="button" class="btn-secondary btn-sm" data-action="start-edit-department" data-dept="${escapeHtml(d)}">수정</button>
                            <button type="button" class="btn-danger btn-sm" data-action="delete-department" data-dept="${escapeHtml(d)}">삭제</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')}
                </div>
                <form id="add-department-form" class="form-inline-add" autocomplete="off">
                  <input type="text" name="deptName" autocomplete="off" placeholder="새 부서명 입력 (예: 의전팀)" required />
                  <button type="submit" class="btn-primary btn-sm">부서 추가</button>
                </form>
              </section>

              <section class="settings-card">
                <h3>직책 목록 관리 (${roles.length}개)</h3>
              <p class="muted">장례식장 운영에 맞게 직책을 추가·수정·삭제할 수 있습니다.</p>
              <div class="manage-list">
                ${roles
                  .map((r) => {
                    const isEditing = state.editingRole === r;
                    if (isEditing) {
                      return `
                        <form id="edit-role-form" data-old-role="${escapeHtml(r)}" class="manage-edit-row" autocomplete="off">
                          <div class="manage-edit-inputs">
                            <input type="text" name="newRole" autocomplete="off" value="${escapeHtml(r)}" placeholder="직책명" required autofocus />
                            <label class="inline-check">
                              <input type="checkbox" name="updateExisting" checked />
                              <span>기존 업무 기록의 직책도 함께 변경</span>
                            </label>
                          </div>
                          <div class="manage-row-actions">
                            <button type="submit" class="btn-primary btn-sm">저장</button>
                            <button type="button" class="btn-secondary btn-sm" data-action="cancel-edit-role">취소</button>
                          </div>
                        </form>
                      `;
                    }
                    return `
                      <div class="manage-row">
                        <span class="manage-role-name">${escapeHtml(r)}</span>
                        <div class="manage-row-actions">
                          <button type="button" class="btn-secondary btn-sm" data-action="start-edit-role" data-role="${escapeHtml(r)}">수정</button>
                          <button type="button" class="btn-danger btn-sm" data-action="delete-role" data-role="${escapeHtml(r)}">삭제</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
              <form id="add-role-form" class="form-inline-add" autocomplete="off">
                <input type="text" name="roleName" autocomplete="off" placeholder="새 직책명 입력" required />
                <button type="submit" class="btn-primary btn-sm">직책 추가</button>
              </form>
            </section>

            <section class="settings-card">
              <h3>직원 명부 (직책 · 이름) 수정/관리 (${roster.length}명)</h3>
              <p class="muted">등록된 직원의 직책과 이름을 수정하거나 새 직원을 추가할 수 있습니다.</p>
              <div class="manage-list">
                ${
                  roster.length > 0
                    ? roster
                        .map((s) => {
                          const isEditing = state.editingStaffId === s.id;
                          if (isEditing) {
                            return `
                              <form id="edit-staff-form" data-id="${escapeHtml(s.id)}" class="manage-edit-row" autocomplete="off">
                                <div class="manage-edit-inputs">
                                  <div class="form-row-3">
                                    <select name="department" aria-label="부서 선택">${renderDepartmentOptions(s.department || '', departments, { includeUnset: true })}</select>
                                    <select name="role" aria-label="직책 선택">${renderRoleOptions(s.role, roles)}</select>
                                    <input type="text" name="name" autocomplete="off" value="${escapeHtml(s.name)}" placeholder="이름" required />
                                  </div>
                                  <label class="inline-check">
                                    <input type="checkbox" name="updateExisting" checked />
                                    <span>기존 업무 기록의 이름·직책도 함께 변경</span>
                                  </label>
                                </div>
                                <div class="manage-row-actions">
                                  <button type="submit" class="btn-primary btn-sm">저장</button>
                                  <button type="button" class="btn-secondary btn-sm" data-action="cancel-edit-staff">취소</button>
                                </div>
                              </form>
                            `;
                          }
                          return `
                            <div class="manage-row">
                              <div class="manage-staff-info">
                                ${s.department ? `<span class="badge badge-dept">${escapeHtml(s.department)}</span>` : ''}
                                <span class="badge badge-category">${escapeHtml(s.role)}</span>
                                <strong>${escapeHtml(s.name)}</strong>
                              </div>
                              <div class="manage-row-actions">
                                <button type="button" class="btn-secondary btn-sm" data-action="start-edit-staff" data-id="${escapeHtml(s.id)}">수정</button>
                                <button type="button" class="btn-danger btn-sm" data-action="remove-staff" data-id="${escapeHtml(s.id)}">삭제</button>
                              </div>
                            </div>
                          `;
                        })
                        .join('')
                    : '<p class="muted">등록된 직원이 없습니다. 아래에서 직원을 추가해 주세요.</p>'
                }
              </div>
              <form id="add-staff-form" class="form-row-4" autocomplete="off">
                <select name="department" aria-label="추가할 부서">${renderDepartmentOptions('', departments, { includeUnset: true })}</select>
                <select name="role" aria-label="추가할 직책">${renderRoleOptions(roles[0] || '', roles)}</select>
                <input type="text" name="name" autocomplete="off" placeholder="새 직원 이름" required />
                <button type="submit" class="btn-primary btn-sm">직원 추가</button>
              </form>
            </section>
          `
                : tab === 'types' && isAdmin
                  ? `
            <section class="settings-card">
              <h3>업무유형별 결재라인 규칙 설정 (${typeConfigs.length}개)</h3>
              <p class="muted">업무유형에 따라 결재라인을 자동으로 적용하거나, 결재라인을 따르지 않고 바로 공유하도록 지정할 수 있습니다.</p>
              <div class="manage-list">
                ${typeConfigs
                  .map((tc) => {
                    const previewSteps =
                      tc.approvalPolicy === 'none'
                        ? []
                        : buildDefaultApprovalLineForType(state.data, tc.type);
                    const policyBadgeCls =
                      tc.approvalPolicy === 'required'
                        ? 'badge-directive'
                        : tc.approvalPolicy === 'optional'
                          ? 'badge-handover'
                          : 'badge-share';
                    return `
                      <div class="type-config-item">
                        <div class="type-config-head">
                          <div class="manage-staff-info">
                            <span class="badge ${policyBadgeCls}">${escapeHtml(tc.type)}</span>
                            <span class="muted">${escapeHtml(APPROVAL_POLICIES[tc.approvalPolicy] || tc.approvalPolicy)}</span>
                          </div>
                          ${
                            typeConfigs.length > 1
                              ? `<button type="button" class="btn-danger btn-sm" data-action="delete-task-type" data-type="${escapeHtml(tc.type)}">삭제</button>`
                              : ''
                          }
                        </div>

                        <div class="form-row-2">
                          <label class="form-field">
                            <span>결재 여부 규칙</span>
                            <select class="type-policy-select" data-type="${escapeHtml(tc.type)}">
                              <option value="none" ${tc.approvalPolicy === 'none' ? 'selected' : ''}>결재라인 안 따름 (바로 공유)</option>
                              <option value="optional" ${tc.approvalPolicy === 'optional' ? 'selected' : ''}>선택 사용 (기본 안 따름)</option>
                              <option value="required" ${tc.approvalPolicy === 'required' ? 'selected' : ''}>결재라인 기본 적용</option>
                            </select>
                          </label>
                          ${
                            tc.approvalPolicy !== 'none'
                              ? `<label class="form-field">
                                  <span>기본 결재선</span>
                                  <select class="type-template-select" data-type="${escapeHtml(tc.type)}">
                                    <option value="oneStep" ${tc.defaultTemplate === 'oneStep' ? 'selected' : ''}>${escapeHtml(templates.oneStep.label)}</option>
                                    <option value="twoStep" ${tc.defaultTemplate === 'twoStep' ? 'selected' : ''}>${escapeHtml(templates.twoStep.label)}</option>
                                    <option value="threeStep" ${tc.defaultTemplate === 'threeStep' ? 'selected' : ''}>${escapeHtml(templates.threeStep.label)}</option>
                                    <option value="fourStep" ${tc.defaultTemplate === 'fourStep' ? 'selected' : ''}>${escapeHtml(templates.fourStep.label)}</option>
                                    <option value="custom" ${tc.defaultTemplate === 'custom' ? 'selected' : ''}>맞춤 결재선 직접 지정</option>
                                  </select>
                                </label>`
                              : `<div class="type-none-summary"><span>이 유형은 결재 단계 없이 작성 즉시 공유됩니다.</span></div>`
                          }
                        </div>

                        ${
                          tc.approvalPolicy !== 'none'
                            ? `<div class="type-preview-line">
                                <span class="muted">적용 결재선:</span>
                                <strong>${
                                  previewSteps.length > 0
                                    ? previewSteps
                                        .map((st, idx) => `${idx + 1}차 ${escapeHtml(st.role)} ${escapeHtml(st.name || '(미지정)')}`.trim())
                                        .join(' → ')
                                    : '지정된 결재자 없음 (아래에서 직원 선택)'
                                }</strong>
                              </div>`
                            : ''
                        }

                        ${
                          tc.approvalPolicy !== 'none' && tc.defaultTemplate === 'custom'
                            ? `<div class="type-custom-steps-box">
                                <div class="selected-people-chips">
                                  ${
                                    (tc.customSteps || []).length > 0
                                      ? tc.customSteps
                                          .map(
                                            (cs, cIdx) => `
                                          <span class="selected-person-chip">
                                            <span>${cIdx + 1}차 ${escapeHtml(`${cs.role} ${cs.name}`.trim())}</span>
                                            <button
                                              type="button"
                                              data-action="remove-type-custom-step"
                                              data-type="${escapeHtml(tc.type)}"
                                              data-idx="${cIdx}"
                                              aria-label="제거"
                                            >×</button>
                                          </span>
                                        `
                                          )
                                          .join('')
                                      : '<span class="muted">아래 직원을 클릭하면 직책 순서에 맞춰 이 유형의 기본 결재선이 구성됩니다.</span>'
                                  }
                                </div>
                                ${
                                  roster.length > 0
                                    ? `<div class="staff-btn-grid">
                                        ${roster
                                          .map((s) => {
                                            const active = (tc.customSteps || []).some(
                                              (cs) => cs.role === s.role && cs.name === s.name
                                            );
                                            return `
                                              <button
                                                type="button"
                                                class="staff-pick-btn ${active ? 'is-active' : ''}"
                                                data-action="toggle-type-custom-staff"
                                                data-type="${escapeHtml(tc.type)}"
                                                data-role="${escapeHtml(s.role)}"
                                                data-name="${escapeHtml(s.name)}"
                                              >
                                                <span>${active ? '✓' : '+'}</span>
                                                <span>${escapeHtml(s.role)} ${escapeHtml(s.name)}</span>
                                              </button>
                                            `;
                                          })
                                          .join('')}
                                      </div>`
                                    : '<p class="muted">직책·직원 탭에서 직원을 먼저 등록해 주세요.</p>'
                                }
                              </div>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>

              <form id="add-task-type-form" class="form-row-3" autocomplete="off">
                <input type="text" name="typeName" autocomplete="off" placeholder="새 업무유형 (예: 발주·지출)" required />
                <select name="approvalPolicy" aria-label="결재 여부">
                  <option value="none">결재라인 안 따름</option>
                  <option value="optional">선택 사용 (기본 안 따름)</option>
                  <option value="required">결재라인 기본 적용</option>
                </select>
                <button type="submit" class="btn-primary btn-sm">유형 추가</button>
              </form>
            </section>
          `
                : tab === 'profile' && isLoggedIn
                  ? `
            <section class="settings-card">
              <div class="section-head-between">
                <h3>현재 로그인 계정</h3>
                <button type="button" class="btn-danger btn-sm" data-action="logout">로그아웃</button>
              </div>
              <p class="muted">
                계정 ID: <strong>${escapeHtml(state.session.username)}</strong> ·
                권한: <strong>${state.session.isAdmin ? '관리자' : '일반 사용자'}</strong>
              </p>
              <label class="inline-check">
                <input type="checkbox" id="profile-autologin-toggle" ${state.autoLoginEnabled ? 'checked' : ''} />
                <span>자동 로그인 유지 (브라우저를 닫았다 열어도 로그인 유지)</span>
              </label>
              <form id="profile-form" class="form-row-3" autocomplete="off">
                <select name="role" aria-label="내 직책">${renderRoleOptions(profile.role || roles[0] || '', roles)}</select>
                <input type="text" name="name" autocomplete="off" value="${escapeHtml(profile.name)}" placeholder="내 이름" required />
                <button type="submit" class="btn-primary">서명 프로필 적용</button>
              </form>
            </section>

            <section class="settings-card">
              <h3>내 비밀번호 변경</h3>
              <form id="change-own-password-form" class="form-stack" autocomplete="off">
                <div class="form-row-3">
                  <input type="password" name="currentPassword" autocomplete="off" placeholder="현재 비밀번호" required />
                  <input type="password" name="newPassword" autocomplete="new-password" placeholder="새 비밀번호 (4자 이상)" required />
                  <input type="password" name="confirmPassword" autocomplete="new-password" placeholder="새 비밀번호 확인" required />
                </div>
                <div>
                  <button type="submit" class="btn-secondary btn-sm">비밀번호 변경</button>
                </div>
              </form>
            </section>

            <section class="settings-card">
              <h3>앱 설치 (PWA · 홈 화면 추가)</h3>
              ${renderPwaInstallCard(state)}
            </section>

            ${renderNotificationControlsCard(state, { inSettings: true })}

            <section class="settings-card">
              <h3>데이터 백업 · 복원 (JSON)</h3>
              <p class="muted">현재 저장된 모든 일자별/월별/연별 업무 및 결재 데이터를 파일로 보관하거나 복원합니다.</p>
              <div class="backup-actions">
                <button type="button" class="btn-secondary" data-action="export-json">JSON 파일로 백업 다운로드</button>
                ${
                  isAdmin
                    ? `
                  <label class="btn-secondary file-upload-btn">
                    <span>백업 파일 불러오기</span>
                    <input type="file" id="import-json-input" accept=".json,application/json" hidden />
                  </label>
                  <button type="button" class="btn-danger" data-action="reset-demo-data">전체 데이터 초기화</button>
                `
                    : ''
                }
              </div>
            </section>
          `
              : ''
          }
        </div>
      </div>
    </div>
  `;
}

function renderNotificationControlsCard(state, { inSettings = false } = {}) {
  const perm = state.notifPermission || 'default';
  const soundOn = state.notifPrefs?.soundEnabled !== false;
  const mobileCtx = getMobileNotificationContext();
  const pushReady = perm === 'granted' && Boolean(state.pushSubscribed);
  const isSupabaseMode = state.storageConfig?.mode === 'supabase';

  let permLabel = '미설정 (아래 버튼을 눌러 OS/모바일 앱 알림을 허용하세요)';
  if (perm === 'granted') {
    permLabel = isSupabaseMode
      ? pushReady
        ? '허용됨 · 백그라운드 푸시 연결됨 (앱 종료 상태에서도 수신 가능)'
        : '허용됨 · 백그라운드 푸시 등록 확인 중 (Supabase 푸시 설정 필요)'
      : '허용됨 (PC·모바일 푸시 알림 수신 가능)';
  } else if (perm === 'denied') {
    permLabel = '차단됨 (브라우저 주소창 왼쪽 설정 아이콘 → 권한에서 알림을 허용해 주세요)';
  } else if (perm === 'unsupported') {
    if (mobileCtx.isInAppBrowser) {
      permLabel = '인앱 브라우저(카카오톡·네이버 등)에서는 알림 창이 뜨지 않습니다 — 기본 브라우저(Chrome/Safari)로 열어 주세요';
    } else if (mobileCtx.isIos && !mobileCtx.isStandalone) {
      permLabel = 'iPhone Safari에서는 먼저 [공유(↑) → 홈 화면에 추가]로 앱을 설치한 뒤 실행해야 알림 창이 뜹니다';
    } else {
      permLabel = '이 브라우저는 시스템 푸시 알림을 지원하지 않습니다 (인앱 알림음·배지는 동작)';
    }
  }

  const fallbackGuide =
    state.notifRequestNote ||
    (perm === 'denied'
      ? '브라우저 알림이 차단되어 있어 버튼을 눌러도 팝업이 열리지 않습니다. 주소창 왼쪽 🔒 아이콘 → [권한] → [알림: 허용]으로 바꾼 뒤 [상태 다시 확인]을 눌러 주세요.'
      : perm === 'unsupported'
        ? mobileCtx.isInAppBrowser
          ? '카카오톡·네이버 인앱 브라우저에서는 알림 창이 뜨지 않습니다. 메뉴에서 [Chrome / Safari로 열기]를 이용해 주세요.'
          : mobileCtx.isIos && !mobileCtx.isStandalone
            ? 'iPhone Safari에서는 먼저 하단 [공유(↑) → 홈 화면에 추가]로 앱을 설치한 뒤 홈 화면 아이콘으로 열어야 알림 창이 뜹니다.'
            : '현재 브라우저는 시스템 푸시 알림을 지원하지 않습니다.'
        : '');

  return `
    <section class="settings-card notif-controls-card">
      <div class="section-head-between">
        <h3>실시간 푸시 · 앱 알림 설정</h3>
        <div class="manage-row-actions">
          ${
            inSettings
              ? '<button type="button" class="btn-secondary btn-sm" data-action="open-notifications">앱 알림함 열기</button>'
              : ''
          }
          <button type="button" class="btn-chip" data-action="test-notification">테스트 알림</button>
        </div>
      </div>
      <p class="muted">브라우저 알림 상태: <strong>${escapeHtml(permLabel)}</strong></p>
      <div class="notif-control-row">
        ${
          perm !== 'granted'
            ? `<button type="button" class="btn-primary btn-sm" data-action="request-notif-permission">앱 알림 허용하기</button>
               <button type="button" class="btn-secondary btn-sm" data-action="refresh-notif-status">상태 다시 확인</button>`
            : ''
        }
        <label class="inline-check">
          <input type="checkbox" id="toggle-notif-sound" ${soundOn ? 'checked' : ''} />
          <span>새 업무·결재 알림음 켜기</span>
        </label>
      </div>
      ${
        fallbackGuide && perm !== 'granted'
          ? `<p class="notif-guide-box">${escapeHtml(fallbackGuide)}</p>`
          : ''
      }
      ${
        inSettings || isCapacitorNative()
          ? ''
          : `${renderPwaInstallCard(state)}${renderApkDownloadCard({ compact: false })}`
      }
    </section>
  `;
}

export function renderNotificationsModal(state) {
  if (!state.notificationsOpen) return '';
  const list = state.notifications || [];
  const unconfirmedCount = state.session
    ? getUnconfirmedTasksForActor(state.data?.tasks || [], state.session, state.data).length
    : 0;

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="notif-title">
        <div class="modal-header">
          <h2 id="notif-title">앱 알림함</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="닫기">${icon('close', 'icon-sm')}</button>
        </div>

        <div class="modal-body form-stack">
          ${
            unconfirmedCount > 0
              ? `<div class="unconfirmed-alert-banner">
                  <span>아직 확인하지 않은 문서가 <strong>${unconfirmedCount}건</strong> 있습니다.</span>
                  <button type="button" class="btn-primary btn-sm" data-action="open-unconfirmed-modal">미확인 문서 보기</button>
                </div>`
              : ''
          }
          ${renderNotificationControlsCard(state, { inSettings: false })}

          <section class="settings-card">
            <div class="section-head-between">
              <h3>최근 알림 내역 (${list.length}건)</h3>
              <div class="manage-row-actions">
                ${list.length > 0 ? '<button type="button" class="btn-secondary btn-sm" data-action="mark-all-notifs-read">모두 읽음</button>' : ''}
                ${list.length > 0 ? '<button type="button" class="btn-danger btn-sm" data-action="clear-notifs">비우기</button>' : ''}
              </div>
            </div>

            <div class="notif-list">
              ${
                list.length > 0
                  ? list
                      .map(
                        (n) => `
                    <button
                      type="button"
                      class="notif-item ${n.read ? 'is-read' : 'is-unread'} kind-${escapeHtml(n.kind)}"
                      data-action="open-notif-item"
                      data-notif-id="${escapeHtml(n.id)}"
                      data-task-id="${escapeHtml(n.taskId || '')}"
                    >
                      <div class="notif-item-head">
                        <span class="badge ${n.kind === 'urgent' ? 'badge-urgent' : n.kind === 'approval' ? 'badge-directive' : 'badge-share'}">
                          ${n.kind === 'urgent' ? '긴급' : n.kind === 'approval' ? '결재' : n.kind === 'comment' ? '전달' : '공유'}
                        </span>
                        <strong class="notif-item-title">${escapeHtml(n.title)}</strong>
                        ${!n.read ? '<span class="notif-unread-dot" aria-label="읽지 않음"></span>' : ''}
                      </div>
                      ${n.body ? `<p class="notif-item-body">${escapeHtml(n.body)}</p>` : ''}
                      <span class="muted notif-item-time">${escapeHtml(formatTimestamp(n.createdAt))}</span>
                    </button>
                  `
                      )
                      .join('')
                  : '<div class="empty-state compact"><p>새로운 알림이 없습니다. 다른 기기에서 업무·지시사항·결재가 등록되면 15초 내 자동 알림이 도착합니다.</p></div>'
              }
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}

export function renderUnconfirmedTasksModal(state) {
  if (!state.unconfirmedOpen || !state.session) return '';
  const unconfirmed = getUnconfirmedTasksForActor(
    state.data?.tasks || [],
    state.session,
    state.data
  );
  if (unconfirmed.length === 0) return '';

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-dialog modal-lg" role="dialog" aria-modal="true" aria-labelledby="unconfirmed-title">
        <div class="modal-header">
          <h2 id="unconfirmed-title">미확인 문서 안내 (${unconfirmed.length}건)</h2>
          <button type="button" class="icon-btn" data-action="close-modal" aria-label="닫기">${icon('close', 'icon-sm')}</button>
        </div>

        <div class="modal-body form-stack">
          <p class="muted">본인이 <strong>담당자</strong> 또는 <strong>확인자</strong>로 지정되었으나 아직 확인 체크하지 않은 문서입니다.</p>
          <div class="unconfirmed-list">
            ${unconfirmed
              .map((task) => {
                const { assignee, verifier } = getActorUnconfirmedStatus(task, state.session);
                const authorText = `${task.author?.role || ''} ${task.author?.name || ''}`.trim() || '작성자';
                const deptLabel = normalizeTaskDepartment(task.department);
                return `
                  <div class="unconfirmed-item ${task.priority === '긴급' ? 'is-urgent' : ''}">
                    <div class="unconfirmed-item-badges">
                      <span class="badge">${escapeHtml(task.type || '업무공유')}</span>
                      <span class="badge badge-dept">${escapeHtml(deptLabel)}</span>
                      <span class="badge badge-date">${escapeHtml(formatDateDisplay(task.date))}</span>
                      ${task.priority === '긴급' ? '<span class="badge prio-urgent">긴급</span>' : ''}
                    </div>
                    <strong class="unconfirmed-item-title" data-action="open-detail" data-id="${escapeHtml(task.id)}">${escapeHtml(task.title)}</strong>
                    <div class="unconfirmed-item-meta">
                      <span>작성: ${escapeHtml(authorText)}</span>
                      ${task.location ? `<span>· 장소: ${escapeHtml(task.location)}</span>` : ''}
                    </div>
                    <div class="unconfirmed-item-actions">
                      ${
                        assignee
                          ? `<button
                              type="button"
                              class="btn-secondary btn-sm"
                              data-action="toggle-assignee-confirm"
                              data-id="${escapeHtml(task.id)}"
                              data-role="${escapeHtml(assignee.role)}"
                              data-name="${escapeHtml(assignee.name)}"
                            >담당 확인체크</button>`
                          : ''
                      }
                      ${
                        verifier
                          ? `<button
                              type="button"
                              class="btn-primary btn-sm"
                              data-action="toggle-confirm"
                              data-id="${escapeHtml(task.id)}"
                              data-role="${escapeHtml(verifier.role)}"
                              data-name="${escapeHtml(verifier.name)}"
                            >확인자 확인체크</button>`
                          : ''
                      }
                      <button
                        type="button"
                        class="btn-secondary btn-sm"
                        data-action="open-detail"
                        data-id="${escapeHtml(task.id)}"
                      >문서 보기</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
          <div class="modal-footer">
            <button type="button" class="btn-secondary" data-action="close-modal">나중에 확인</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export const SNIPPETS = {
  supabaseSql: SUPABASE_SQL_SNIPPET,
  appsScript: APPS_SCRIPT_SNIPPET,
};
