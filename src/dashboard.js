const http = require('http');
const QRCode = require('qrcode');
const config = require('./config');
const state = require('./state');
const { logger } = require('./logger');

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__BOT_NAME__</title>
<style>
  :root { --bg:#f4f7fa; --card:#ffffff; --text:#14232f; --muted:#5b6b78; --accent:#0b6e99; --ok:#1a8f4c; --warn:#b26a00; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0e1a22; --card:#15262f; --text:#e8f0f5; --muted:#93a6b3; --accent:#4cb8e6; --ok:#2e9e62; --warn:#c88a2e; }
  }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
         background:var(--bg); color:var(--text); padding:16px;
         font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .card { background:var(--card); border-radius:16px; padding:28px; width:100%; max-width:400px;
          text-align:center; box-shadow:0 6px 24px rgba(0,0,0,.12); }
  h1 { font-size:1.25rem; margin:0 0 4px; }
  .sub { color:var(--muted); font-size:.9rem; margin:0 0 20px; }
  .badge { display:inline-block; padding:4px 12px; border-radius:999px; font-size:.8rem;
           font-weight:600; margin-bottom:18px; background:#6b7c88; color:#fff; }
  .badge.ok { background:var(--ok); }
  .badge.warn { background:var(--warn); }
  #qr { width:280px; max-width:100%; height:auto; border-radius:8px; background:#fff;
        padding:8px; display:none; margin:0 auto 14px; }
  #code { font-size:2rem; letter-spacing:.15em; font-weight:700; color:var(--accent);
          display:none; margin:8px 0 14px; font-family: ui-monospace, Menlo, monospace; }
  #msg { color:var(--muted); font-size:.9rem; line-height:1.5; margin:0; }
</style>
</head>
<body>
  <div class="card">
    <h1>__BOT_NAME__</h1>
    <p class="sub">WhatsApp connection</p>
    <div id="badge" class="badge">Starting</div>
    <img id="qr" alt="WhatsApp QR code">
    <div id="code"></div>
    <p id="msg">Loading...</p>
  </div>
<script>
  var key = new URLSearchParams(location.search).get('key');
  var url = '/api/status' + (key ? '?key=' + encodeURIComponent(key) : '');
  function $(id) { return document.getElementById(id); }

  function render(s) {
    var badge = $('badge'), qr = $('qr'), code = $('code'), msg = $('msg');
    qr.style.display = 'none';
    code.style.display = 'none';
    badge.className = 'badge';

    if (s.status === 'connected') {
      badge.textContent = 'Connected';
      badge.className = 'badge ok';
      msg.textContent = 'The tutor bot is online' + (s.number ? ' as +' + s.number : '') + '. You can close this page.';
    } else if (s.status === 'waiting_qr' && s.pairingCode) {
      badge.textContent = 'Waiting to link';
      badge.className = 'badge warn';
      code.textContent = s.pairingCode.length === 8 ? s.pairingCode.slice(0, 4) + '-' + s.pairingCode.slice(4) : s.pairingCode;
      code.style.display = 'block';
      msg.textContent = 'On your phone open WhatsApp > Linked devices > Link a device > Link with phone number instead, then enter this code.';
    } else if (s.status === 'waiting_qr' && s.qr) {
      badge.textContent = 'Waiting to link';
      badge.className = 'badge warn';
      qr.src = s.qr;
      qr.style.display = 'block';
      msg.textContent = 'On your phone open WhatsApp > Linked devices > Link a device, then scan this QR code. It refreshes automatically.';
    } else if (s.status === 'disconnected') {
      badge.textContent = 'Reconnecting';
      badge.className = 'badge warn';
      msg.textContent = 'Connection lost. Reconnecting...';
    } else {
      badge.textContent = 'Starting';
      msg.textContent = 'Starting up. A QR code will appear here in a few seconds.';
    }
  }

  function load() {
    fetch(url, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(render)
      .catch(function () {
        $('badge').textContent = 'Offline';
        $('badge').className = 'badge warn';
        $('qr').style.display = 'none';
        $('code').style.display = 'none';
        $('msg').textContent = 'Cannot reach the bot, or the access key is wrong. Retrying...';
      });
  }
  load();
  setInterval(load, 2500);
</script>
</body>
</html>`;

// Cache the QR image so we do not regenerate it on every poll
let cachedQr = null;
let cachedDataUrl = null;

async function qrDataUrl(qr) {
  if (qr !== cachedQr) {
    cachedDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
    cachedQr = qr;
  }
  return cachedDataUrl;
}

async function buildStatus() {
  const out = {
    botName: config.botName,
    status: state.status,
    number: state.status === 'connected' ? state.user : null,
    pairingCode: null,
    qr: null,
  };
  // The QR or pairing code is only exposed while the bot is NOT linked
  if (state.status === 'waiting_qr') {
    if (state.pairingCode) out.pairingCode = state.pairingCode;
    else if (state.qr) out.qr = await qrDataUrl(state.qr);
  }
  return out;
}

function startDashboard() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');

      // Health check (for hosting platforms), never needs a key
      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        return res.end('ok');
      }

      if (config.dashboardToken && url.searchParams.get('key') !== config.dashboardToken) {
        res.writeHead(401, { 'Content-Type': 'text/plain' });
        return res.end('Unauthorized');
      }

      const headers = {
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
      };

      if (url.pathname === '/api/status') {
        res.writeHead(200, { ...headers, 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(await buildStatus()));
      }

      if (url.pathname === '/') {
        res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(PAGE.replace(/__BOT_NAME__/g, config.botName));
      }

      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    } catch (err) {
      logger.error({ err: err.message }, 'Dashboard error');
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Server error');
    }
  });

  server.listen(config.port, '0.0.0.0', () => logger.info(`Dashboard running on port ${config.port}`));
}

module.exports = { startDashboard };
