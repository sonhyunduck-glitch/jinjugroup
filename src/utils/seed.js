/**
 * 진주장례식장 초기 데이터 구조 (빈 디폴트 + 기본 관리자 admin 계정)
 */

import { createDefaultAdminAccount } from './auth.js';
import { DEFAULT_DEPARTMENTS, DEFAULT_ROLES, normalizeTaskTypeConfigs } from './taskLogic.js';

export function createInitialData(baseDate = new Date()) {
  const nowIso = baseDate.toISOString();
  return {
    version: 1,
    facilityName: '진주장례식장',
    roles: [...DEFAULT_ROLES],
    departments: [...DEFAULT_DEPARTMENTS],
    taskTypeConfigs: normalizeTaskTypeConfigs({}),
    staffRoster: [],
    accounts: [createDefaultAdminAccount(nowIso)],
    tasks: [],
    updatedAt: nowIso,
  };
}
