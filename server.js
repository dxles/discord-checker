import express from 'express';
import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { HttpProxyAgent } from 'http-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let proxyCursor = 0;
let autoSyncPromise = null;
const cooldowns = new Map();
const badProxies = new Set();

const PROXY_PROVIDERS = {
  proxyscrape_http: {
    name: 'ProxyScrape HTTP',
    url: 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=http&proxy_format=ipport&format=text&timeout=5000'
  },
  proxyscrape_socks4: {
    name: 'ProxyScrape SOCKS4',
    url: 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=socks4&proxy_format=ipport&format=text&timeout=5000'
  },
  proxyscrape_socks5: {
    name: 'ProxyScrape SOCKS5',
    url: 'https://api.proxyscrape.com/v4/free-proxy-list/get?request=displayproxies&protocol=socks5&proxy_format=ipport&format=text&timeout=5000'
  },
  proxyscrape_cdn_all: {
    name: 'ProxyScrape CDN All',
    url: 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/all/data.txt'
  },
  proxifly_all: {
    name: 'Proxifly All',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.txt'
  },
  proxifly_http: {
    name: 'Proxifly HTTP',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.txt'
  },
  proxifly_socks4: {
    name: 'Proxifly SOCKS4',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/socks4/data.txt'
  },
  proxifly_socks5: {
    name: 'Proxifly SOCKS5',
    url: 'https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/socks5/data.txt'
  },
  geonode_json: {
    name: 'Geonode API',
    url: 'https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc'
  },
  komutan_http: {
    name: 'Komutan234 HTTP',
    url: 'https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/http.txt'
  },
  komutan_socks4: {
    name: 'Komutan234 SOCKS4',
    url: 'https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks4.txt'
  },
  komutan_socks5: {
    name: 'Komutan234 SOCKS5',
    url: 'https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks5.txt'
  },
  monosans_http: {
    name: 'Monosans HTTP',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt'
  },
  monosans_socks4: {
    name: 'Monosans SOCKS4',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks4.txt'
  },
  monosans_socks5: {
    name: 'Monosans SOCKS5',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt'
  },
  thespeedx_http: {
    name: 'TheSpeedX HTTP',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt'
  },
  thespeedx_socks4: {
    name: 'TheSpeedX SOCKS4',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt'
  },
  thespeedx_socks5: {
    name: 'TheSpeedX SOCKS5',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt'
  },
  jetkai_http: {
    name: 'JetKai HTTP',
    url: 'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-http.txt'
  },
  jetkai_socks4: {
    name: 'JetKai SOCKS4',
    url: 'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-socks4.txt'
  },
  jetkai_socks5: {
    name: 'JetKai SOCKS5',
    url: 'https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies-socks5.txt'
  },
  hookzof_socks5: {
    name: 'HookzOF SOCKS5',
    url: 'https://raw.githubusercontent.com/hookzof/socks5_list/master/proxy.txt'
  },
  roosterkid_http: {
    name: 'RoosterKid HTTP',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt'
  },
  roosterkid_socks4: {
    name: 'RoosterKid SOCKS4',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS4_RAW.txt'
  },
  roosterkid_socks5: {
    name: 'RoosterKid SOCKS5',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt'
  },
  sunny9577_all: {
    name: 'Sunny9577 All',
    url: 'https://raw.githubusercontent.com/sunny9577/proxy-scraper/master/proxies.txt'
  },
  clarketm_all: {
    name: 'Clarketm All',
    url: 'https://raw.githubusercontent.com/clarketm/proxy-list/master/proxy-list-raw.txt'
  },
  mmpx12_http: {
    name: 'MMPX12 HTTP',
    url: 'https://raw.githubusercontent.com/mmpx12/proxy-list/master/http.txt'
  }
};

function ensureFile(file, fallback = '') {
  const full = path.join(__dirname, file);
  if (!fs.existsSync(full)) {
    fs.writeFileSync(full, fallback, 'utf8');
  }
  return full;
}

