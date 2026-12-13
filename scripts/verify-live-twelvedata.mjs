import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const REPO_ROOT = process.cwd();
const CDP_PORT = 29229;
const API_KEY = process.env.TWELVE_DATA_API_KEY || '';

if (!API_KEY) {
  console.error('TWELVE_DATA_API_KEY must be set in server environment');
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
    this.requestUrls = [];
    this.consoleErrors = [];
    this.pageErrors = [];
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
  return new Promise((resolve) => {
    server.listen(4174, '127.0.0.1', () => resolve(server));
  });
}

function startGateway() {
  const proc = spawn(process.execPath, [path.join(REPO_ROOT, 'server/gateway.mjs')], {
    env: { ...process.env, APEX_GATEWAY_PORT: '8787', APEX_GATEWAY_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return proc;
}

function scanBundlesForSecret() {
  const dirs = [path.join(REPO_ROOT, 'dist'), path.join(REPO_ROOT, 'dist-sdk')];
  let leaked = false;
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          const text = fs.readFileSync(full, 'utf8');
          if (text.includes(API_KEY)) leaked = true;
        }
      }
    };
    walk(dir);
  }
  return leaked;
}

async function main() {
  let gateway = startGateway();
  const staticServer = await startStaticDistServer();
  await sleep(1000);

  const health = await getJson('http://127.0.0.1:8787/api/health');

  const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.ready;

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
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

  try {
    const startMs = Date.now();
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:4174/?mode=live' });
    await sleep(3000);

    // Open Integrity Lens to observe live metadata & subscribe-status ack
    await evalJs(`document.querySelector('#apex-toggle-lens').click()`);
    await sleep(12000); // Observe genuine live stream for 15s total

    const elapsedSec = (Date.now() - startMs) / 1000;
    const liveSnapshot = await evalJs(`(() => {
      const badge = document.querySelector('#apex-mode-badge')?.textContent?.trim();
      const price = document.querySelector('#apex-live-price')?.textContent?.trim();
      const body = document.querySelector('#apex-inspector-body')?.innerText || '';
      const oneSecDisabled = document.querySelector('button[data-tf="1s"]')?.disabled === true;
      const faultBtnsPresent = Boolean(document.querySelector('#sim-dup'));
      return { badge, price, body, oneSecDisabled, faultBtnsPresent };
    })()`);

    // Capture live screenshot
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('/tmp/batch11-live-twelvedata.png', Buffer.from(shot.data, 'base64'));

    // Pan + zoom while live updates continue
    await evalJs(`(() => {
      const c = document.querySelector('#apex-chart-mount canvas');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new WheelEvent('wheel', { clientX: r.left + 200, clientY: r.top + 200, deltaY: -120, bubbles: true, cancelable: true }));
    })()`);
    await sleep(400);

    // Timeframe switch 1m -> 5m
    await evalJs(`document.querySelector('button[data-tf="5m"]').click()`);
    await sleep(2200);
    const tf5mPrice = await evalJs(`document.querySelector('#apex-live-price')?.textContent?.trim()`);

    // Symbol switch BTC/USD -> ETH/USD
    await evalJs(`(() => {
      const sel = document.querySelector('#apex-symbol');
      sel.value = 'eth-usd';
      sel.dispatchEvent(new Event('change'));
    })()`);
    await sleep(2500);
    const ethPrice = await evalJs(`document.querySelector('#apex-live-price')?.textContent?.trim()`);

    // Forced local gateway interruption & automatic reconnect recovery
    gateway.kill('SIGTERM');
    await sleep(1200);
    const stateDuringDrop = await evalJs(`document.querySelector('#apex-status-conn')?.textContent?.trim()`);
    gateway = startGateway();
    await sleep(4500);
    const stateAfterRecover = await evalJs(`document.querySelector('#apex-status-conn')?.textContent?.trim()`);

    // Security audit: check all browser request URLs & built bundles for secret leakage
    const urlLeak = cdp.requestUrls.some((u) => u.includes(API_KEY) || /apikey=/i.test(u));
    const bundleLeak = scanBundlesForSecret();

    // Parse live event count from inspector text
    const evMatch = liveSnapshot.body.match(/Live Events\s+(\d+)/i);
    const liveEventCount = evMatch ? Number(evMatch[1]) : 0;

    console.log(
      JSON.stringify(
        {
          gatewayHealth: health,
          liveBadge: liveSnapshot.badge,
          btcLivePrice: liveSnapshot.price,
          subscribeAckOk: /Subscribe Ack\s+OK/i.test(liveSnapshot.body),
          liveEventCount,
          observedWindowSec: Number(elapsedSec.toFixed(1)),
          observedFreqEventsPerSec: Number((liveEventCount / elapsedSec).toFixed(2)),
          oneSecDisabledInLiveMode: liveSnapshot.oneSecDisabled,
          faultLabIsolatedInLiveMode: !liveSnapshot.faultBtnsPresent,
          tf5mSwitchPrice: tf5mPrice,
          ethSymbolSwitchPrice: ethPrice,
          reconnectTest: { stateDuringDrop, stateAfterRecover },
          securityAudit: {
            browserRequestCount: cdp.requestUrls.length,
            secretInBrowserRequests: urlLeak,
            secretInDistAndSdkBundles: bundleLeak,
          },
          consoleErrors: cdp.consoleErrors,
          pageErrors: cdp.pageErrors,
        },
        null,
        2,
      ),
    );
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
