// Supabase Edge Function: send-push
// 웹/PWA (Web Push VAPID) 및 안드로이드 APK (Firebase FCM HTTP v1) 모두에 푸시를 발송합니다.
// 필수 Secrets:
//   - 웹 푸시용: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (선택: VAPID_SUBJECT)
//   - 안드로이드 APK용: FIREBASE_SERVICE_ACCOUNT_JSON (Firebase 서비스 계정 JSON 전체 문자열)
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

interface StoredSubscription {
  platform?: string;
  token?: string;
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
}

interface PushSubRow {
  endpoint: string;
  account_id: string;
  role: string;
  name: string;
  subscription: StoredSubscription;
}

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cachedFcmToken = '';
let cachedFcmTokenExp = 0;

function jsonResponse(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFirebaseAccessToken(sa: FirebaseServiceAccount): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedFcmToken && nowSec < cachedFcmTokenExp - 60) {
    return cachedFcmToken;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const unsigned = `${header}.${payload}`;

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(unsigned)
  );
  const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`FCM OAuth error (${tokenRes.status}): ${errText}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
  if (!tokenJson.access_token) {
    throw new Error('FCM OAuth response missing access_token');
  }
  cachedFcmToken = tokenJson.access_token;
  cachedFcmTokenExp = nowSec + Number(tokenJson.expires_in || 3600);
  return cachedFcmToken;
}

async function sendFcmNotification(
  sa: FirebaseServiceAccount,
  accessToken: string,
  deviceToken: string,
  message: { title: string; body: string; taskId: string; tag: string }
): Promise<{ ok: boolean; expired?: boolean }> {
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          notification: {
            title: message.title,
            body: message.body,
          },
          data: {
            taskId: message.taskId,
            tag: message.tag,
          },
          android: {
            priority: 'HIGH',
            ttl: '86400s',
            notification: {
              channel_id: 'jinju_urgent_alerts',
              sound: 'default',
              default_vibrate_timings: true,
              notification_priority: 'PRIORITY_HIGH',
              tag: message.tag,
            },
          },
        },
      }),
    }
  );

  if (res.ok) {
    return { ok: true };
  }
  const errBody = await res.text().catch(() => '');
  const isUnregistered =
    res.status === 404 ||
    errBody.includes('UNREGISTERED') ||
    errBody.includes('REGISTRATION_TOKEN_NOT_REGISTERED');
  return { ok: false, expired: isUnregistered };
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
  const firebaseSaRaw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON') || '';

  if (!supabaseUrl || !serviceKey) {
    return jsonResponse(500, { ok: false, error: 'Missing Supabase environment variables' });
  }

  const webPushReady = Boolean(vapidPublicKey && vapidPrivateKey);
  if (webPushReady) {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  }

  let firebaseSa: FirebaseServiceAccount | null = null;
  if (firebaseSaRaw.trim()) {
    try {
      const parsed = JSON.parse(firebaseSaRaw) as FirebaseServiceAccount;
      if (parsed?.project_id && parsed?.client_email && parsed?.private_key) {
        firebaseSa = parsed;
      }
    } catch {
      return jsonResponse(500, { ok: false, error: 'Invalid FIREBASE_SERVICE_ACCOUNT_JSON secret' });
    }
  }

  if (!webPushReady && !firebaseSa) {
    return jsonResponse(500, {
      ok: false,
      error: 'Neither VAPID keys nor FIREBASE_SERVICE_ACCOUNT_JSON is configured',
    });
  }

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
    const isFcm = row?.subscription?.platform === 'android-fcm' && Boolean(row?.subscription?.token);
    const isWeb = Boolean(row?.subscription?.endpoint);
    if (!isFcm && !isWeb) return false;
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

  const messageObj = {
    title: payload.title || '진주장례식장 업무공유',
    body: payload.body || '새 알림이 도착했습니다.',
    taskId: payload.taskId || '',
    tag: payload.tag || `jinju-${Date.now()}`,
  };
  const messageJson = JSON.stringify(messageObj);

  const hasFcmRecipients = recipients.some(
    (r) => r?.subscription?.platform === 'android-fcm' && r?.subscription?.token
  );
  let fcmAccessToken = '';
  if (hasFcmRecipients && firebaseSa) {
    try {
      fcmAccessToken = await getFirebaseAccessToken(firebaseSa);
    } catch {
      fcmAccessToken = '';
    }
  }

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  await Promise.all(
    recipients.map(async (row) => {
      const sub = row.subscription;
      if (sub?.platform === 'android-fcm' && sub?.token) {
        if (!firebaseSa || !fcmAccessToken) {
          failed++;
          return;
        }
        try {
          const result = await sendFcmNotification(firebaseSa, fcmAccessToken, sub.token, messageObj);
          if (result.ok) {
            sent++;
          } else {
            failed++;
            if (result.expired) expiredEndpoints.push(row.endpoint);
          }
        } catch {
          failed++;
        }
        return;
      }

      if (!webPushReady || !sub?.endpoint) {
        failed++;
        return;
      }
      try {
        await webpush.sendNotification(sub as webpush.PushSubscription, messageJson, {
          TTL: 86400,
          urgency: 'high',
        });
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
