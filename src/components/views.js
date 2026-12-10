/**
 * 일간 / 월간 / 연간 / 결재함 뷰 렌더링
 */

import {
  formatDateDisplay,
  formatMonthTitle,
  formatShortDate,
  formatTimestamp,
  getMonthMatrix,
  getYearMonthPrefix,
} from '../utils/date.js';
import { escapeHtml, icon } from '../utils/dom.js';
import { YEDAM_DASHBOARD_URL } from '../utils/funeralStatus.js';
import {
  CATEGORIES,
  COMMON_DEPARTMENT,
  TASK_STATUSES,
  TASK_TYPES,
  buildYearlyBreakdown,
  canActorActOnApprovalStep,
  canActorConfirmVerifier,
  canActorDeleteTask,
  canActorEditTask,
  canActorMatchPerson,
  filterTasks,
  filterTasksForActor,
  getApprovalSummary,
  getAssigneeSummary,
  getTaskTypes,
  getVerificationSummary,
  normalizeDepartments,
  normalizeTaskDepartment,
  sortTasksNewestFirst,
  summarizeTasks,
} from '../utils/taskLogic.js';

function badgeClassForType(type) {
  switch (type) {
    case '지시사항':
      return 'badge-directive';
    case '긴급공지':
      return 'badge-urgent';
    case '인수인계':
      return 'badge-handover';
    default:
      return 'badge-share';
  }
}

function badgeClassForPriority(prio) {
  switch (prio) {
    case '긴급':
      return 'prio-urgent';
    case '높음':
      return 'prio-high';
    default:
      return 'prio-normal';
  }
}

function badgeClassForStatus(status) {
  switch (status) {
    case '완료':
      return 'status-done';
    case '진행중':
      return 'status-progress';
    default:
      return 'status-wait';
  }
}

function formatPerson(person) {
  if (!person) return '미지정';
  const text = `${person.role || ''} ${person.name || ''}`.trim();
  return text || '미지정';
}

export function renderApprovalStepper(task, compact = false) {
  const sum = getApprovalSummary(task);
  if (!sum.enabled) return '';

  const overallBadgeClass =
    sum.overallStatus === '최종승인'
      ? 'app-done'
      : sum.overallStatus === '보류'
        ? 'app-hold'
        : 'app-pending';

  return `
    <div class="approval-box ${compact ? 'compact' : ''}">
      <div class="approval-box-head">
        <span class="approval-title">${task.type === '지시사항' ? '지시사항 결재라인' : `${escapeHtml(task.type)} 결재라인`}</span>
        <span class="badge ${overallBadgeClass}">${escapeHtml(sum.overallStatus)} (${sum.approvedCount}/${sum.totalCount})</span>
      </div>
      <div class="approval-steps">
        ${task.approvalLine
          .map((step, idx) => {
            const isCurrent = sum.currentStepIndex === idx && step.status === '대기' && sum.overallStatus !== '보류';
            const stepCls =
              step.status === '승인'
                ? 'step-approved'
                : step.status === '보류'
                  ? 'step-hold'
                  : isCurrent
                    ? 'step-current'
                    : 'step-wait';
            const who = step.actedByName
              ? `${step.actedByRole} ${step.actedByName}`
              : `${step.role}${step.name ? ' ' + step.name : ''}`;
            return `
              <div class="approval-step ${stepCls}">
                <div class="step-label">${escapeHtml(step.stepLabel)}</div>
                <div class="step-person">${escapeHtml(who)}</div>
                <div class="step-state">${escapeHtml(step.status)}${step.actedAt ? ` · ${escapeHtml(formatTimestamp(step.actedAt))}` : ''}</div>
              </div>
            `;
          })
          .join('<span class="step-arrow" aria-hidden="true">→</span>')}
      </div>
    </div>
  `;
}

