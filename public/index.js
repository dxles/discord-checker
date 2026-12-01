(() => {
  const $ = (s) => document.querySelector(s);
  const { api, getKey, setKey, clearKey } = window.noirAuth;

  const al = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const tname = $('#tname');
  const tstate = $('.tick .state');
  if (tname && tstate) {
    const tick = () => {
      const target = Array.from({ length: 4 }, () => al[(Math.random() * al.length) | 0]).join('');
      let f = 0;
      const timer = setInterval(() => {
        f++;
        tname.textContent = target.split('').map((c, i) => (f > 4 + i * 3 ? c : al[(Math.random() * al.length) | 0])).join('');
        if (f > 20) clearInterval(timer);
      }, 40);
      tstate.textContent = 'checking';
      tstate.classList.remove('open', 'taken');
      setTimeout(() => {
        const free = Math.random() < 0.4;
        tstate.textContent = free ? 'open' : 'taken';
        tstate.classList.toggle('open', free);
        tstate.classList.toggle('taken', !free);
      }, 900);
    };
    tick();
    setInterval(tick, 2600);
  }

  const dlg = $('#keyDlg');
  const openDlg = () => {
    $('#keyErr').textContent = '';
    if (dlg && !dlg.open) dlg.showModal();
    setTimeout(() => $('#keyInput')?.focus(), 50);
  };

  $('#openKeyBtn')?.addEventListener('click', openDlg);
  $('#heroKeyBtn')?.addEventListener('click', openDlg);
  $('#closeDlgBtn')?.addEventListener('click', () => dlg?.close());

  let running = false;
  let hits = [];
  let stats = { done: 0, hit: 0, taken: 0, err: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function getQueue() {
    return [...new Set(
      ($('#queueList')?.value || '')
        .split(/\r?\n/)
        .map((x) => x.trim().toLowerCase().replace(/^@/, ''))
        .filter(Boolean)
    )];
  }

  function syncQueueCount() {
    if ($('#queueCount')) $('#queueCount').textContent = `${getQueue().length} names`;
  }

  $('#queueList')?.addEventListener('input', syncQueueCount);

  async function verifySession(presetKey) {
    const key = (presetKey || $('#keyInput')?.value || '').trim();
    if (!key) return;
    try {
      const info = await api('auth', 'POST', { key });
      setKey(key);
      $('#sessionBadge').textContent = `KEY: ${info.label}`;
      $('#proxyBadge').textContent = `PROXIES: ${info.proxyCount}`;
      $('#logoutBtn').hidden = false;
      $('#openKeyBtn').hidden = true;
      dlg?.close();
    } catch (e) {
      if ($('#keyErr')) $('#keyErr').textContent = e.message;
    }
  }

  $('#submitKeyBtn')?.addEventListener('click', () => verifySession());
  $('#keyInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      verifySession();
    }
  });

  $('#logoutBtn')?.addEventListener('click', () => {
    clearKey();
    location.reload();
  });

  if (getKey()) verifySession(getKey());

  $('#toggleProxyBox')?.addEventListener('click', async () => {
    const box = $('#proxyBox');
    if (!box) return;
    const next = box.hidden;
    box.hidden = !next;
    if (next && getKey()) {
      try {
        const d = await api('proxies');
        $('#proxyRaw').value = d.raw || '';
        $('#proxyBadge').textContent = `PROXIES: ${d.count}`;
      } catch {}
    }
  });

  $('#saveProxyBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    try {
      const d = await api('proxies', 'POST', { raw: $('#proxyRaw').value });
      $('#proxyBadge').textContent = `PROXIES: ${d.count}`;
      if ($('#proxyMsg')) $('#proxyMsg').textContent = `Saved (${d.count} valid).`;
      setTimeout(() => { if ($('#proxyMsg')) $('#proxyMsg').textContent = ''; }, 2500);
    } catch (e) {
      alert(e.message);
    }
  });

  $('#syncApiBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    $('#syncApiBtn').disabled = true;
    if ($('#proxyMsg')) $('#proxyMsg').textContent = 'Fetching from selected proxy APIs...';
    try {
      const provider = $('#proxyProviderSel')?.value || 'all';
      const replace = $('#proxyReplaceSel')?.value === 'true';
      const d = await api('proxies/sync', 'POST', {
        provider,
        replace,
        apiUrls: $('#proxyApiUrls')?.value || ''
      });
      const fresh = await api('proxies');
      if ($('#proxyRaw')) $('#proxyRaw').value = fresh.raw || '';
      $('#proxyBadge').textContent = `PROXIES: ${d.totalCount}`;
      const okCount = (d.report || []).filter((x) => x.ok).length;
      if ($('#proxyMsg')) {
        $('#proxyMsg').textContent = `Synced (${okCount}/${d.sourcesTried} APIs OK). Pool: ${d.totalCount}`;
      }
    } catch (e) {
      if ($('#proxyMsg')) $('#proxyMsg').textContent = e.message;
    } finally {
      $('#syncApiBtn').disabled = false;
      setTimeout(() => { if ($('#proxyMsg')) $('#proxyMsg').textContent = ''; }, 4000);
    }
  });

  $('#genBtn')?.addEventListener('click', () => {
    const mode = $('#genMode').value;
    const count = Math.min(2000, Math.max(1, parseInt($('#genCount').value, 10) || 25));
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const vowels = 'aeiou';
    const cons = 'bcdfghjklmnpqrstvwxyz';
    const pick = (s) => s[(Math.random() * s.length) | 0];

    const out = new Set();
    let guard = 0;
    while (out.size < count && guard < count * 20) {
      guard++;
      let w = '';
      if (mode === '3l') w = pick(letters) + pick(letters) + pick(letters);
      else if (mode === '4l') w = pick(letters) + pick(letters) + pick(letters) + pick(letters);
      else if (mode === '4c') w = pick(alnum) + pick(alnum) + pick(alnum) + pick(alnum);
      else if (mode === 'cvvc') w = pick(cons) + pick(vowels) + pick(vowels) + pick(cons);
      else if (mode === 'sep') w = pick(letters) + (Math.random() > 0.5 ? '.' : '_') + pick(letters) + pick(letters);
      if (w.length >= 2 && w.length <= 32) out.add(w);
    }

    const cur = $('#queueList').value.trim();
    $('#queueList').value = (cur ? cur + '\n' : '') + [...out].join('\n');
    syncQueueCount();
  });

  function renderStats() {
    $('#stDone').textContent = stats.done;
    $('#stHit').textContent = stats.hit;
    $('#stTaken').textContent = stats.taken;
    $('#stErr').textContent = stats.err;
  }

  function renderHits() {
    $('#hitsChips').innerHTML = hits
      .map((h) => `<span class="h-chip" data-h="${h}">@${h}</span>`)
      .join('');
    document.querySelectorAll('.h-chip').forEach((c) => {
      c.onclick = () => navigator.clipboard.writeText(c.dataset.h);
    });
  }

  function addFeed(item) {
    const feed = $('#feed');
    const row = document.createElement('div');
    row.className = 'fr';
    let stText = item.status.toUpperCase();
    let cls = 'st-warn';
    if (item.status === 'available') { stText = 'AVAILABLE'; cls = 'st-ok'; }
    else if (item.status === 'taken') { stText = 'TAKEN'; cls = 'st-bad'; }
    else if (item.status === 'ratelimit') { stText = `429 (${item.retryAfter || 3}s)`; }
    else if (item.status === 'proxy_error') { stText = `PROXY (${item.code || 'ERR'})`; }
    row.innerHTML = `<span><b>@${item.username}</b> <small style="color:var(--dim)">${item.lane || ''}</small></span><span class="${cls}">${stText}</span>`;
    feed.prepend(row);
    if (feed.children.length > 250) feed.lastElementChild.remove();
  }

  $('#startBtn')?.addEventListener('click', async () => {
    if (!getKey()) return openDlg();
    let queue = getQueue();
    if (!queue.length) return;

    running = true;
    $('#startBtn').disabled = true;
    $('#stopBtn').disabled = false;

    const threads = parseInt($('#threadSel').value, 10) || 2;
    const delay = Math.max(50, parseInt($('#delayInput').value, 10) || 650);
    const routing = $('#proxySel')?.value || 'proxy';
    const useProxy = routing !== 'direct';
    const retryMode = $('#retrySel').value;

    if (routing === 'api') {
      try {
        const provider = $('#proxyProviderSel')?.value || 'all';
        const replace = $('#proxyReplaceSel')?.value === 'true';
        const d = await api('proxies/sync', 'POST', {
          provider,
          replace,
          apiUrls: $('#proxyApiUrls')?.value || ''
        });
        $('#proxyBadge').textContent = `PROXIES: ${d.totalCount}`;
        if ($('#proxyRaw')) {
          const fresh = await api('proxies');
          $('#proxyRaw').value = fresh.raw || '';
        }
      } catch {}
    }

    async function worker() {
      while (running && queue.length > 0) {
        const username = queue.shift();
        $('#queueList').value = queue.join('\n');
        syncQueueCount();

        let data;
        try {
          data = await api('check', 'POST', {
            username,
            useProxy,
            routing,
            provider: $('#proxyProviderSel')?.value || 'all',
            apiUrls: $('#proxyApiUrls')?.value || ''
          });
        } catch (err) {
          data = { username, status: 'error', code: err.message, lane: '-' };
        }

        const bad = ['ratelimit', 'proxy_error', 'error'].includes(data.status);
        if (bad && retryMode === 'retry') {
          stats.err++;
          renderStats();
          addFeed(data);
          queue.push(username);
          $('#queueList').value = queue.join('\n');
          syncQueueCount();
          await sleep(data.status === 'ratelimit' ? Math.min(8000, (data.retryAfter || 3) * 1000) : 500);
          continue;
        }

        stats.done++;
        if (data.status === 'available') {
          stats.hit++;
          if (!hits.includes(username)) {
            hits.unshift(username);
            renderHits();
          }
        } else if (data.status === 'taken') {
          stats.taken++;
        } else {
          stats.err++;
        }

        renderStats();
        addFeed(data);
        if (running) await sleep(delay);
      }
    }

    await Promise.all(Array.from({ length: threads }, () => worker()));
    running = false;
    $('#startBtn').disabled = false;
    $('#stopBtn').disabled = true;
  });

  $('#stopBtn')?.addEventListener('click', () => {
    running = false;
    $('#startBtn').disabled = false;
    $('#stopBtn').disabled = true;
  });

  $('#copyHitsBtn')?.addEventListener('click', () => {
    if (hits.length) navigator.clipboard.writeText(hits.join('\n'));
  });

  $('#dlHitsBtn')?.addEventListener('click', () => {
    if (!hits.length) return;
    const blob = new Blob([hits.join('\n')], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'hits.txt';
    a.click();
  });

  $('#clearFeedBtn')?.addEventListener('click', () => {
    $('#feed').innerHTML = '';
    hits = [];
    stats = { done: 0, hit: 0, taken: 0, err: 0 };
    renderHits();
    renderStats();
  });
})();
