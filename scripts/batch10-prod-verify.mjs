import http from 'node:http';
import fs from 'node:fs';

const TARGET_URL = process.env.APEX_URL || 'https://apex-engine-ie3a.vercel.app/';
const CDP_PORT = 29229;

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
    this.events = [];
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
      } else if (msg.method) {
        this.events.push(msg);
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.ready;

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });

  const consoleErrors = [];
  const pageErrors = [];
  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };

  await cdp.send('Page.navigate', { url: TARGET_URL });
  await sleep(3000);

  for (const ev of cdp.events) {
    if (ev.method === 'Runtime.exceptionThrown') pageErrors.push(ev.params.exceptionDetails.text);
    if (ev.method === 'Runtime.consoleAPICalled' && ev.params.type === 'error') {
      consoleErrors.push(ev.params.args.map((a) => a.value || a.description).join(' '));
    }
  }

  // 1. Extended sustained pan + zoom rAF benchmark (>200 samples)
  const rafResult = await evalJs(`(async () => {
    const canvas = document.querySelector('#apex-chart-mount canvas');
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const deltas = [];
    let last = performance.now();
    let running = true;
    const loop = (now) => {
      deltas.push(now - last);
      last = now;
      if (running) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    // Sustained 3.8s multi-pass pan + zoom workload
    for (let pass = 0; pass < 4; pass++) {
      canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, button: 0, pointerId: 1, bubbles: true }));
      for (let i = 1; i <= 25; i++) {
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: cx - i * 4 * (pass % 2 === 0 ? 1 : -1), clientY: cy, pointerId: 1, bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
      }
      canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, button: 0, pointerId: 1, bubbles: true }));
      for (let z = 0; z < 10; z++) {
        canvas.dispatchEvent(new WheelEvent('wheel', { clientX: cx, clientY: cy, deltaY: z < 5 ? -120 : 120, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    running = false;
    await new Promise((r) => setTimeout(r, 50));
    const sorted = deltas.slice(1).sort((a, b) => a - b);
    const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
    return {
      samples: sorted.length,
      p50Ms: Number(pct(0.5).toFixed(2)),
      p95Ms: Number(pct(0.95).toFixed(2)),
      p99Ms: Number(pct(0.99).toFixed(2)),
    };
  })()`);

  // 2. Verify Batch 10A — Comparative Range Intelligence
  await evalJs(`document.querySelector('#apex-toggle-range').click()`);
  await sleep(300);
  await evalJs(`document.querySelector('#apex-analyze-visible').click()`);
  await sleep(300);
  await evalJs(`document.querySelector('#apex-pin-a').click()`);
  await sleep(300);
  const compareText = await evalJs(`document.querySelector('#apex-inspector-body').innerText`);
  const cmpShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('/tmp/batch10-compare.png', Buffer.from(cmpShot.data, 'base64'));

  // 3. Verify Batch 10B — Deterministic Replay Lab
  await evalJs(`document.querySelector('#tab-integrity').click()`);
  await sleep(300);
  await evalJs(`document.querySelector('#sim-toggle-replay').click()`);
  await sleep(400);
  await evalJs(`document.querySelector('#replay-step').click()`);
  await evalJs(`document.querySelector('#sim-gap').click()`);
  await sleep(300);
  const replayBadge = await evalJs(`document.querySelector('#apex-mode-badge').textContent.trim()`);
  const replayText = await evalJs(`document.querySelector('#apex-inspector-body').innerText`);
  const replayShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('/tmp/batch10-replay.png', Buffer.from(replayShot.data, 'base64'));
  await evalJs(`document.querySelector('#sim-toggle-replay').click()`);
  await sleep(400);

  // 4. Verify Batch 10D — Interactive Developer Playground
  await evalJs(`document.querySelector('#apex-open-playground').click()`);
  await sleep(500);
  await evalJs(`document.querySelector('#pg-push-tick').click()`);
  await sleep(150);
  await evalJs(`document.querySelector('#pg-push-dup').click()`);
  await sleep(150);
  const dupOutput = await evalJs(`document.querySelector('#pg-output').textContent`);
  await evalJs(`document.querySelector('#pg-get-analytics').click()`);
  await sleep(150);
  const analyticsOutput = await evalJs(`document.querySelector('#pg-output').textContent`);
  const pgCanvasCount = await evalJs(`document.querySelectorAll('#apex-playground-host canvas').length`);
  const pgShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('/tmp/batch10-playground.png', Buffer.from(pgShot.data, 'base64'));
  await evalJs(`document.querySelector('#pg-recreate').click()`);
  await sleep(200);
  const recreateOutput = await evalJs(`document.querySelector('#pg-output').textContent`);
  await evalJs(`document.querySelector('#pg-close').click()`);
  await sleep(200);

  // 5. Global leak & mobile overflow check
  const globals = await evalJs(`Object.keys(window).filter((k) => k.toLowerCase().includes('apex'))`);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(400);
  const mobileOverflow = await evalJs(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);

  console.log(JSON.stringify({
    url: TARGET_URL,
    extendedRaf: rafResult,
    batch10A: {
      hasCompareSection: compareText.includes('Compare B vs Pinned A'),
      hasCopyCompareJson: compareText.includes('Copy Compare JSON'),
      hasNormalized100: compareText.includes('Normalized (100)'),
    },
    batch10B: {
      modeBadge: replayBadge,
      hasReplayLab: replayText.includes('Deterministic Replay Lab'),
      hasZeroLeakNote: replayText.includes('Zero-leakage synthetic replay'),
    },
    batch10D: {
      playgroundCanvasCount: pgCanvasCount,
      duplicateReceiptOk: dupOutput.includes('"status": "duplicate"'),
      analyticsSchemaOk: analyticsOutput.includes('"schemaVersion": "1.0.0"'),
      recreateOk: recreateOutput.includes('"status": "recreated"'),
    },
    globalsWithApex: globals.length,
    mobileOverflowPx: mobileOverflow,
    consoleErrors,
    pageErrors,
  }, null, 2));

  cdp.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
