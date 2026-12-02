// GPC test page — zero-dependency Node server (spec-literal version)
// Implements: GET /gpc-test  and  GET /gpc-test/log
// - Server-side header echo, Sec-GPC verdict from actual received headers
// - Appends every /gpc-test visit to ./gpc-visits.log
// - Cache-Control: no-store on every response, no cookies, no tracking
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8080;
const LOG_FILE = process.env.LOG_FILE || path.join(__dirname, 'gpc-visits.log');
// The cross-origin iframe is served by a second host running the same code.
const CROSS_ORIGIN_FRAME_URL = process.env.CROSS_ORIGIN_FRAME_URL ||
  'https://gpc-test-frame.davidsroy.workers.dev/gpc-test/frame';
const CROSS_ORIGIN_PIXEL_BASE = 'https://gpc-test-frame.davidsroy.workers.dev';
const pixelResults = new Map(); // token -> {gpc, ts, host} for image requests

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function pageShell(title, body) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;margin:0;padding:20px;line-height:1.5;color:#111;background:#fff}
.verdict{font-size:2rem;font-weight:800;padding:20px;border-radius:12px;text-align:center;margin:16px 0}
.verdict.small{font-size:1.4rem;padding:12px;margin:8px 0}
.yes{background:#d1fae5;border:2px solid #059669}.no{background:#fee2e2;border:2px solid #dc2626}
iframe{width:100%;height:270px;border:2px solid #9ca3af;border-radius:12px}
.frame-label{font-weight:700;margin-top:24px}.host{font-size:.85rem;color:#555;word-break:break-all}
table{border-collapse:collapse;width:100%;font-size:.9rem;word-break:break-all}
td,th{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
th{background:#f3f4f6} pre{white-space:pre-wrap;word-break:break-all;background:#f9fafb;padding:12px;border-radius:8px}
a{color:#2563eb}
</style></head><body>${body}</body></html>`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Cache-Control', 'no-store');

  function logVisit(tag) {
    const gpc = req.headers['sec-gpc'] === '1';
    const entry = `${new Date().toISOString()}\t${clientIp(req)}\t${gpc ? 'Sec-GPC:1' : 'Sec-GPC:absent'}\t${tag}\t${req.headers['user-agent'] || ''}\n`;
    try { fs.appendFileSync(LOG_FILE, entry); } catch (e) { console.error('log write failed', e); }
    return gpc;
  }

  if (url.pathname === '/gpc-test/pixel') {
    const gpc = logVisit('pixel:' + (req.headers.host || ''));
    const t = url.searchParams.get('t') || '';
    if (t) pixelResults.set(t, { gpc: gpc, ts: new Date().toISOString(), host: req.headers.host || '' });
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    res.end(gif);
    return;
  }

  if (url.pathname === '/gpc-test/pixel-result') {
    const t = url.searchParams.get('t') || '';
    const rec = pixelResults.get(t);
    const out = rec ? Object.assign({ found: true }, rec) : { found: false };
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(out));
    return;
  }

  if (url.pathname === '/gpc-test/frame') {
    const gpc = logVisit('frame:' + (req.headers.host || ''));
    const body = `
<div class="host">iframe page served by: ${esc(req.headers.host || '')}</div>
<div class="verdict small ${gpc ? 'yes' : 'no'}">Sec-GPC: 1 received: ${gpc ? 'YES' : 'NO'}</div>
<div class="verdict small" id="js-verdict">navigator.globalPrivacyControl: (evaluating…)</div>
<p>This verdict comes from the headers received for this iframe's own request. The second box is evaluated live by JavaScript inside this iframe.</p>
<script>
document.getElementById('js-verdict').textContent =
  'navigator.globalPrivacyControl: ' + String(navigator.globalPrivacyControl);
</script>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageShell('GPC Test — iframe', body));
    return;
  }

  if (url.pathname === '/gpc-test' || url.pathname === '/gpc-test/') {
    const gpc = logVisit('main:' + (req.headers.host || ''));
    const tokSame = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const tokCross = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

    const rows = Object.entries(req.headers)
      .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
    const body = `
<h1>Global Privacy Control (GPC) Test</h1>
<p class="frame-label">Main page</p>
<div class="verdict ${gpc ? 'yes' : 'no'}">Sec-GPC: 1 received: ${gpc ? 'YES' : 'NO'}</div>
<p>This verdict comes from the HTTP headers this server actually received on this request — not from JavaScript.</p>
<p id="js-fyi"></p>
<p class="frame-label">Same-origin iframe</p>
<div class="host">Served by the same host as this page: ${esc(req.headers.host || '')}/gpc-test/frame</div>
<iframe src="/gpc-test/frame" title="Same-origin GPC test iframe"></iframe>
<p class="frame-label">Cross-origin iframe</p>
<div class="host">Served by a different host: ${esc(CROSS_ORIGIN_FRAME_URL)}</div>
<iframe src="${esc(CROSS_ORIGIN_FRAME_URL)}" title="Cross-origin GPC test iframe"></iframe>
<h2>Subresource requests</h2>
<p class="frame-label">Image — same-origin</p>
<div class="host">1x1 image loaded from this host: ${esc(req.headers.host || '')}/gpc-test/pixel</div>
<div class="verdict small" id="pixel-same-verdict">Image request: (waiting for the image load…)</div>
<img src="/gpc-test/pixel?t=${tokSame}" width="1" height="1" alt="">
<p class="frame-label">Image — cross-origin</p>
<div class="host">1x1 image loaded from a different host: gpc-test-frame.davidsroy.workers.dev/gpc-test/pixel</div>
<div class="verdict small" id="pixel-cross-verdict">Image request: (waiting for the image load…)</div>
<img src="${CROSS_ORIGIN_PIXEL_BASE}/gpc-test/pixel?t=${tokCross}" width="1" height="1" alt="">
<h2>All received headers (main page request)</h2>
<table>${rows}</table>
<p><a href="/gpc-test/log">View visit log</a> · <a href="/gpc-test/popup">Popup round-trip test</a></p>
<script>
// Secondary FYI only — the verdict above does NOT use this.
try {
  var v = navigator.globalPrivacyControl;
  if (typeof v !== 'undefined') document.getElementById('js-fyi').textContent =
    'For comparison only, navigator.globalPrivacyControl reports: ' + v;
} catch (e) {}
</script>
<script>
function pollPixel(resultUrl, token, elId, tries) {
  fetch(resultUrl + '?t=' + token, { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      var el = document.getElementById(elId);
      if (d && d.found) {
        el.textContent = 'Sec-GPC: 1 received on image request: ' + (d.gpc ? 'YES' : 'NO');
        el.className = 'verdict small ' + (d.gpc ? 'yes' : 'no');
      } else if (tries > 0) {
        setTimeout(function () { pollPixel(resultUrl, token, elId, tries - 1); }, 600);
      } else {
        document.getElementById(elId).textContent = 'Image request: (no result recorded — image may have been blocked)';
      }
    })
    .catch(function () {
      if (tries > 0) setTimeout(function () { pollPixel(resultUrl, token, elId, tries - 1); }, 600);
    });
}
pollPixel('/gpc-test/pixel-result', '${tokSame}', 'pixel-same-verdict', 25);
pollPixel('${CROSS_ORIGIN_PIXEL_BASE}/gpc-test/pixel-result', '${tokCross}', 'pixel-cross-verdict', 25);
</script>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageShell('GPC Test', body));
    return;
  }

  if (url.pathname === '/gpc-test/popup') {
    logVisit('popup-opener:' + (req.headers.host || ''));
    const body = `
<h1>GPC Test — Popup Round-Trip</h1>
<p>Click the button to open a popup child page on this same host. The child
checks its own Sec-GPC header, its navigator.globalPrivacyControl value, and
whether window.opener is set, then posts that result back here with
postMessage.</p>
<p><button id="openBtn" style="font-size:1.1rem;padding:12px 20px">Open popup child</button></p>
<p id="open-status"></p>
<p id="js-status">JavaScript: (not yet run)</p>
<p>If the button does nothing, your browser is blocking popups for this site.
Use this fallback instead — it opens the same child page in a new tab
(rel="opener" keeps window.opener set), and the child can still post its
result back here:<br>
<a href="/gpc-test/popup-child" target="_blank" rel="opener">Open popup child in a new tab</a></p>
<h2>Message received from popup</h2>
<pre id="received">(waiting — no message yet)</pre>
<p><a href="/gpc-test">Back to main test page</a></p>
<script>
document.getElementById('js-status').textContent = 'JavaScript: running';
document.getElementById('openBtn').addEventListener('click', function () {
  var status = document.getElementById('open-status');
  status.textContent = 'Button clicked — attempting to open the popup…';
  var w = window.open('/gpc-test/popup-child', 'gpcPopupChild', 'width=520,height=560');
  if (w) {
    status.textContent = 'Popup opened — waiting for its message…';
  } else {
    status.textContent = 'The popup was blocked by the browser. Use the fallback link below instead.';
  }
});
window.addEventListener('message', function (e) {
  if (e.origin !== window.location.origin) return;
  var d = e.data;
  if (!d || d.type !== 'gpc-popup-result') return;
  document.getElementById('received').textContent =
    'type: ' + d.type + '\\n' +
    'secGpcHeader: ' + d.secGpcHeader + '\\n' +
    'navigator.globalPrivacyControl: ' + d.globalPrivacyControl + '\\n' +
    'window.opener non-null: ' + d.openerPresent + '\\n' +
    'child host: ' + d.childHost + '\\n' +
    'received at: ' + new Date().toISOString();
});
</script>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageShell('GPC Test — Popup', body));
    return;
  }

  if (url.pathname === '/gpc-test/popup-child') {
    const gpc = logVisit('popup-child:' + (req.headers.host || ''));
    const body = `
<h1>GPC Test — Popup Child</h1>
<div class="host">child page served by: ${esc(req.headers.host || '')}</div>
<div class="verdict small ${gpc ? 'yes' : 'no'}">Sec-GPC: 1 received: ${gpc ? 'YES' : 'NO'}</div>
<div class="verdict small" id="js-verdict">navigator.globalPrivacyControl: (evaluating…)</div>
<div class="verdict small" id="opener-verdict">window.opener: (evaluating…)</div>
<p id="sent-note">This page posts its result back to its opener with postMessage.</p>
<script>
var result = {
  type: 'gpc-popup-result',
  secGpcHeader: ${gpc ? 'true' : 'false'},
  globalPrivacyControl: String(navigator.globalPrivacyControl),
  openerPresent: window.opener !== null,
  childHost: window.location.host
};
document.getElementById('js-verdict').textContent =
  'navigator.globalPrivacyControl: ' + result.globalPrivacyControl;
document.getElementById('opener-verdict').textContent =
  'window.opener: ' + (result.openerPresent ? 'non-null' : 'null');
if (result.openerPresent) {
  window.opener.postMessage(result, window.location.origin);
  document.getElementById('sent-note').textContent =
    'Result posted to opener via postMessage.';
} else {
  document.getElementById('sent-note').textContent =
    'No opener (this page was opened directly), so nothing was posted.';
}
</script>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageShell('GPC Test — Popup Child', body));
    return;
  }

  if (url.pathname === '/gpc-test/log') {
    let lines = [];
    try { lines = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).slice(-100).reverse(); }
    catch (e) { /* no visits yet */ }
    const body = `<h1>GPC Test — Recent Visits</h1>
<p>Most recent first, last ${lines.length} visits. Each line: timestamp, client IP, Sec-GPC, page (main or frame, with host), user-agent.</p>
<pre>${esc(lines.join('\n') || '(no visits logged yet)')}</pre>
<p><a href="/gpc-test">Back to test page</a></p>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageShell('GPC Test Log', body));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, () => console.log(`GPC test listening on :${PORT}`));
