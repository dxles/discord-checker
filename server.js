import express from 'express';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let proxyIdx = 0;
const cooldowns = new Map();

function ensureFile(file, fallback = '') {
  const full = path.join(__dirname, file);
  if (!fs.existsSync(full)) fs.writeFileSync(full, fallback, 'utf8');
  return full;
}

function getProxies() {
  const full = ensureFile('proxies.txt');
  return fs.readFileSync(full, 'utf8')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
}

function getKeys() {
  const full = ensureFile(
    'keys.json',
    JSON.stringify({ 'DXLES-NOIR-2026': { label: 'dxles', active: true } }, null, 2)
  );
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function createAgent(raw) {
  if (!raw) return null;
  let url = raw;
  if (!/^(https?|socks[45]):\/\//i.test(raw)) {
    const p = raw.split(':');
    if (p.length === 4) url = `http://${p[2]}:${p[3]}@${p[0]}:${p[1]}`;
    else if (p.length === 2) url = `http://${p[0]}:${p[1]}`;
  }
  return /^socks/i.test(url) ? new SocksProxyAgent(url) : new HttpsProxyAgent(url);
}

function pickProxy(list) {
  const now = Date.now();
  for (let i = 0; i < list.length; i++) {
    const p = list[proxyIdx % list.length];
    proxyIdx++;
    if ((cooldowns.get(p) || 0) <= now) return p;
  }
  return list[proxyIdx++ % list.length];
}

function checkKey(req, res, next) {
  const key = String(req.headers['x-access-key'] || req.body?.key || '').trim();
  const keys = getKeys();
  if (!key || !keys[key] || !keys[key].active) {
    return res.status(401).json({ error: 'Invalid or inactive key.' });
  }
  req.keyMeta = keys[key];
  next();
}

app.post('/api/auth', checkKey, (req, res) => {
  res.json({
    ok: true,
    label: req.keyMeta.label,
    proxyCount: getProxies().length
  });
});

app.get('/api/proxies', checkKey, (req, res) => {
  res.json({
    raw: fs.readFileSync(ensureFile('proxies.txt'), 'utf8'),
    count: getProxies().length
  });
});

app.post('/api/proxies', checkKey, (req, res) => {
  const raw = String(req.body?.raw || '');
  fs.writeFileSync(ensureFile('proxies.txt'), raw.trim() + (raw.trim() ? '\n' : ''), 'utf8');
  cooldowns.clear();
  res.json({ ok: true, count: getProxies().length });
});

app.post('/api/check', checkKey, async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const useProxy = req.body?.useProxy !== false;

  if (!/^[a-z0-9_.]{2,32}$/.test(username) || username.includes('..')) {
    return res.json({ username, status: 'invalid', lane: 'local' });
  }

  const proxies = getProxies();
  let chosen = null;
  let agent = null;
  let lane = 'direct';

  if (useProxy && proxies.length > 0) {
    chosen = pickProxy(proxies);
    agent = createAgent(chosen);
    lane = chosen.includes('@') ? chosen.split('@')[1] : chosen;
  }

  try {
    const r = await axios.post(
      'https://discord.com/api/v9/unique-username/username-attempt-unauthed',
      { username },
      {
        headers: {
          'Content-Type': 'application/json',
          'Accept': '*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Origin': 'https://discord.com',
          'Referer': 'https://discord.com/register',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        },
        httpAgent: agent,
        httpsAgent: agent,
        timeout: 7000,
        validateStatus: () => true
      }
    );

    if (r.status === 429) {
      const retryAfter = Number(r.data?.retry_after) || 3;
      if (chosen) cooldowns.set(chosen, Date.now() + Math.max(2000, retryAfter * 1000));
      return res.json({ username, status: 'ratelimit', retryAfter, lane });
    }

    if (r.status === 200 && typeof r.data?.taken === 'boolean') {
      return res.json({
        username,
        status: r.data.taken ? 'taken' : 'available',
        lane
      });
    }

    return res.json({ username, status: 'error', code: r.status, lane });
  } catch (err) {
    if (chosen) cooldowns.set(chosen, Date.now() + 12000);
    return res.json({
      username,
      status: 'proxy_error',
      code: err.code || 'NET_ERR',
      lane
    });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Listening on http://0.0.0.0:${PORT}`);
});