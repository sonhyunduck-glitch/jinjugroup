// Supabase Edge Function: funeral-status
// 진주장례식장 빈소 현황판(yedam15444858.com) 데이터를 실시간으로 읽어 JSON으로 반환합니다.
// 배포 시 "Verify JWT with legacy secret" 옵션을 꺼 주세요.

const YEDAM_ORIGIN = 'https://yedam15444858.com';
const YEDAM_DASHBOARD_URL = `${YEDAM_ORIGIN}/monitor/mdashboard.php?mid=jinju4141`;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
};

function jsonResponse(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function decodeHtmlEntities(str: string): string {
  if (!str) return '';
  return str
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

function stripTags(html: string): string {
  return decodeHtmlEntities((html || '').replace(/<[^>]*>/g, ' '));
}

function getAttr(tagText: string, attrName: string): string {
  const re = new RegExp(`${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = (tagText || '').match(re);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? '') : '';
}

function resolveYedamAssetUrl(src: string): string {
  const clean = (src || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('//')) return `https:${clean}`;
  return `${YEDAM_ORIGIN}${clean.startsWith('/') ? clean : `/${clean}`}`;
}

function getFuneralStateMeta(rawState: string) {
  const s = (rawState || '').trim().toLowerCase();
  if (s === 'onair') return { code: 'onair', label: '빈소 운영중', tone: 'onair' };
  if (s === 'standby') return { code: 'standby', label: '대기중', tone: 'standby' };
  if (s === 'reserve') return { code: 'reserve', label: '예약', tone: 'reserve' };
  return { code: s || 'unknown', label: s || '안내', tone: 'standby' };
}

function parseYedamDashboardHtml(html: string) {
  const parts = (html || '').split(/<div\b[^>]*class=["'][^"']*\bitem-wrap\b[^"']*["']/i);
  if (parts.length <= 1) return [];

  const rooms = [];
  for (let i = 1; i < parts.length; i += 1) {
    const chunk = parts[i];
    const openEnd = chunk.indexOf('>');
    if (openEnd === -1) continue;

    const openAttrs = chunk.slice(0, openEnd);
    const id = getAttr(openAttrs, 'data-id');
    const room = getAttr(openAttrs, 'data-room');
    const stateMeta = getFuneralStateMeta(getAttr(openAttrs, 'data-state'));

    const zoneTitleMatch = chunk.match(/<div[^>]*class=["'][^"']*zone-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    const roomTitle = room || stripTags(zoneTitleMatch?.[1] || '') || '빈소';

    let photoUrl = '';
    const imgMatch =
      chunk.match(/<img\b[^>]*class=["'][^"']*photo[^"']*["'][^>]*>/i) ||
      chunk.match(/<div[^>]*class=["'][^"']*zone-photo[^"']*["'][^>]*>[\s\S]*?(<img\b[^>]*>)/i);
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
    const extraFields: Array<{ label: string; value: string }> = [];

    const infoRe =
      /<span[^>]*class=["'][^"']*info-title[^"']*["'][^>]*>([\s\S]*?)<\/span>\s*<span[^>]*class=["'][^"']*info-content[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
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

    const mourners: Array<{ relation: string; names: string[] }> = [];
    const sangjuMatch = chunk.match(
      /<div[^>]*class=["'][^"']*section-sangju[^"']*["'][^>]*>([\s\S]*?)<\/table>/i
    );
    if (sangjuMatch) {
      const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      let trMatch;
      while ((trMatch = trRe.exec(sangjuMatch[1])) !== null) {
        const tdMatches = [...trMatch[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
        if (tdMatches.length < 2) continue;
        const relation = stripTags(tdMatches[0][1]);
        const nameHtml = tdMatches[1][1];
        const spanNames = [
          ...nameHtml.matchAll(
            /<span[^>]*class=["'][^"']*sangju-name-division[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi
          ),
        ]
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'Method not allowed' });
  }

  try {
    const res = await fetch(YEDAM_DASHBOARD_URL, {
      headers: {
        'Cache-Control': 'no-cache',
        'User-Agent': 'Mozilla/5.0 JinjuFuneralWorkshare/1.0',
      },
    });
    if (!res.ok) {
      return jsonResponse(502, {
        ok: false,
        error: `현황판 서버 응답 오류 (HTTP ${res.status})`,
      });
    }
    const html = await res.text();
    const rooms = parseYedamDashboardHtml(html);
    return jsonResponse(200, {
      ok: true,
      fetchedAt: new Date().toISOString(),
      count: rooms.length,
      rooms,
    });
  } catch (err) {
    return jsonResponse(502, {
      ok: false,
      error: err instanceof Error ? err.message : '현황판 조회 실패',
    });
  }
});
