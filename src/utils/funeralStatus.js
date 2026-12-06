/**
 * 진주장례식장 빈소/상가현황 (yedam15444858.com) 파싱 및 조회 유틸리티
 */

export const YEDAM_ORIGIN = 'https://yedam15444858.com';
export const YEDAM_DASHBOARD_URL = `${YEDAM_ORIGIN}/monitor/mdashboard.php?mid=jinju4141`;

export function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&gt;/gi, '>')
    .replace(/&lt;/gi, '<')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html) {
  return decodeHtmlEntities(String(html || '').replace(/<[^>]*>/g, ' '));
}

function getAttr(tagText, attrName) {
  const re = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = String(tagText || '').match(re);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? '') : '';
}

export function resolveYedamAssetUrl(src) {
  const clean = String(src || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('//')) return `https:${clean}`;
  return `${YEDAM_ORIGIN}${clean.startsWith('/') ? clean : `/${clean}`}`;
}

export function getFuneralStateMeta(rawState) {
  const s = String(rawState || '').trim().toLowerCase();
  if (s === 'onair') return { code: 'onair', label: '빈소 운영중', tone: 'onair' };
  if (s === 'standby') return { code: 'standby', label: '대기중', tone: 'standby' };
  if (s === 'reserve') return { code: 'reserve', label: '예약', tone: 'reserve' };
  return { code: s || 'unknown', label: s || '안내', tone: 'standby' };
}

