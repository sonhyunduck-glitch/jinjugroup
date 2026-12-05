/**
 * 날짜/시간 유틸리티 (로컬 타임존 기준 YYYY-MM-DD 처리)
 */

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatDateISO(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `${y}-${m}-${d}`;
}

export function parseDateISO(iso) {
  if (!iso || typeof iso !== 'string') return new Date();
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDaysISO(iso, deltaDays) {
  const dt = parseDateISO(iso);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDateISO(dt);
}

export function formatDateDisplay(iso) {
  const dt = parseDateISO(iso);
  const y = dt.getFullYear();
  const m = dt.getMonth() + 1;
  const d = dt.getDate();
  const w = WEEKDAYS_KO[dt.getDay()];
  return `${y}년 ${m}월 ${d}일 (${w})`;
}

export function formatShortDate(iso) {
  const dt = parseDateISO(iso);
  return `${dt.getMonth() + 1}/${dt.getDate()}(${WEEKDAYS_KO[dt.getDay()]})`;
}

export function formatMonthTitle(year, month1to12) {
  return `${year}년 ${month1to12}월`;
}

export function formatTimestamp(ts) {
  if (!ts) return '';
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return String(ts);
  const m = pad2(dt.getMonth() + 1);
  const d = pad2(dt.getDate());
  const hh = pad2(dt.getHours());
  const mm = pad2(dt.getMinutes());
  return `${m}/${d} ${hh}:${mm}`;
}

export function getMonthMatrix(year, month1to12) {
  const firstDay = new Date(year, month1to12 - 1, 1);
  const startWeekday = firstDay.getDay(); // 0=Sun
  const daysInMonth = new Date(year, month1to12, 0).getDate();
  const prevMonthDays = new Date(year, month1to12 - 1, 0).getDate();

  const cells = [];

  for (let i = startWeekday - 1; i >= 0; i--) {
    const day = prevMonthDays - i;
    const prevDate = new Date(year, month1to12 - 2, day);
    cells.push({
      date: formatDateISO(prevDate),
      day,
      inCurrentMonth: false,
      weekday: prevDate.getDay(),
    });
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const curDate = new Date(year, month1to12 - 1, day);
    cells.push({
      date: formatDateISO(curDate),
      day,
      inCurrentMonth: true,
      weekday: curDate.getDay(),
    });
  }

  const remainder = cells.length % 7;
  if (remainder !== 0) {
    const needed = 7 - remainder;
    for (let day = 1; day <= needed; day++) {
      const nextDate = new Date(year, month1to12, day);
      cells.push({
        date: formatDateISO(nextDate),
        day,
        inCurrentMonth: false,
        weekday: nextDate.getDay(),
      });
    }
  }

  return cells;
}

export function getYearMonthPrefix(year, month1to12) {
  return `${year}-${pad2(month1to12)}`;
}
