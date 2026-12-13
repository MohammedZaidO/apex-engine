/**
 * Real Chromium browser benchmark, E2E interaction verification, and 5-viewport screenshot capture
 * via Chrome DevTools Protocol (zero external dependencies; uses Node 22 built-in WebSocket & fetch).
 *
 * Usage:
 *   node scripts/browser-bench.mjs [url]
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const TARGET_URL = process.argv[2] ?? 'https://apex-engine-ie3a.vercel.app/';
const CDP_PORT = 9333;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForCdp(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error('Timed out waiting for Chrome CDP');
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params.exceptionDetails.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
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

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text);
    }
    return res.result.value;
  }

  async screenshot(path) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(data, 'base64'));
  }

  async setViewport(width, height, deviceScaleFactor = 2, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile,
    });
    await sleep(350);
  }

  close() {
    this.ws.close();
  }
}

async function main() {
  const chrome = spawn(
    'google-chrome',
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      `--remote-debugging-port=${CDP_PORT}`,
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  try {
    const versionInfo = await waitForCdp(CDP_PORT);
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.ready;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.setViewport(1440, 900, 2, false);

    const tNav0 = performance.now();
    await cdp.send('Page.navigate', { url: TARGET_URL });
    await sleep(2200);
    const navDoneMs = performance.now() - tNav0;

    // 1. Verify initial render & zero global leakage
    const initialCheck = await cdp.eval(`(() => {
      const canvases = document.querySelectorAll('canvas');
      const simBadge = document.querySelector('.apex-badge-sim')?.textContent?.trim() ?? null;
      const conn = document.querySelector('#status-conn')?.textContent?.trim() ?? null;
      const globalLeaks = Object.keys(window).filter((k) => k.toLowerCase().includes('apex'));
      const perfPaint = performance.getEntriesByType('paint').map((e) => ({ name: e.name, startTime: Number(e.startTime.toFixed(2)) }));
      return {
        canvasCount: canvases.length,
        simBadge,
        conn,
        globalLeaks,
        perfPaint,
        hasDiagTab: Boolean(document.querySelector('#tab-diagnostics')),
      };
    })()`);

    // 2. Capture 1920x1080 clean desktop screenshot
    await cdp.setViewport(1920, 1080, 1, false);
    await cdp.screenshot('/tmp/apex-b9-1920x1080.png');

    // 3. Measure real continuous Pan + Zoom frame times via mouse drag & wheel on 1440x900
    await cdp.setViewport(1440, 900, 2, false);
    await cdp.eval(`(() => {
      window.__benchFrames = [];
      let last = performance.now();
      window.__benchRunning = true;
      function loop(now) {
        if (!window.__benchRunning) return;
        window.__benchFrames.push(now - last);
        last = now;
        requestAnimationFrame(loop);
      }
      requestAnimationFrame(loop);
    })()`);

    // Dispatch 25 drag pan steps + 15 wheel zoom steps
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 450, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 25; i++) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700 - i * 10, y: 450, buttons: 1 });
      await sleep(16);
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 450, y: 450, button: 'left', clickCount: 1 });

    for (let i = 0; i < 15; i++) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: 600,
        y: 420,
        deltaX: 0,
        deltaY: i % 2 === 0 ? -120 : 120,
      });
      await sleep(20);
    }

    const panZoomRaf = await cdp.eval(`(() => {
      window.__benchRunning = false;
      const arr = [...window.__benchFrames].slice(1).sort((a, b) => a - b);
      const pick = (p) => arr.length ? Number(arr[Math.min(arr.length - 1, Math.floor(arr.length * p))].toFixed(2)) : 0;
      delete window.__benchFrames;
      delete window.__benchRunning;
      return { samples: arr.length, p50Ms: pick(0.5), p95Ms: pick(0.95), p99Ms: pick(0.99) };
    })()`);

    // 4. Test Data Integrity Lens + Fault Simulation Lab + 5-Question Event Breakdown
    await cdp.eval(`(() => {
      const btn = document.querySelector('#apex-toggle-lens');
      const inspector = document.querySelector('#apex-inspector');
      if (inspector.hidden) btn.click();
      document.querySelector('#tab-integrity').click();
    })()`);
    await sleep(300);
    await cdp.eval(`(() => {
      document.querySelector('#sim-dup')?.click();
      document.querySelector('#sim-ooo')?.click();
      document.querySelector('#sim-corr')?.click();
    })()`);
    await sleep(400);

    const integrityCheck = await cdp.eval(`(() => {
      const anomalies = document.querySelector('#status-anomalies')?.textContent?.trim() ?? '';
      const hasBreakdown = document.querySelector('#apex-inspector-body')?.textContent?.includes('Selected Event Breakdown') ?? false;
      return { anomalies, hasBreakdown };
    })()`);
    await cdp.screenshot('/tmp/apex-b9-1440x900-integrity.png');

    // 5. Test Diagnostics tab (live runtime p50/p95/p99 Canvas paint times)
    await cdp.eval(`document.querySelector('#tab-diagnostics').click()`);
    await sleep(300);
    const diagText = await cdp.eval(`document.querySelector('#apex-inspector-body')?.innerText ?? ''`);

    // 6. Test Range Inspector + Analyze Visible Viewport + AI-Agent JSON at 1280x720
    await cdp.setViewport(1280, 720, 2, false);
    await cdp.eval(`(() => {
      document.querySelector('#tab-range').click();
      setTimeout(() => {
        document.querySelector('#apex-analyze-visible')?.click();
      }, 100);
    })()`);
    await sleep(500);
    const rangeCheck = await cdp.eval(`(() => {
      const text = document.querySelector('#apex-inspector-body')?.innerText ?? '';
      return {
        hasReturn: text.includes('Return'),
        hasDrawdown: text.includes('Max Drawdown'),
        hasVolatility: text.includes('Realized Volatility'),
        hasCopyJson: Boolean(document.querySelector('#apex-copy-json')),
      };
    })()`);
    await cdp.screenshot('/tmp/apex-b9-1280x720-range.png');

    // 7. Close inspector and capture Tablet (768x1024) and Mobile (390x844)
    await cdp.eval(`document.querySelector('#apex-close-inspector').click()`);
    await cdp.setViewport(768, 1024, 2, true);
    await cdp.screenshot('/tmp/apex-b9-768x1024-tablet.png');

    await cdp.setViewport(390, 844, 2, true);
    const mobileOverflow = await cdp.eval(`document.documentElement.scrollWidth - window.innerWidth`);
    await cdp.screenshot('/tmp/apex-b9-390x844-mobile.png');

    const report = {
      targetUrl: TARGET_URL,
      browser: versionInfo.Browser,
      navAndHydrateMs: Number(navDoneMs.toFixed(1)),
      initialCheck,
      panZoomRaf,
      integrityCheck,
      rangeCheck,
      diagnosticsPanelSnapshot: diagText.split('\n').filter(Boolean),
      mobileHorizontalOverflowPx: mobileOverflow,
      consoleErrors: cdp.consoleErrors,
      pageErrors: cdp.pageErrors,
    };

    console.log(JSON.stringify(report, null, 2));
    cdp.close();
  } finally {
    chrome.kill('SIGKILL');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
