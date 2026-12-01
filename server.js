import express from 'express';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let proxyCursor = 0;
const cooldowns = new Map();

const DEFAULT_FREE_APIS = [
  'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=http&proxy_format=ipport&format=text&timeout=5000',
  'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=socks5&proxy_format=ipport&format=text&timeout=5000',
  'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.txt',
  'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/socks5/data.txt'
];

function ensureFile(file, fallback = '') {
  const full = path.join(__dirname, file);
  if (!fs.existsSync(full)) {
    fs.writeFileSync(full, fallback, 'utf8');
  }
  return full;
}

function isValidProxy(line) {
  const clean = String(line || '').trim();
  if (!clean || clean.startsWith('#')) return false;
  return /^(https?:\/\/|socks[45]:\/\/)?(\d{1,3}\.){3}\d{1,3}:\d{2,5}(:[^\s:]+:[^\s:]+)?$/i.test(clean);
}

function parseProxyLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(isValidProxy);
}

function getProxies() {
  const full = ensureFile('proxies.txt');
  return fs.readFileSync(full, 'utf8')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(isValidProxy);
}

function saveProxies(list) {
  const unique = [...new Set(list.map(x => x.trim()).filter(isValidProxy))];
  const full = ensureFile('proxies.txt');
  fs.writeFileSync(full, unique.join('\n') + (unique.length ? '\n' : ''), 'utf8');
  cooldowns.clear();
  return unique.length;
}

function getKeys() {
  const full = ensureFile(
    'keys.json',
    JSON.stringify({ 'DXLES-NOIR-2026': { label: 'dxles', active: true } }, null, 2)
  );
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function makeAgent(raw) {
  if (!raw) return null;
  let target = raw;
  if (!/^(https?|socks[45]):\/\//i.test(raw)) {
    const parts = raw.split(':');
    if (parts.length === 4) {
      target = `http://${encodeURIComponent(parts[2])}:${encodeURIComponent(parts[3])}@${parts[0]}:${parts[1]}`;
    } else if (parts.length === 2) {
      target = `http://${parts[0]}:${parts[1]}`;
    }
  }
  return /^socks/i.test(target) ? new SocksProxyAgent(target) : new HttpsProxyAgent(target);
}

function pickProxy(list) {
  const now = Date.now();
  for (let i = 0; i < list.length; i++) {
    const candidate = list[proxyCursor % list.length];
    proxyCursor++;
    if ((cooldowns.get(candidate) || 0) <= now) {
      return candidate;
    }
  }
  return list[proxyCursor++ % list.length];
}

function requireAuth(req, res, next) {
  const key = String(req.headers['x-access-key'] || req.body?.key || '').trim();
  const keys = getKeys();
  if (!key || !keys[key] || !keys[key].active) {
    return res.status(401).json({ error: 'Invalid or inactive key.' });
  }
  req.keyMeta = keys[key];
  next();
}

app.post('/api/auth', requireAuth, (req, res) => {
  res.json({
    ok: true,
    label: req.keyMeta.label,
    proxyCount: getProxies().length
  });
});

app.get('/api/proxies', requireAuth, (req, res) => {
  res.json({
    raw: fs.readFileSync(ensureFile('proxies.txt'), 'utf8'),
    count: getProxies().length
  });
});

app.post('/api/proxies', requireAuth, (req, res) => {
  const raw = String(req.body?.raw || '');
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const count = saveProxies(lines);
  res.json({ ok: true, count });
});

app.post('/api/proxies/sync', requireAuth, async (req, res) => {
  const customUrls = String(req.body?.apiUrls || '')
    .split(/\r?\n|,/)
    .map(u => u.trim())
    .filter(u => /^https?:\/\//i.test(u));

  const envUrls = String(process.env.PROXY_API_URLS || '')
    .split(/\r?\n|,/)
    .map(u => u.trim())
    .filter(u => /^https?:\/\//i.test(u));

  const urls = [...new Set([...customUrls, ...envUrls, ...DEFAULT_FREE_APIS])];
  const merged = new Set(getProxies());
  let fetchedFromApis = 0;

  for (const url of urls) {
    try {
      const r = await axios.get(url, { timeout: 10000 });
      const text = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
      const parsed = parseProxyLines(text);
      for (const p of parsed) {
        merged.add(p);
        fetchedFromApis++;
      }
    } catch {
      // Hata veren API kaynağını atla
    }
  }

  const totalCount = saveProxies([...merged]);
  res.json({ ok: true, fetchedFromApis, totalCount });
});

app.post('/api/check', requireAuth, async (req, res) => {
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
    agent = makeAgent(chosen);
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
        timeout: 9000,
        validateStatus: () => true
      }
    );

    if (r.status === 429) {
      const retryAfter = Number(r.data?.retry_after) || 3;
      if (chosen) {
        cooldowns.set(chosen, Date.now() + Math.max(3000, retryAfter * 1000));
      }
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
    if (chosen) {
      cooldowns.set(chosen, Date.now() + 15000);
    }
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
  console.log(`Noir Checker live on port ${PORT} (proxies: ${getProxies().length})`);
});
