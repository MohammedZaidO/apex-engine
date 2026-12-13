import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const REPO_ROOT = process.cwd();
const CDP_PORT = 29229;
const API_KEY = process.env.TWELVE_DATA_API_KEY || '';
const DURATION_SEC = Number(process.env.APEX_SUSTAINED_SEC || 600); // 10 minutes default

if (!API_KEY) {
  console.error('TWELVE_DATA_API_KEY required in server env');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve(JSON.parse(data)));
    }).on('error', reject);
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.requestUrls = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Network.requestWillBeSent') {
        this.requestUrls.push(msg.params.request.url);
      } else if (msg.method === 'Network.webSocketCreated') {
        this.requestUrls.push(msg.params.url);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params.exceptionDetails.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.consoleErrors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

function startStaticDistServer() {
  const distDir = path.join(REPO_ROOT, 'dist');
  const server = http.createServer((req, res) => {
    const cleanUrl = (req.url || '/').split('?')[0];
    const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\//, '');
    const fp = path.join(distDir, rel);
    if (!fs.existsSync(fp)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(fp);
    const mime =
      ext === '.js' ? 'application/javascript' : ext === '.css' ? 'text/css' : ext === '.html' ? 'text/html' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
  const gateway = spawn(process.execPath, [path.join(REPO_ROOT, 'server/gateway.mjs')], {
    env: { ...process.env, APEX_GATEWAY_PORT: '8787', APEX_GATEWAY_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const staticServer = await startStaticDistServer();
  const staticPort = staticServer.address().port;
  await sleep(1000);

  const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.ready;

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });

  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };

  const getHeapMb = async () => {
    const m = await cdp.send('Performance.getMetrics');
    const used = m.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value ?? 0;
    return Number((used / (1024 * 1024)).toFixed(2));
  };

  try {
    const startedAtMs = Date.now();
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${staticPort}/?mode=live` });
    await sleep(3500);
    await evalJs(`document.querySelector('#apex-toggle-lens').click()`);
    await sleep(1500);

    const initialHealth = await getJson('http://127.0.0.1:8787/api/health');
    const heapStartMb = await getHeapMb();
    const initialCreditsLeft = initialHealth.lastQuota?.creditsLeft
      ? Number(initialHealth.lastQuota.creditsLeft)
      : null;

    // Start background rAF interval collector inside browser for sustained session
    await evalJs(`(() => {
      window.__sustainedRaf = [];
      let last = performance.now();
      window.__sustainedRafActive = true;
      const tick = (now) => {
        if (window.__sustainedRaf.length < 40000) window.__sustainedRaf.push(now - last);
        last = now;
        if (window.__sustainedRafActive) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })()`);

    let forcedDropDone = false;
    let stateDuringUpstreamDrop = null;
    let stateAfterUpstreamRecover = null;
    let priceBeforeDrop = null;
    let priceAfterRecover = null;
    let interactionChecks = {
      pannedAndZoomed: false,
      crosshairHovered: false,
      rangeSelected: false,
      timeframeSwitched: false,
    };

    const targetEndMs = startedAtMs + DURATION_SEC * 1000;
    let checkpointIdx = 0;

    while (Date.now() < targetEndMs) {
      await sleep(30_000); // check every 30s
      checkpointIdx++;
      const elapsedSec = Math.round((Date.now() - startedAtMs) / 1000);

      // Checkpoint 2 (~1m): live pan, zoom, crosshair hover
      if (checkpointIdx === 2 && !interactionChecks.pannedAndZoomed) {
        await evalJs(`(() => {
          const c = document.querySelector('#apex-chart-mount canvas');
          const r = c.getBoundingClientRect();
          const cx = r.left + r.width * 0.5;
          const cy = r.top + r.height * 0.5;
          c.dispatchEvent(new PointerEvent('pointermove', { clientX: cx, clientY: cy, bubbles: true }));
          c.dispatchEvent(new WheelEvent('wheel', { clientX: cx, clientY: cy, deltaY: -120, bubbles: true, cancelable: true }));
          c.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, button: 0, pointerId: 1, bubbles: true }));
          c.dispatchEvent(new PointerEvent('pointermove', { clientX: cx - 60, clientY: cy, pointerId: 1, bubbles: true }));
          c.dispatchEvent(new PointerEvent('pointerup', { clientX: cx - 60, clientY: cy, button: 0, pointerId: 1, bubbles: true }));
        })()`);
        interactionChecks.pannedAndZoomed = true;
        interactionChecks.crosshairHovered = true;
      }

      // Checkpoint 4 (~2m): Range Inspector selection while live streaming
      if (checkpointIdx === 4 && !interactionChecks.rangeSelected) {
        await evalJs(`(() => {
          document.querySelector('#tab-range')?.click();
          setTimeout(() => document.querySelector('#apex-analyze-visible')?.click(), 150);
          setTimeout(() => document.querySelector('#tab-integrity')?.click(), 600);
        })()`);
        interactionChecks.rangeSelected = true;
      }

      // Checkpoint 6 (~3m): Timeframe switch 1m -> 5m -> 1m
      if (checkpointIdx === 6 && !interactionChecks.timeframeSwitched) {
        await evalJs(`document.querySelector('button[data-tf="5m"]')?.click()`);
        await sleep(3000);
        await evalJs(`document.querySelector('button[data-tf="1m"]')?.click()`);
        interactionChecks.timeframeSwitched = true;
      }

      // Checkpoint 10 (~5m): Force genuine upstream Twelve Data WebSocket drop via SIGUSR1!
      if (!forcedDropDone && elapsedSec >= Math.floor(DURATION_SEC / 2)) {
        forcedDropDone = true;
        priceBeforeDrop = await evalJs(`document.querySelector('#apex-live-price')?.textContent?.trim()`);
        gateway.kill('SIGUSR2');
        await sleep(900);
        stateDuringUpstreamDrop = await evalJs(`document.querySelector('#status-conn')?.textContent?.trim()`);
        await sleep(6000);
        stateAfterUpstreamRecover = await evalJs(`document.querySelector('#status-conn')?.textContent?.trim()`);
        priceAfterRecover = await evalJs(`document.querySelector('#apex-live-price')?.textContent?.trim()`);
      }
    }

    // Read final Integrity & Diag telemetry
    await evalJs(`window.__sustainedRafActive = false; document.querySelector('#tab-integrity')?.click();`);
    await sleep(400);
    const integrityText = await evalJs(`document.querySelector('#apex-inspector-body')?.innerText || ''`);
    await evalJs(`document.querySelector('#tab-diagnostics')?.click()`);
    await sleep(400);
    const diagText = await evalJs(`document.querySelector('#apex-inspector-body')?.innerText || ''`);

    const rafStats = await evalJs(`(() => {
      const arr = (window.__sustainedRaf || []).slice(5).sort((a, b) => a - b);
      const pct = (p) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] ?? 0;
      delete window.__sustainedRaf;
      delete window.__sustainedRafActive;
      return {
        samples: arr.length,
        p50Ms: Number(pct(0.5).toFixed(2)),
        p95Ms: Number(pct(0.95).toFixed(2)),
        p99Ms: Number(pct(0.99).toFixed(2)),
      };
    })()`);

    const finalHealth = await getJson('http://127.0.0.1:8787/api/health');
    const heapEndMb = await getHeapMb();
    const finalCreditsLeft = finalHealth.lastQuota?.creditsLeft
      ? Number(finalHealth.lastQuota.creditsLeft)
      : null;

    const totalDurationSec = Number(((Date.now() - startedAtMs) / 1000).toFixed(1));
    const evMatch = integrityText.match(/Live Events\s+(\d+)/i);
    const totalEvents = evMatch ? Number(evMatch[1]) : 0;

    const report = {
      durationSec: totalDurationSec,
      totalGenuineEvents: totalEvents,
      observedFreqEventsPerSec: Number((totalEvents / totalDurationSec).toFixed(3)),
      subscribeAckOk: /Subscribe Ack\s+OK/i.test(integrityText),
      rafStats,
      diagTelemetry: diagText,
      interactionChecks,
      upstreamDropRecovery: {
        forcedDropDone,
        upstreamDropCount: finalHealth.upstreamDropCount,
        stateDuringUpstreamDrop,
        stateAfterUpstreamRecover,
        priceBeforeDrop,
        priceAfterRecover,
      },
      memoryMb: {
        start: heapStartMb,
        end: heapEndMb,
        delta: Number((heapEndMb - heapStartMb).toFixed(2)),
      },
      gatewayResources: {
        activeClients: finalHealth.activeClients,
        upstreamWsState: finalHealth.upstreamWsState,
        cachedEntries: finalHealth.cachedEntries,
      },
      apiCredits: {
        startLeft: initialCreditsLeft,
        endLeft: finalCreditsLeft,
        creditsConsumed:
          initialCreditsLeft !== null && finalCreditsLeft !== null
            ? initialCreditsLeft - finalCreditsLeft
            : null,
      },
      security: {
        browserRequests: cdp.requestUrls.length,
        secretInBrowserRequests: cdp.requestUrls.some((u) => u.includes(API_KEY) || /apikey=/i.test(u)),
      },
      consoleErrors: cdp.consoleErrors,
      pageErrors: cdp.pageErrors,
    };

    fs.writeFileSync('/tmp/batch12-sustained-report.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    cdp.close();
    gateway.kill('SIGTERM');
    staticServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