export function parseYedamDashboardHtml(html) {
  const raw = String(html || '');
  const parts = raw.split(/<div\b[^>]*class=["'][^"']*\bitem-wrap\b[^"']*["']/i);
  if (parts.length <= 1) return [];

  const rooms = [];
  for (let i = 1; i < parts.length; i += 1) {
    const chunk = parts[i];
    const openEnd = chunk.indexOf('>');
    if (openEnd === -1) continue;

    const openAttrs = chunk.slice(0, openEnd);
    const id = getAttr(openAttrs, 'data-id');
    const room = getAttr(openAttrs, 'data-room');
    const rawState = getAttr(openAttrs, 'data-state');
    const stateMeta = getFuneralStateMeta(rawState);

    // Next .item-wrap boundary already split, inspect card inner HTML
    const zoneTitleMatch = chunk.match(/<div[^>]*class=["'][^"']*zone-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const roomTitle = room || stripTags(zoneTitleMatch?.[1] || '') || '빈소';

    let photoUrl = '';
    const imgMatch = chunk.match(/<img\b[^>]*class=["'][^"']*photo[^"']*["'][^>]*>/i)
      || chunk.match(/<div[^>]*class=["'][^"']*zone-photo[^"']*["'][^>]*>[\s\S]*?(<img\b[^>]*>)/i);
    if (imgMatch) {
      const imgTag = imgMatch[1] || imgMatch[0];
      const src = getAttr(imgTag, 'src');
      if (src && !/no[_-]?img|blank/i.test(src)) {
        photoUrl = resolveYedamAssetUrl(src);
      }
    }

    let deceased = '';
    let casketTime = '';
    let burialTime = '';
    let burialPlace = '';
    const extraFields = [];

    const infoRe = /<span[^>]*class=["'][^"']*info-title[^"']*["'][^>]*>([\s\S]*?)<\/span>\s*<span[^>]*class=["'][^"']*info-content[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
    let infoMatch;
    while ((infoMatch = infoRe.exec(chunk)) !== null) {
      const label = stripTags(infoMatch[1]).replace(/\s*:\s*$/, '').trim();
      const value = stripTags(infoMatch[2]).trim();
      if (!label && !value) continue;
      if (label.includes('고인')) deceased = value;
      else if (label.includes('입관')) casketTime = value;
      else if (label.includes('발인')) burialTime = value;
      else if (label.includes('장지')) burialPlace = value;
      else extraFields.push({ label, value });
    }

    const mourners = [];
    const sangjuMatch = chunk.match(/<div[^>]*class=["'][^"']*section-sangju[^"']*["'][^>]*>([\s\S]*?)<\/table>/i);
    if (sangjuMatch) {
      const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      let trMatch;
      while ((trMatch = trRe.exec(sangjuMatch[1])) !== null) {
        const tdMatches = [...trMatch[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
        if (tdMatches.length < 2) continue;
        const relation = stripTags(tdMatches[0][1]);
        const nameHtml = tdMatches[1][1];
        const spanNames = [...nameHtml.matchAll(/<span[^>]*class=["'][^"']*sangju-name-division[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)]
          .map((m) => stripTags(m[1]))
          .filter(Boolean);
        const names =
          spanNames.length > 0
            ? spanNames
            : stripTags(nameHtml)
                .split(/[\s,]+/)
                .map((n) => n.trim())
                .filter(Boolean);
        if (relation || names.length > 0) {
          mourners.push({ relation, names });
        }
      }
    }

    if (!deceased && !roomTitle) continue;
    rooms.push({
      id: id || `${roomTitle}-${i}`,
      room: roomTitle,
      state: stateMeta.code,
      stateLabel: stateMeta.label,
      stateTone: stateMeta.tone,
      photoUrl,
      deceased,
      casketTime,
      burialTime,
      burialPlace,
      extraFields,
      mourners,
    });
  }

  return rooms;
}

export function buildFuneralSnapshotSignature(rooms) {
  if (!Array.isArray(rooms)) return '';
  return rooms
    .map((r) => {
      const mournersStr = (r.mourners || [])
        .map((m) => `${m.relation}:${(m.names || []).join(',')}`)
        .join(';');
      return [
        r.id,
        r.room,
        r.state,
        r.deceased,
        r.casketTime,
        r.burialTime,
        r.burialPlace,
        mournersStr,
      ].join('|');
    })
    .join('||');
}

function buildHeaders(storageConfig) {
  const cleanKey = String(storageConfig?.supabaseAnonKey || '').trim();
  const headers = { apikey: cleanKey };
  if (cleanKey && cleanKey.split('.').length === 3) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }
  return headers;
}

export async function fetchFuneralStatus(storageConfig) {
  const canSupabase = Boolean(
    storageConfig?.mode === 'supabase' &&
      String(storageConfig?.supabaseUrl || '').trim() &&
      String(storageConfig?.supabaseAnonKey || '').trim()
  );

  if (canSupabase) {
    const baseUrl = String(storageConfig.supabaseUrl).replace(/\/+$/, '');
    try {
      const res = await fetch(`${baseUrl}/functions/v1/funeral-status`, {
        method: 'GET',
        headers: buildHeaders(storageConfig),
        cache: 'no-store',
      });
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          needsEdgeDeploy: res.status === 404,
          error: `상가현황 서버 응답 오류 (HTTP ${res.status})`,
        };
      }
      const data = await res.json();
      if (!data?.ok) {
        return {
          ok: false,
          status: 502,
          needsEdgeDeploy: false,
          error: data?.error || '상가현황 데이터를 불러오지 못했습니다.',
        };
      }
      return {
        ok: true,
        rooms: Array.isArray(data.rooms) ? data.rooms : [],
        fetchedAt: data.fetchedAt || new Date().toISOString(),
        source: 'supabase',
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        needsEdgeDeploy: false,
        error: err?.message || '상가현황 조회 중 네트워크 오류가 발생했습니다.',
      };
    }
  }

  // Local server fallback (/api/funeral-status)
  try {
    const res = await fetch('/api/funeral-status', { cache: 'no-store' });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        needsEdgeDeploy: false,
        error: `로컬 상가현황 조회 오류 (HTTP ${res.status})`,
      };
    }
    const data = await res.json();
    return {
      ok: Boolean(data?.ok),
      rooms: Array.isArray(data?.rooms) ? data.rooms : [],
      fetchedAt: data?.fetchedAt || new Date().toISOString(),
      source: 'local',
      error: data?.error || '',
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      needsEdgeDeploy: false,
      error: err?.message || '상가현황 조회 실패',
    };
  }
}
