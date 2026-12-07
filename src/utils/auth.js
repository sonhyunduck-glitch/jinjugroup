/**
 * 계정 인증 및 비밀번호 해시 유틸리티
 * (모바일 Wi-Fi HTTP 접속에서도 동작하도록 순수 JS SHA-256 사용)
 */

import { createId, normalizeRoles } from './taskLogic.js';

// Standard SHA-256 (UTF-8 safe, zero dependency, works over HTTP LAN & HTTPS)
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str));
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function generateSalt() {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const arr = new Uint8Array(8);
    globalThis.crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return Math.random().toString(36).slice(2, 14);
}

export function hashPassword(password, salt = generateSalt()) {
  let digest = sha256Hex(`${salt}:${password}`);
  for (let i = 0; i < 200; i++) {
    digest = sha256Hex(`${salt}:${digest}`);
  }
  return `${salt}$${digest}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes('$')) {
    return false;
  }
  const [salt] = storedHash.split('$');
  return hashPassword(password, salt) === storedHash;
}

export function createDefaultAdminAccount(nowIso = new Date().toISOString()) {
  return {
    id: 'acc_admin',
    username: 'admin',
    passwordHash: hashPassword('admin1234'),
    role: '관리자',
    name: '관리자',
    isAdmin: true,
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * 데이터에 accounts 배열 및 기본 관리자(admin) 계정이 있는지 보장
 */
export function ensureDefaultAccounts(data) {
  const accounts = Array.isArray(data?.accounts) ? [...data.accounts] : [];
  const hasActiveAdmin = accounts.some((a) => a.isAdmin && a.active !== false);
  if (accounts.length === 0 || !hasActiveAdmin) {
    const existingAdmin = accounts.find((a) => a.username === 'admin');
    if (!existingAdmin) {
      accounts.unshift(createDefaultAdminAccount());
    } else {
      existingAdmin.isAdmin = true;
      existingAdmin.active = true;
    }
  }
  return {
    ...data,
    accounts,
  };
}

export function authenticateAccount(data, username, password) {
  const cleanId = String(username || '').trim();
  const cleanPw = String(password || '');
  if (!cleanId || !cleanPw) {
    throw new Error('계정 ID와 비밀번호를 모두 입력해 주세요.');
  }
  const normalized = ensureDefaultAccounts(data);
  const account = normalized.accounts.find((a) => a.username === cleanId);
  if (!account) {
    throw new Error('존재하지 않는 계정 ID입니다.');
  }
  if (account.active === false) {
    throw new Error('사용 중지된 계정입니다. 관리자에게 문의하세요.');
  }
  if (!verifyPassword(cleanPw, account.passwordHash)) {
    throw new Error('비밀번호가 올바르지 않습니다.');
  }
  return account;
}

export function createAccount(
  data,
  { username, password, role, name, department = '', isAdmin = false, syncToRoster = true }
) {
  const cleanId = String(username || '').trim();
  const cleanPw = String(password || '');
  const cleanRole = String(role || '').trim();
  const cleanName = String(name || '').trim();
  const cleanDept = String(department || '').trim();

  if (!cleanId || /\s/.test(cleanId)) {
    throw new Error('계정 ID는 공백 없이 입력해 주세요.');
  }
  if (cleanPw.length < 4) {
    throw new Error('비밀번호는 4자 이상 입력해 주세요.');
  }
  if (!cleanRole || !cleanName) {
    throw new Error('직책과 이름을 모두 입력해 주세요.');
  }

  const base = ensureDefaultAccounts(data);
  if (base.accounts.some((a) => a.username.toLowerCase() === cleanId.toLowerCase())) {
    throw new Error('이미 사용 중인 계정 ID입니다.');
  }

  const nowIso = new Date().toISOString();
  const newAcc = {
    id: createId('acc'),
    username: cleanId,
    passwordHash: hashPassword(cleanPw),
    role: cleanRole,
    name: cleanName,
    department: cleanDept,
    isAdmin: Boolean(isAdmin),
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const roles = normalizeRoles(base);
  const nextRoles = roles.includes(cleanRole) ? roles : [...roles, cleanRole];

  let nextRoster = [...(base.staffRoster || [])];
  if (syncToRoster) {
    const existingIdx = nextRoster.findIndex((s) => s.role === cleanRole && s.name === cleanName);
    if (existingIdx === -1) {
      nextRoster.push({ id: createId('st'), role: cleanRole, name: cleanName, department: cleanDept });
    } else if (cleanDept) {
      nextRoster[existingIdx] = { ...nextRoster[existingIdx], department: cleanDept };
    }
  }

  return {
    ...base,
    roles: nextRoles,
    staffRoster: nextRoster,
    accounts: [...base.accounts, newAcc],
  };
}

export function updateAccount(data, accountId, { username, password, role, name, department, isAdmin, active }) {
  const base = ensureDefaultAccounts(data);
  const target = base.accounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error('수정할 계정을 찾을 수 없습니다.');
  }

  const cleanId = String(username ?? target.username).trim();
  const cleanRole = String(role ?? target.role).trim();
  const cleanName = String(name ?? target.name).trim();
  const cleanDept =
    department !== undefined ? String(department || '').trim() : String(target.department || '').trim();

  if (!cleanId || /\s/.test(cleanId)) {
    throw new Error('계정 ID는 공백 없이 입력해 주세요.');
  }
  if (!cleanRole || !cleanName) {
    throw new Error('직책과 이름을 모두 입력해 주세요.');
  }
  if (
    base.accounts.some(
      (a) => a.id !== accountId && a.username.toLowerCase() === cleanId.toLowerCase()
    )
  ) {
    throw new Error('이미 다른 사용자가 사용 중인 계정 ID입니다.');
  }

  const nextIsAdmin = isAdmin !== undefined ? Boolean(isAdmin) : target.isAdmin;
  const nextActive = active !== undefined ? Boolean(active) : target.active !== false;

  // 최소 1명의 활성 관리자 유지
  const remainingAdmins = base.accounts.filter(
    (a) => a.id !== accountId && a.isAdmin && a.active !== false
  );
  if (remainingAdmins.length === 0 && (!nextIsAdmin || !nextActive)) {
    throw new Error('최소 1개 이상의 활성 관리자 계정이 필요합니다.');
  }

  let nextPasswordHash = target.passwordHash;
  if (password !== undefined && String(password).length > 0) {
    if (String(password).length < 4) {
      throw new Error('새 비밀번호는 4자 이상이어야 합니다.');
    }
    nextPasswordHash = hashPassword(String(password));
  }

  const roles = normalizeRoles(base);
  const nextRoles = roles.includes(cleanRole) ? roles : [...roles, cleanRole];

  const nextAccounts = base.accounts.map((a) =>
    a.id === accountId
      ? {
          ...a,
          username: cleanId,
          passwordHash: nextPasswordHash,
          role: cleanRole,
          name: cleanName,
          department: cleanDept,
          isAdmin: nextIsAdmin,
          active: nextActive,
          updatedAt: new Date().toISOString(),
        }
      : a
  );

  const nextRoster = (base.staffRoster || []).map((s) =>
    s.role === target.role && s.name === target.name
      ? { ...s, role: cleanRole, name: cleanName, department: cleanDept }
      : s
  );

  return {
    ...base,
    roles: nextRoles,
    staffRoster: nextRoster,
    accounts: nextAccounts,
  };
}

export function deleteAccount(data, accountId) {
  const base = ensureDefaultAccounts(data);
  const target = base.accounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error('삭제할 계정을 찾을 수 없습니다.');
  }
  const remainingAdmins = base.accounts.filter(
    (a) => a.id !== accountId && a.isAdmin && a.active !== false
  );
  if (remainingAdmins.length === 0) {
    throw new Error('마지막 관리자 계정은 삭제할 수 없습니다.');
  }
  return {
    ...base,
    accounts: base.accounts.filter((a) => a.id !== accountId),
  };
}

export function changeOwnPassword(data, accountId, currentPassword, newPassword) {
  const base = ensureDefaultAccounts(data);
  const target = base.accounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error('계정을 찾을 수 없습니다.');
  }
  if (!verifyPassword(currentPassword, target.passwordHash)) {
    throw new Error('현재 비밀번호가 일치하지 않습니다.');
  }
  if (!newPassword || String(newPassword).length < 4) {
    throw new Error('새 비밀번호는 4자 이상 입력해 주세요.');
  }
  return {
    ...base,
    accounts: base.accounts.map((a) =>
      a.id === accountId
        ? {
            ...a,
            passwordHash: hashPassword(String(newPassword)),
            updatedAt: new Date().toISOString(),
          }
        : a
    ),
  };
}