export function renderAssigneeStatusChips(task, session = null) {
  const aSum = getAssigneeSummary(task);
  if (aSum.total === 0) {
    return '<span class="person-val">미지정</span>';
  }
  return `
    <div class="assignee-chips-wrap">
      ${aSum.assignees
        .map((a) => {
          const isMe = canActorMatchPerson(a, session);
          const timeTxt = a.confirmed && a.confirmedAt ? ` ${formatTimestamp(a.confirmedAt)}` : '';
          const fullName = `${a.role} ${a.name}`.trim();
          if (isMe) {
            return `
              <button
                type="button"
                class="assignee-status-chip is-me ${a.confirmed ? 'is-confirmed' : 'is-waiting'}"
                data-action="toggle-assignee-confirm"
                data-id="${escapeHtml(task.id)}"
                data-role="${escapeHtml(a.role)}"
                data-name="${escapeHtml(a.name)}"
                title="${a.confirmed ? '클릭하여 확인 취소' : '클릭하여 확인 처리'}"
              >
                <span class="assignee-chip-name">${escapeHtml(fullName)}</span>
                <span class="assignee-chip-state">${a.confirmed ? `확인완료${escapeHtml(timeTxt)}` : '확인체크'}</span>
              </button>
            `;
          }
          return `
            <span
              class="assignee-status-chip ${a.confirmed ? 'is-confirmed' : 'is-waiting'}"
              title="${a.confirmed ? '확인 완료' : `${escapeHtml(fullName)} 본인 로그인 시 확인 가능`}"
            >
              <span class="assignee-chip-name">${escapeHtml(fullName)}</span>
              <span class="assignee-chip-state">${a.confirmed ? `확인${escapeHtml(timeTxt)}` : '미확인'}</span>
            </span>
          `;
        })
        .join('')}
    </div>
  `;
}