function isValidProxy(line) {
  const clean = String(line || '').trim();
  if (!clean || clean.startsWith('#') || clean.startsWith('<') || clean.startsWith('{')) return false;
  return /^(https?:\/\/|socks[45]:\/\/)?([^\s:@]+:[^\s:@]+@)?(\d{1,3}\.){3}\d{1,3}:\d{2,5}(:[^\s:]+:[^\s:]+)?$/i.test(clean);
}

function extractProxiesFromPayload(data) {
  const found = [];
  if (data && typeof data === 'object' && Array.isArray(data.data)) {
    for (const item of data.data) {
      if (item?.ip && item?.port) {
        const proto = Array.isArray(item.protocols) && item.protocols[0] ? `${item.protocols[0]}://` : '';
        found.push(`${proto}${item.ip}:${item.port}`);
      }
    }
  }
  const rawText = typeof data === 'string' ? data : JSON.stringify(data || '');
  const lines = rawText.split(/\r?\n/).map(l => l.trim().replace(/^["',]+|["',]+$/g, ''));
  for (const l of lines) {
    if (isValidProxy(l)) found.push(l);
  }
  const bareMatches = rawText.match(/\b(?:\d{1,3}\.){3}\d{1,3}:\d{2,5}\b/g) || [];
  for (const b of bareMatches) {
    if (isValidProxy(b)) found.push(b);
  }
  return found;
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
  badProxies.clear();
  proxyCursor = 0;
  return unique.length;
}

function getKeys() {
  const full = ensureFile(
    'keys.json',
    JSON.stringify({ 'DXLES-NOIR-2026': { label: 'dxles', active: true } }, null, 2)
  );
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function buildAgents(raw) {
  if (!raw) return { httpAgent: null, httpsAgent: null };
  let target = raw;
  if (!/^(https?|socks[45]):\/\//i.test(raw)) {
    const parts = raw.split(':');
    if (parts.length === 4) {
      target = `http://${encodeURIComponent(parts[2])}:${encodeURIComponent(parts[3])}@${parts[0]}:${parts[1]}`;
    } else if (parts.length === 2) {
      target = `http://${parts[0]}:${parts[1]}`;
    }
  }
  if (/^socks/i.test(target)) {
    const sock = new SocksProxyAgent(target, { timeout: 7000 });
    return { httpAgent: sock, httpsAgent: sock };
  }
  return {
    httpAgent: new HttpProxyAgent(target),
    httpsAgent: new HttpsProxyAgent(target)
  };
}

function pickProxy(list) {
  const now = Date.now();
  const healthy = list.filter(p => !badProxies.has(p));
  const pool = healthy.length > 0 ? healthy : list;

  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[proxyCursor % pool.length];
    proxyCursor++;
    if ((cooldowns.get(candidate) || 0) <= now) {
      return candidate;
    }
  }
  return pool[proxyCursor++ % pool.length];
}

async function syncFromApis({ providerId = 'all', replace = false, customUrls = [] } = {}) {
  const envUrls = String(process.env.PROXY_API_URLS || '')
    .split(/\r?\n|,/)
    .map(u => u.trim())
    .filter(u => /^https?:\/\//i.test(u));

  const cleanCustomUrls = (Array.isArray(customUrls) ? customUrls : String(customUrls || '').split(/\r?\n|,/))
    .map(u => String(u || '').trim())
    .filter(u => /^https?:\/\//i.test(u));

  let selectedTargets = [];
  if (providerId === 'all') {
    selectedTargets = Object.entries(PROXY_PROVIDERS).map(([id, p]) => ({ id, name: p.name, url: p.url }));
  } else if (PROXY_PROVIDERS[providerId]) {
    const p = PROXY_PROVIDERS[providerId];
    selectedTargets = [{ id: providerId, name: p.name, url: p.url }];
  }

  for (const u of cleanCustomUrls) selectedTargets.push({ id: 'custom', name: 'Custom URL', url: u });
  for (const u of envUrls) selectedTargets.push({ id: 'env', name: 'ENV URL', url: u });
  if (!selectedTargets.length) {
    selectedTargets = Object.entries(PROXY_PROVIDERS).map(([id, p]) => ({ id, name: p.name, url: p.url }));
  }

  const pool = new Set(replace ? [] : getProxies());
  const report = [];

  await Promise.all(
    selectedTargets.map(async (target) => {
      try {
        const r = await axios.get(target.url, {
          timeout: 10000,
          headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        const extracted = extractProxiesFromPayload(r.data);
        for (const px of extracted) pool.add(px);
        report.push({ name: target.name, ok: true, count: extracted.length });
      } catch (err) {
        report.push({ name: target.name, ok: false, error: err.code || err.message });
      }
    })
  );

  const totalCount = saveProxies([...pool]);
  return {
    ok: true,
    provider: providerId,
    sourcesTried: selectedTargets.length,
    totalCount,
    report
  };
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

app.get('/api/providers', requireAuth, (req, res) => {
  res.json({
    providers: Object.entries(PROXY_PROVIDERS).map(([id, p]) => ({
      id,
      name: p.name,
      url: p.url
    }))
  });
});

app.post('/api/auth', requireAuth, (req, res) => {
  res.json({
    ok: true,
    label: req.keyMeta.label,
    proxyCount: getProxies().length,
    providerCount: Object.keys(PROXY_PROVIDERS).length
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
  const result = await syncFromApis({
    providerId: String(req.body?.provider || 'all').trim(),
    replace: Boolean(req.body?.replace),
    customUrls: req.body?.apiUrls || ''
  });
  res.json(result);
});

app.post('/api/check', requireAuth, async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const routing = String(req.body?.routing || (req.body?.useProxy === false ? 'direct' : 'proxy')).toLowerCase();
  const useProxy = routing !== 'direct';

  if (!/^[a-z0-9_.]{2,32}$/.test(username) || username.includes('..')) {
    return res.json({ username, status: 'invalid', lane: 'local' });
  }

  let proxies = getProxies();
  if (useProxy && routing === 'api' && proxies.length === 0) {
    if (!autoSyncPromise) {
      autoSyncPromise = syncFromApis({
        providerId: String(req.body?.provider || 'all').trim(),
        replace: false,
        customUrls: req.body?.apiUrls || ''
      }).finally(() => {
        autoSyncPromise = null;
      });
    }
    await autoSyncPromise;
    proxies = getProxies();
  }

  let chosen = null;
  let agents = { httpAgent: null, httpsAgent: null };
  let lane = 'direct';

  if (useProxy && proxies.length > 0) {
    chosen = pickProxy(proxies);
    agents = buildAgents(chosen);
    lane = chosen.includes('@') ? chosen.split('@')[1] : chosen;
  }

  try {
    const r = await axios.post(
      'https://discord.com/api/v9/unique-username/username-attempt-unauthed',
      { username },
      {
        proxy: false,
        headers: {
          'Content-Type': 'application/json',
          'Accept': '*/*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Origin': 'https://discord.com',
          'Referer': 'https://discord.com/register',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        },
        httpAgent: agents.httpAgent,
        httpsAgent: agents.httpsAgent,
        timeout: 8000,
        validateStatus: () => true
      }
    );

    if (r.status === 429) {
      const retryAfter = Number(r.data?.retry_after) || 3;
      if (chosen) {
        cooldowns.set(chosen, Date.now() + Math.max(5000, retryAfter * 1000));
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
      badProxies.add(chosen);
      cooldowns.set(chosen, Date.now() + 60000);
    }
    return res.json({
      username,
      status: 'proxy_error',
      code: err?.code || 'NET_ERR',
      lane
    });
  }
});

const PORT = Number(process.env.PORT) || 8080;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Noir Checker live on port ${PORT} (providers: ${Object.keys(PROXY_PROVIDERS).length}, proxies: ${getProxies().length})`);
});
