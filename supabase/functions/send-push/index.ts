// Supabase Edge Function: send-push
// 앱이 완전히 종료되어 있어도 등록된 모바일·PC 기기로 Web Push 알림을 발송합니다.
// 필수 Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (선택: VAPID_SUBJECT)
// 배포 시 "Verify JWT with legacy secret" (Enforce JWT Verification) 옵션을 꺼 주세요.

import webpush from 'npm:web-push@3.6.7';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface TargetPerson {
  role?: string;
  name?: string;
}

interface PushRequestBody {
  title?: string;
  body?: string;
  taskId?: string;
  tag?: string;
  senderAccountId?: string;
  senderEndpoint?: string;
  targetEndpoint?: string;
  targetPeople?: TargetPerson[];
  broadcastExceptSender?: boolean;
}

interface PushSubRow {
  endpoint: string;
  account_id: string;
  role: string;
  name: string;
  subscription: webpush.PushSubscription;
}

function jsonResponse(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function matchesTargetPeople(row: PushSubRow, people: TargetPerson[]) {
  const rName = String(row.name || '').trim();
  const rRole = String(row.role || '').trim();
  return people.some((p) => {
    const pName = String(p?.name || '').trim();
    const pRole = String(p?.role || '').trim();
    if (pName && rName && pName === rName) {
      return !pRole || !rRole || pRole === rRole;
    }
    if (!pName && pRole && rRole) {
      return pRole === rRole;
    }
    return false;
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'Method not allowed' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') || '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') || '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:helpduck@naver.com';

  if (!supabaseUrl || !serviceKey) {
    return jsonResponse(500, { ok: false, error: 'Missing Supabase environment variables' });
  }
  if (!vapidPublicKey || !vapidPrivateKey) {
    return jsonResponse(500, { ok: false, error: 'Missing VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY secret' });
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  let payload: PushRequestBody;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse(400, { ok: false, error: 'Invalid JSON body' });
  }

  const res = await fetch(
    `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/jinju_push_subscriptions?select=endpoint,account_id,role,name,subscription`,
    {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    }
  );
  if (!res.ok) {
    const text = await res.text();
    return jsonResponse(502, { ok: false, error: `Failed to read subscriptions: ${text}` });
  }

  const allSubs = (await res.json()) as PushSubRow[];
  const targetPeople = Array.isArray(payload.targetPeople) ? payload.targetPeople : [];

  const recipients = allSubs.filter((row) => {
    if (!row?.subscription?.endpoint) return false;
    if (payload.targetEndpoint) {
      return row.endpoint === payload.targetEndpoint;
    }
    if (payload.senderEndpoint && row.endpoint === payload.senderEndpoint) {
      return false;
    }
    if (payload.senderAccountId && row.account_id && row.account_id === payload.senderAccountId) {
      return false;
    }
    if (payload.broadcastExceptSender || targetPeople.length === 0) {
      return true;
    }
    return matchesTargetPeople(row, targetPeople);
  });

  const messageJson = JSON.stringify({
    title: payload.title || '진주장례식장 업무공유',
    body: payload.body || '새 알림이 도착했습니다.',
    taskId: payload.taskId || '',
    tag: payload.tag || `jinju-${Date.now()}`,
  });

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  await Promise.all(
    recipients.map(async (row) => {
      try {
        await webpush.sendNotification(row.subscription, messageJson, { TTL: 86400, urgency: 'high' });
        sent++;
      } catch (err: unknown) {
        failed++;
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredEndpoints.push(row.endpoint);
        }
      }
    })
  );

  // 만료된 구독 자동 정리
  await Promise.all(
    expiredEndpoints.map((ep) =>
      fetch(
        `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/jinju_push_subscriptions?endpoint=eq.${encodeURIComponent(ep)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
        }
      ).catch(() => undefined)
    )
  );

  return jsonResponse(200, {
    ok: true,
    matched: recipients.length,
    sent,
    failed,
    cleaned: expiredEndpoints.length,
  });
});
