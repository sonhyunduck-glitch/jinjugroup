import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { ensureDefaultAccounts } from './src/utils/auth.js';
import { YEDAM_DASHBOARD_URL, parseYedamDashboardHtml } from './src/utils/funeralStatus.js';
import { createInitialData } from './src/utils/seed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.sql': 'text/plain; charset=utf-8',
};

let writeQueue = Promise.resolve();

async function ensureDbFile(dbPath = DB_FILE) {
  await fs.mkdir(path.dirname(dbPath), { recursive: true });
  try {
    const raw = await fs.readFile(dbPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tasks)) {
      throw new Error('Invalid DB structure');
    }
    const normalized = ensureDefaultAccounts(parsed);
    if (!Array.isArray(parsed.accounts) || parsed.accounts.length === 0) {
      await fs.writeFile(dbPath, JSON.stringify(normalized, null, 2), 'utf-8');
    }
    return normalized;
  } catch {
    const seed = createInitialData();
    await fs.writeFile(dbPath, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
}

function saveDbAtomic(dbPath, payload) {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(path.dirname(dbPath), { recursive: true });
    const tmpPath = `${dbPath}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
    await fs.rename(tmpPath, dbPath);
  });
  return writeQueue;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) {
        reject(new Error('요청 크기가 너무 큽니다 (최대 5MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

export function createAppServer({ dbPath = DB_FILE, rootDir = __dirname } = {}) {
  const assetVersion = `v${Date.now()}`;
  const serveIndexHtml = async (res) => {
    let html = await fs.readFile(path.join(rootDir, 'index.html'), 'utf-8');
    html = html.replace(/\.\/src\//g, `/${assetVersion}/src/`);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    res.end(html);
  };

  return http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(reqUrl.pathname);

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, service: 'jinju-funeral-workshare' });
      }

      if (pathname === '/api/funeral-status' && req.method === 'GET') {
        try {
          const upstream = await fetch(YEDAM_DASHBOARD_URL, {
            headers: { 'Cache-Control': 'no-cache' },
          });
          if (!upstream.ok) {
            return sendJson(res, 502, {
              ok: false,
              error: `현황판 서버 응답 오류 (HTTP ${upstream.status})`,
            });
          }
          const html = await upstream.text();
          const rooms = parseYedamDashboardHtml(html);
          return sendJson(res, 200, {
            ok: true,
            fetchedAt: new Date().toISOString(),
            count: rooms.length,
            rooms,
          });
        } catch (err) {
          return sendJson(res, 502, {
            ok: false,
            error: err?.message || '현황판 조회 실패',
          });
        }
      }

      if (pathname === '/api/db' && req.method === 'GET') {
        const db = await ensureDbFile(dbPath);
        return sendJson(res, 200, db);
      }

      if (pathname === '/api/db' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (!body || !Array.isArray(body.tasks)) {
          return sendJson(res, 400, { ok: false, error: 'tasks 배열이 필요합니다.' });
        }
        const nextDb = ensureDefaultAccounts({
          version: body.version || 1,
          facilityName: body.facilityName || '진주장례식장',
          roles: Array.isArray(body.roles) ? body.roles : undefined,
          taskTypeConfigs: Array.isArray(body.taskTypeConfigs) ? body.taskTypeConfigs : undefined,
          staffRoster: Array.isArray(body.staffRoster) ? body.staffRoster : [],
          accounts: Array.isArray(body.accounts) ? body.accounts : [],
          tasks: body.tasks,
          updatedAt: new Date().toISOString(),
        });
        await saveDbAtomic(dbPath, nextDb);
        return sendJson(res, 200, { ok: true, updatedAt: nextDb.updatedAt });
      }

      // Static file serving (strip optional /v<digits>/ cache-buster prefix)
      const unversionedPath = pathname.replace(/^\/v\d+\//, '/');
      if (unversionedPath === '/' || unversionedPath === '/index.html') {
        await serveIndexHtml(res);
        return;
      }

      const safeRelPath = unversionedPath.replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, safeRelPath);
      if (!fullPath.startsWith(path.resolve(rootDir))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      try {
        const stat = await fs.stat(fullPath);
        if (stat.isFile()) {
          const ext = path.extname(fullPath).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';
          const content = await fs.readFile(fullPath);
          res.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            Pragma: 'no-cache',
            Expires: '0',
          });
          res.end(content);
          return;
        }
      } catch {
        // Fallback to index.html for SPA routes
      }

      await serveIndexHtml(res);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
  });
}

function getLanAddresses() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`\n[진주장례식장 업무공유 시스템] 서버가 실행되었습니다.`);
    console.log(`- PC 접속: http://localhost:${port}`);
    for (const ip of getLanAddresses()) {
      console.log(`- 모바일/동일 Wi-Fi 접속: http://${ip}:${port}`);
    }
    console.log(`- 데이터 저장 경로: ${DB_FILE}\n`);
  });
}