export function renderTaskCard(task, { showDate = false, session = null } = {}) {
  const sum = getApprovalSummary(task);
  const aSum = getAssigneeSummary(task);
  const vSum = getVerificationSummary(task);
  const canQuickApprove =
    sum.enabled &&
    (sum.overallStatus === '결재대기' || sum.overallStatus === '결재진행중') &&
    canActorActOnApprovalStep(sum.currentStep, session);
  const canEdit = canActorEditTask(task, session);
  const canDelete = canActorDeleteTask(task, session);
  const commentCount = Array.isArray(task.comments) ? task.comments.length : 0;

  return `
    <article class="task-card ${task.priority === '긴급' && task.status !== '완료' ? 'is-urgent' : ''} ${task.status === '완료' ? 'is-completed' : ''}" data-task-id="${escapeHtml(task.id)}">
      <div class="task-card-top">
        <div class="task-badges">
          <span class="badge ${badgeClassForType(task.type)}">${escapeHtml(task.type)}</span>
          <span class="badge badge-dept">${escapeHtml(normalizeTaskDepartment(task.department))}</span>
          <span class="badge badge-category">${escapeHtml(task.category)}</span>
          <span class="badge ${badgeClassForPriority(task.priority)}">${escapeHtml(task.priority)}</span>
          ${showDate ? `<span class="badge badge-date">${escapeHtml(formatShortDate(task.date))}</span>` : ''}
        </div>
        <button
          type="button"
          class="status-pill ${badgeClassForStatus(task.status)}"
          data-action="cycle-status"
          data-id="${escapeHtml(task.id)}"
          title="클릭하여 진행상태 변경"
        >
          ${escapeHtml(task.status)}
        </button>
      </div>

      <h3 class="task-title" data-action="open-detail" data-id="${escapeHtml(task.id)}">
        ${escapeHtml(task.title)}
      </h3>

      ${
        task.location
          ? `<div class="task-location">${icon('mapPin', 'icon-sm')} <span>${escapeHtml(task.location)}</span></div>`
          : ''
      }

      ${task.content ? `<p class="task-excerpt">${escapeHtml(task.content)}</p>` : ''}

      <div class="task-people-grid">
        <div class="person-chip">
          <span class="person-label">작성</span>
          <span class="person-val">${escapeHtml(formatPerson(task.author))}</span>
        </div>
        <div class="person-chip assignee-chip ${aSum.allConfirmed ? 'is-confirmed' : ''}">
          <div class="verifier-chip-head">
            <span class="person-label">담당</span>
            ${
              aSum.total > 0
                ? `<span class="verifier-count-badge ${aSum.allConfirmed ? 'all-done' : ''}">${aSum.confirmedCount}/${aSum.total} 확인</span>`
                : ''
            }
          </div>
          ${renderAssigneeStatusChips(task, session)}
        </div>
        <div class="person-chip verifier-chip ${vSum.allConfirmed ? 'is-confirmed' : ''}">
          <div class="verifier-chip-head">
            <span class="person-label">확인자</span>
            ${
              vSum.total > 0
                ? `<span class="verifier-count-badge ${vSum.allConfirmed ? 'all-done' : ''}">${vSum.confirmedCount}/${vSum.total} 확인</span>`
                : '<span class="person-val">미지정</span>'
            }
          </div>
          ${
            vSum.total > 0
              ? `<div class="verifier-list-rows">
                  ${vSum.verifiers
                    .map((v) => {
                      const isMe = canActorConfirmVerifier(v, session);
                      const timeTxt = v.confirmed && v.confirmedAt ? ` ${formatTimestamp(v.confirmedAt)}` : '';
                      return `
                        <div class="verifier-row-item ${v.confirmed ? 'is-confirmed' : ''}">
                          <span class="person-val verifier-name-pill ${v.confirmed ? 'is-confirmed' : ''}">${escapeHtml(`${v.role} ${v.name}`.trim())}</span>
                          ${
                            isMe
                              ? `<button
                                  type="button"
                                  class="mini-confirm-btn ${v.confirmed ? 'confirmed' : ''}"
                                  data-action="toggle-confirm"
                                  data-id="${escapeHtml(task.id)}"
                                  data-role="${escapeHtml(v.role)}"
                                  data-name="${escapeHtml(v.name)}"
                                >
                                  ${v.confirmed ? `확인완료${escapeHtml(timeTxt)}` : '확인체크'}
                                </button>`
                              : `<span
                                  class="verifier-state-pill ${v.confirmed ? 'confirmed' : 'waiting'}"
                                  title="${v.confirmed ? '확인완료' : `${escapeHtml(v.role)} ${escapeHtml(v.name)} 본인 로그인 시 확인 가능`}"
                                >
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

      ${renderApprovalStepper(task, true)}

      <div class="task-card-footer">
        <div class="task-meta-left">
          <button type="button" class="ghost-btn" data-action="open-detail" data-id="${escapeHtml(task.id)}">
            ${icon('message', 'icon-sm')}
            <span>상세·댓글 ${commentCount > 0 ? `(${commentCount})` : ''}</span>
          </button>
          <button type="button" class="ghost-btn" data-action="copy-share" data-id="${escapeHtml(task.id)}" title="카톡/문자 공유 텍스트 복사">
            ${icon('copy', 'icon-sm')}
            <span>공유복사</span>
          </button>
        </div>
        <div class="task-meta-right">
          ${
            canQuickApprove
              ? `<button type="button" class="btn-approve-quick" data-action="quick-approve" data-id="${escapeHtml(task.id)}">
                  ${icon('check', 'icon-sm')}
                  <span>${escapeHtml(sum.currentStep?.stepLabel || '결재')} 승인</span>
                </button>`
              : ''
          }
          ${
            canEdit
              ? `<button type="button" class="ghost-btn" data-action="open-edit" data-id="${escapeHtml(task.id)}">
                  ${icon('edit', 'icon-sm')}
                  <span>수정</span>
                </button>`
              : ''
          }
          ${
            canDelete
              ? `<button type="button" class="ghost-btn danger" data-action="delete-task" data-id="${escapeHtml(task.id)}" title="업무 삭제">
                  ${icon('trash', 'icon-sm')}
                  <span>삭제</span>
                </button>`
              : ''
          }
        </div>
      </div>
    </article>
  `;
}

export function renderFilterBar(
  filters,
  taskTypes = TASK_TYPES,
  { departments = [] } = {}
) {
  const deptChoices = [COMMON_DEPARTMENT, ...departments];
  return `
    <div class="filter-bar">
      <div class="search-box">
        ${icon('search', 'icon-sm')}
        <input
          type="search"
          id="filter-search"
          autocomplete="off"
          placeholder="제목, 내용, 빈소, 부서, 직책·이름, 확인자 검색..."
          value="${escapeHtml(filters.search)}"
        />
      </div>
      <div class="filter-selects">
        <select id="filter-department" aria-label="부서 필터">
          <option value="전체" ${filters.department === '전체' ? 'selected' : ''}>전체 부서</option>
          ${deptChoices
            .map(
              (d) =>
                `<option value="${escapeHtml(d)}" ${filters.department === d ? 'selected' : ''}>${escapeHtml(d)}</option>`
            )
            .join('')}
        </select>
        <select id="filter-type" aria-label="유형 필터">
          <option value="전체" ${filters.type === '전체' ? 'selected' : ''}>전체 유형</option>
          ${(taskTypes || TASK_TYPES).map((t) => `<option value="${escapeHtml(t)}" ${filters.type === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
        </select>
        <select id="filter-category" aria-label="분야 필터">
          <option value="전체" ${filters.category === '전체' ? 'selected' : ''}>전체 분야</option>
          ${CATEGORIES.map((c) => `<option value="${c}" ${filters.category === c ? 'selected' : ''}>${c}</option>`).join('')}
        </select>
        <select id="filter-status" aria-label="상태 필터">
          <option value="전체" ${filters.status === '전체' ? 'selected' : ''}>전체 상태</option>
          ${TASK_STATUSES.map((s) => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
      </div>
    </div>
  `;
}

function renderScopedFilterBar(state) {
  return renderFilterBar(state.filters, getTaskTypes(state.data), {
    departments: normalizeDepartments(state.data),
  });
}

function renderKpiStrip(summary, scopeLabel) {
  return `
    <section class="kpi-grid" aria-label="${escapeHtml(scopeLabel)} 요약">
      <div class="kpi-card">
        <span class="kpi-label">${escapeHtml(scopeLabel)} 업무</span>
        <strong class="kpi-value">${summary.total}<small>건</small></strong>
      </div>
      <div class="kpi-card kpi-directive">
        <span class="kpi-label">지시사항</span>
        <strong class="kpi-value">${summary.directiveCount}<small>건</small></strong>
      </div>
      <div class="kpi-card kpi-pending">
        <span class="kpi-label">결재 대기</span>
        <strong class="kpi-value">${summary.pendingApprovalCount}<small>건</small></strong>
      </div>
      <div class="kpi-card kpi-done">
        <span class="kpi-label">완료율</span>
        <strong class="kpi-value">${summary.completionRate}<small>%</small></strong>
      </div>
    </section>
  `;
}

export function renderDailyView(state) {
  const visibleTasks = filterTasksForActor(state.data.tasks, state.session, state.data);
  const dayTasksAll = visibleTasks.filter((t) => t.date === state.selectedDate);
  const summary = summarizeTasks(dayTasksAll);
  const filtered = filterTasks(dayTasksAll, state.filters);

  return `
    <div class="view-section">
      <div class="date-nav-bar">
        <div class="date-nav-controls">
          <button type="button" class="nav-arrow-btn" data-action="prev-day" aria-label="이전 날짜">
            ${icon('chevronLeft', 'icon-sm')}
          </button>
          <div class="date-title-group">
            <h2 class="period-title">${escapeHtml(formatDateDisplay(state.selectedDate))}</h2>
            <input type="date" id="daily-date-picker" class="inline-date-input" value="${escapeHtml(state.selectedDate)}" aria-label="날짜 선택" />
          </div>
          <button type="button" class="nav-arrow-btn" data-action="next-day" aria-label="다음 날짜">
            ${icon('chevronRight', 'icon-sm')}
          </button>
        </div>
        <div class="date-nav-actions">
          <button type="button" class="btn-secondary btn-sm" data-action="go-today">오늘</button>
          <button type="button" class="btn-primary btn-sm" data-action="open-create" data-date="${escapeHtml(state.selectedDate)}">
            ${icon('plus', 'icon-sm')}
            <span>업무·지시 등록</span>
          </button>
        </div>
      </div>

      ${renderKpiStrip(summary, '일간')}
      ${renderScopedFilterBar(state)}

      <div class="task-list">
        ${
          filtered.length > 0
            ? filtered.map((t) => renderTaskCard(t, { session: state.session })).join('')
            : `<div class="empty-state">
                <p>선택한 날짜(${escapeHtml(state.selectedDate)})에 해당하는 업무가 없습니다.</p>
                <button type="button" class="btn-primary" data-action="open-create" data-date="${escapeHtml(state.selectedDate)}">
                  ${icon('plus', 'icon-sm')}
                  <span>이 날짜에 업무 등록하기</span>
                </button>
              </div>`
        }
      </div>
    </div>
  `;
}

function renderMonthlyGroupedList(state, monthFilteredAll, prefix) {
  const grouped = new Map();
  for (const t of monthFilteredAll) {
    if (!t?.date) continue;
    if (!grouped.has(t.date)) grouped.set(t.date, []);
    grouped.get(t.date).push(t);
  }

  // 해당일이 이번 달에 속하면 업무가 0건이어도 포커싱 섹션으로 항상 포함
  if (state.selectedDate && state.selectedDate.startsWith(prefix) && !grouped.has(state.selectedDate)) {
    grouped.set(state.selectedDate, []);
  }

  const dates = Array.from(grouped.keys()).sort((a, b) => b.localeCompare(a));
  if (dates.length === 0) {
    return `<div class="empty-state compact"><p>${state.selectedMonth}월에 등록된 업무가 없습니다.</p></div>`;
  }

  return `
    <div class="month-grouped-list">
      ${dates
        .map((date) => {
          const dayTasks = sortTasksNewestFirst(grouped.get(date) || []);
          const isFocused = date === state.selectedDate;
          const isToday = date === state.todayISO;
          return `
            <section
              id="month-day-${escapeHtml(date)}"
              tabindex="-1"
              class="month-day-group ${isFocused ? 'is-focused' : ''} ${isToday ? 'is-today-group' : ''}"
            >
              <div class="panel-header-row month-day-head">
                <div class="month-day-title-wrap">
                  <h3>${escapeHtml(formatDateDisplay(date))}</h3>
                  <div class="month-day-badges">
                    ${isToday ? '<span class="badge badge-directive">오늘</span>' : ''}
                    ${isFocused ? '<span class="badge badge-handover">선택일</span>' : ''}
                    <span class="badge badge-category">${dayTasks.length}건</span>
                  </div>
                </div>
                <div class="panel-header-actions">
                  <button type="button" class="btn-secondary btn-sm" data-action="jump-daily" data-date="${escapeHtml(date)}">일간 화면</button>
                  <button type="button" class="btn-primary btn-sm" data-action="open-create" data-date="${escapeHtml(date)}">
                    ${icon('plus', 'icon-sm')}
                    <span>등록</span>
                  </button>
                </div>
              </div>
              <div class="task-list">
                ${
                  dayTasks.length > 0
                    ? dayTasks.map((t) => renderTaskCard(t, { session: state.session })).join('')
                    : `<div class="empty-state compact"><p>이 날짜에 등록된 업무가 없습니다.</p></div>`
                }
              </div>
            </section>
          `;
        })
        .join('')}
    </div>
  `;
}

export function renderMonthlyView(state) {
  const year = state.selectedYear;
  const month = state.selectedMonth;
  const prefix = getYearMonthPrefix(year, month);
  const visibleTasks = filterTasksForActor(state.data.tasks, state.session, state.data);
  const monthTasksAll = visibleTasks.filter((t) => (t.date || '').startsWith(prefix));
  const summary = summarizeTasks(monthTasksAll);

  // 날짜별 그룹화
  const byDate = new Map();
  for (const t of monthTasksAll) {
    if (!byDate.has(t.date)) byDate.set(t.date, []);
    byDate.get(t.date).push(t);
  }

  const cells = getMonthMatrix(year, month);
  const monthFilteredAll = filterTasks(monthTasksAll, state.filters);

  return `
    <div class="view-section">
      <div class="date-nav-bar">
        <div class="date-nav-controls">
          <button type="button" class="nav-arrow-btn" data-action="prev-month" aria-label="이전 달">
            ${icon('chevronLeft', 'icon-sm')}
          </button>
          <h2 class="period-title">${escapeHtml(formatMonthTitle(year, month))}</h2>
          <button type="button" class="nav-arrow-btn" data-action="next-month" aria-label="다음 달">
            ${icon('chevronRight', 'icon-sm')}
          </button>
        </div>
        <div class="date-nav-actions">
          <div class="segmented-control">
            <button type="button" class="${state.monthlySubMode === 'calendar' ? 'active' : ''}" data-action="set-monthly-sub" data-mode="calendar">달력형</button>
            <button type="button" class="${state.monthlySubMode === 'list' ? 'active' : ''}" data-action="set-monthly-sub" data-mode="list">목록형</button>
          </div>
          <button type="button" class="btn-secondary btn-sm" data-action="go-today">오늘·이번달</button>
        </div>
      </div>

      ${renderKpiStrip(summary, `${month}월`)}

      ${
        state.monthlySubMode === 'calendar'
          ? `
        <div class="calendar-card">
          <div class="calendar-weekdays">
            <span class="sun">일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="sat">토</span>
          </div>
          <div class="calendar-grid">
            ${cells
              .map((cell) => {
                const list = byDate.get(cell.date) || [];
                const cellSum = summarizeTasks(list);
                const isSelected = cell.date === state.selectedDate;
                const isToday = cell.date === state.todayISO;
                const dayCls = cell.weekday === 0 ? 'sun' : cell.weekday === 6 ? 'sat' : '';
                return `
                  <button
                    type="button"
                    class="cal-cell ${cell.inCurrentMonth ? '' : 'other-month'} ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}"
                    data-action="select-month-date"
                    data-date="${escapeHtml(cell.date)}"
                  >
                    <div class="cal-cell-head">
                      <span class="cal-day-num ${dayCls}">${cell.day}</span>
                      ${isToday ? '<span class="cal-today-tag">오늘</span>' : ''}
                    </div>
                    ${
                      list.length > 0
                        ? `<div class="cal-indicators">
                            <span class="cal-count-pill">${list.length}건</span>
                            ${cellSum.pendingApprovalCount > 0 ? '<span class="cal-dot dot-pending" title="결재대기"></span>' : ''}
                            ${cellSum.urgentCount > 0 ? '<span class="cal-dot dot-urgent" title="긴급"></span>' : ''}
                          </div>`
                        : ''
                    }
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <div class="selected-day-panel">
          <div class="panel-header-row">
            <div>
              <h3>${month}월 일자별 전체 업무 (총 ${monthFilteredAll.length}건)</h3>
            </div>
            <div class="panel-header-actions">
              <button type="button" class="btn-secondary btn-sm" data-action="focus-month-day">선택일 이동</button>
              <button type="button" class="btn-primary btn-sm" data-action="open-create" data-date="${escapeHtml(state.selectedDate)}">
                ${icon('plus', 'icon-sm')}
                <span>선택일 등록</span>
              </button>
            </div>
          </div>
          ${renderScopedFilterBar(state)}
          ${renderMonthlyGroupedList(state, monthFilteredAll, prefix)}
        </div>
      `
          : `
        ${renderScopedFilterBar(state)}
        <div class="selected-day-panel">
          <div class="panel-header-row">
            <h3>${month}월 일자별 전체 업무 (총 ${monthFilteredAll.length}건)</h3>
            <button type="button" class="btn-secondary btn-sm" data-action="focus-month-day">선택일 이동</button>
          </div>
          ${renderMonthlyGroupedList(state, monthFilteredAll, prefix)}
        </div>
      `
      }
    </div>
  `;
}

export function renderYearlyView(state) {
  const year = state.selectedYear;
  const yearPrefix = `${year}-`;
  const visibleTasks = filterTasksForActor(state.data.tasks, state.session, state.data);
  const yearTasks = visibleTasks.filter((t) => (t.date || '').startsWith(yearPrefix));
  const summary = summarizeTasks(yearTasks);
  const months = buildYearlyBreakdown(visibleTasks, year);
  const maxMonthCount = Math.max(1, ...months.map((m) => m.total));

  const recentDirectives = filterTasks(
    yearTasks.filter((t) => t.type === '지시사항' || t.useApprovalLine),
    state.filters
  ).slice(0, 10);

  return `
    <div class="view-section">
      <div class="date-nav-bar">
        <div class="date-nav-controls">
          <button type="button" class="nav-arrow-btn" data-action="prev-year" aria-label="이전 연도">
            ${icon('chevronLeft', 'icon-sm')}
          </button>
          <h2 class="period-title">${year}년 연간 업무 현황</h2>
          <button type="button" class="nav-arrow-btn" data-action="next-year" aria-label="다음 연도">
            ${icon('chevronRight', 'icon-sm')}
          </button>
        </div>
        <div class="date-nav-actions">
          <button type="button" class="btn-secondary btn-sm" data-action="go-today">올해</button>
          <button type="button" class="btn-primary btn-sm" data-action="open-create" data-date="${escapeHtml(state.selectedDate)}">
            ${icon('plus', 'icon-sm')}
            <span>업무 등록</span>
          </button>
        </div>
      </div>

      ${renderKpiStrip(summary, `${year}년`)}

      <section class="year-grid" aria-label="월별 통계">
        ${months
          .map((m) => {
            const barWidth = m.total > 0 ? Math.max(8, Math.round((m.total / maxMonthCount) * 100)) : 0;
            const isCurrent = year === Number(state.todayISO.slice(0, 4)) && m.month === Number(state.todayISO.slice(5, 7));
            return `
              <button
                type="button"
                class="year-month-card ${isCurrent ? 'is-current-month' : ''}"
                data-action="open-month-from-year"
                data-month="${m.month}"
              >
                <div class="ym-head">
                  <strong>${m.month}월</strong>
                  <span class="ym-total">${m.total}건</span>
                </div>
                <div class="ym-bar-track" aria-hidden="true">
                  <div class="ym-bar-fill" style="width:${barWidth}%"></div>
                </div>
                <div class="ym-stats">
                  <span>지시 ${m.directiveCount}</span>
                  <span>완료 ${m.completionRate}%</span>
                </div>
                ${
                  m.pendingApprovalCount > 0
                    ? `<span class="ym-pending-badge">결재대기 ${m.pendingApprovalCount}</span>`
                    : `<span class="ym-ok-badge">${m.total > 0 ? '결재완료' : '기록없음'}</span>`
                }
              </button>
            `;
          })
          .join('')}
      </section>

      <section class="selected-day-panel">
        <div class="panel-header-row">
          <h3>${year}년 주요 지시사항 · 결재 현황 (최신순)</h3>
        </div>
        <div class="task-list">
          ${
            recentDirectives.length > 0
              ? recentDirectives.map((t) => renderTaskCard(t, { showDate: true, session: state.session })).join('')
              : `<div class="empty-state compact"><p>${year}년에 등록된 지시사항이 없습니다.</p></div>`
          }
        </div>
      </section>
    </div>
  `;
}

export function renderApprovalQueueView(state) {
  const visibleTasks = filterTasksForActor(state.data.tasks, state.session, state.data);
  const allApprovalTasks = filterTasks(
    visibleTasks.filter((t) => t.useApprovalLine && Array.isArray(t.approvalLine) && t.approvalLine.length > 0),
    state.filters
  );

  const pendingList = [];
  const holdList = [];
  const doneList = [];

  for (const t of allApprovalTasks) {
    const sum = getApprovalSummary(t);
    if (sum.overallStatus === '보류') holdList.push(t);
    else if (sum.overallStatus === '최종승인') doneList.push(t);
    else pendingList.push(t);
  }

  return `
    <div class="view-section">
      <div class="date-nav-bar">
        <div class="date-nav-controls">
          <h2 class="period-title">지시사항 결재함</h2>
        </div>
        <div class="date-nav-actions">
          <button type="button" class="btn-primary btn-sm" data-action="open-create-directive">
            ${icon('plus', 'icon-sm')}
            <span>지시사항 기안</span>
          </button>
        </div>
      </div>

      <section class="kpi-grid">
        <div class="kpi-card kpi-pending">
          <span class="kpi-label">결재 대기/진행</span>
          <strong class="kpi-value">${pendingList.length}<small>건</small></strong>
        </div>
        <div class="kpi-card kpi-urgent-card">
          <span class="kpi-label">보류 (재상신)</span>
          <strong class="kpi-value">${holdList.length}<small>건</small></strong>
        </div>
        <div class="kpi-card kpi-done">
          <span class="kpi-label">최종 승인</span>
          <strong class="kpi-value">${doneList.length}<small>건</small></strong>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">전체 결재문서</span>
          <strong class="kpi-value">${allApprovalTasks.length}<small>건</small></strong>
        </div>
      </section>

      ${renderScopedFilterBar(state)}

      <div class="approval-group">
        <h3 class="group-heading">결재 대기 · 진행 중 (${pendingList.length}건)</h3>
        <div class="task-list">
          ${
            pendingList.length > 0
              ? pendingList.map((t) => renderTaskCard(t, { showDate: true, session: state.session })).join('')
              : `<div class="empty-state compact"><p>현재 결재 대기 중인 지시사항이 없습니다.</p></div>`
          }
        </div>
      </div>

      ${
        holdList.length > 0
          ? `
        <div class="approval-group">
          <h3 class="group-heading hold">보류됨 · 재상신 필요 (${holdList.length}건)</h3>
          <div class="task-list">
            ${holdList.map((t) => renderTaskCard(t, { showDate: true, session: state.session })).join('')}
          </div>
        </div>
      `
          : ''
      }

      <div class="approval-group">
        <h3 class="group-heading done">최종 승인 완료 (${doneList.length}건)</h3>
        <div class="task-list">
          ${
            doneList.length > 0
              ? doneList.map((t) => renderTaskCard(t, { showDate: true, session: state.session })).join('')
              : `<div class="empty-state compact"><p>승인 완료된 문서가 없습니다.</p></div>`
          }
        </div>
      </div>
    </div>
  `;
}

export function renderFuneralStatusView(state) {
  const fsState = state.funeralStatus || {};
  const rooms = Array.isArray(fsState.rooms) ? fsState.rooms : [];
  const fetchedLabel = fsState.fetchedAt ? formatTimestamp(fsState.fetchedAt) : '조회 전';

  return `
    <div class="view-section">
      <div class="date-nav-bar">
        <div class="date-nav-controls">
          <h2 class="period-title">상가현황 (실시간 빈소)</h2>
          <span class="badge badge-directive">${rooms.length}개 빈소</span>
        </div>
        <div class="date-nav-actions">
          <span class="muted funeral-sync-time">업데이트: ${escapeHtml(fetchedLabel)} (15초 자동갱신)</span>
          <button type="button" class="btn-secondary btn-sm" data-action="refresh-funeral-status" ${fsState.loading ? 'disabled' : ''}>
            ${icon('refresh', 'icon-sm')}
            <span>${fsState.loading ? '조회 중...' : '새로고침'}</span>
          </button>
          <a class="btn-chip funeral-ext-link" href="${escapeHtml(YEDAM_DASHBOARD_URL)}" target="_blank" rel="noopener noreferrer">
            원본 현황판
          </a>
        </div>
      </div>

      ${
        fsState.needsEdgeDeploy
          ? `
        <div class="settings-card funeral-fallback-card">
          <p class="notif-guide-box">
            <strong>모바일 최적화 카드 보기 준비 안내:</strong> Supabase Edge Function(<code>funeral-status</code>)을 배포하시면 모바일 화면에 딱 맞는 카드로 자동 변환됩니다. 배포 전까지는 아래 원본 현황판 또는 [원본 현황판] 버튼으로 바로 확인하실 수 있습니다.
          </p>
          <div class="funeral-iframe-wrap">
            <iframe
              class="funeral-iframe"
              src="${escapeHtml(YEDAM_DASHBOARD_URL)}"
              title="진주장례식장 실시간 빈소 현황"
              loading="lazy"
            ></iframe>
          </div>
        </div>
      `
          : fsState.error && rooms.length === 0
            ? `
        <div class="empty-state">
          <p>${escapeHtml(fsState.error)}</p>
          <div class="manage-row-actions" style="justify-content:center; margin-top:10px;">
            <button type="button" class="btn-primary btn-sm" data-action="refresh-funeral-status">다시 불러오기</button>
            <a class="btn-secondary btn-sm" href="${escapeHtml(YEDAM_DASHBOARD_URL)}" target="_blank" rel="noopener noreferrer">원본 현황판 열기</a>
          </div>
        </div>
      `
            : fsState.loading && rooms.length === 0
              ? `<div class="empty-state"><p>실시간 상가현황을 불러오는 중입니다...</p></div>`
              : rooms.length === 0
                ? `<div class="empty-state"><p>현재 진행 중인 상가/빈소 정보가 없습니다.</p></div>`
                : `
        <div class="funeral-room-grid">
          ${rooms
            .map(
              (r) => `
            <article class="funeral-room-card tone-${escapeHtml(r.stateTone)}">
              <div class="funeral-room-head tone-${escapeHtml(r.stateTone)}">
                <h3>${escapeHtml(r.room)}</h3>
                <span class="funeral-state-pill">${escapeHtml(r.stateLabel)}</span>
              </div>

              <div class="funeral-room-body">
                <div class="funeral-top-split">
                  ${
                    r.photoUrl
                      ? `<img class="funeral-photo" src="${escapeHtml(r.photoUrl)}" alt="${escapeHtml(r.deceased || r.room)} 영정사진" loading="lazy" />`
                      : ''
                  }
                  <dl class="funeral-info-list">
                    ${
                      r.deceased
                        ? `<div class="funeral-info-row is-deceased"><dt>고인</dt><dd>${escapeHtml(r.deceased)}</dd></div>`
                        : ''
                    }
                    ${
                      r.casketTime
                        ? `<div class="funeral-info-row"><dt>입관</dt><dd>${escapeHtml(r.casketTime)}</dd></div>`
                        : ''
                    }
                    ${
                      r.burialTime
                        ? `<div class="funeral-info-row"><dt>발인</dt><dd>${escapeHtml(r.burialTime)}</dd></div>`
                        : ''
                    }
                    ${
                      r.burialPlace
                        ? `<div class="funeral-info-row"><dt>장지</dt><dd>${escapeHtml(r.burialPlace)}</dd></div>`
                        : ''
                    }
                    ${(r.extraFields || [])
                      .map(
                        (f) => `<div class="funeral-info-row"><dt>${escapeHtml(f.label)}</dt><dd>${escapeHtml(f.value)}</dd></div>`
                      )
                      .join('')}
                  </dl>
                </div>

                ${
                  (r.mourners || []).length > 0
                    ? `
                  <div class="funeral-mourner-box">
                    ${r.mourners
                      .map(
                        (m) => `
                      <div class="funeral-mourner-row">
                        <span class="funeral-rel">${escapeHtml(m.relation || '상주')}</span>
                        <span class="funeral-names">${(m.names || []).map((n) => `<span class="funeral-name-chip">${escapeHtml(n)}</span>`).join('')}</span>
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                `
                    : ''
                }
              </div>

              <div class="funeral-room-foot">
                <button
                  type="button"
                  class="btn-secondary btn-sm"
                  data-action="create-task-for-room"
                  data-room="${escapeHtml(r.room)}"
                  data-deceased="${escapeHtml(r.deceased || '')}"
                >
                  ${icon('plus', 'icon-sm')}
                  <span>이 빈소 업무 등록</span>
                </button>
              </div>
            </article>
          `
            )
            .join('')}
        </div>
      `
      }
    </div>
  `;
}
