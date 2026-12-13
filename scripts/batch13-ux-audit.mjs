import fs from 'node:fs';
import http from 'node:http';

const CDP_PORT = 29229;
const TARGET_URL = process.env.APEX_AUDIT_URL || 'https://apex-engine-ie3a.vercel.app/';
const PREFIX = process.env.APEX_AUDIT_PREFIX || 'before';
const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080, mobile: false },
  { name: '1440x900', width: 1440, height: 900, mobile: false },
  { name: '1280x720', width: 1280, height: 720, mobile: false },
  { name: '768x1024', width: 768, height: 1024, mobile: true },
  { name: '390x844', width: 390, height: 844, mobile: true },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve(JSON.parse(d)));
      })
      .on('error', reject);
  });

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res);
      this.ws.addEventListener('error', rej);
    });
    this.ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message));
        else res(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function main() {
  const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const results = [];
  for (const vp of VIEWPORTS) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 2,
      mobile: vp.mobile,
    });
    await cdp.send('Page.navigate', { url: TARGET_URL });
    await sleep(2200);
    const metrics = await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        const topbar = document.querySelector('.apex-topbar')?.getBoundingClientRect();
        const chart = document.querySelector('#apex-chart-mount')?.getBoundingClientRect();
        return {
          topbarHeightPx: Math.round(topbar?.height ?? 0),
          chartHeightPx: Math.round(chart?.height ?? 0),
          chartAreaRatioPct: Number((((chart?.height ?? 0) / window.innerHeight) * 100).toFixed(1)),
          horizontalOverflowPx: document.documentElement.scrollWidth - window.innerWidth,
        };
      })()`,
      returnByValue: true,
    });
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const outPath = `/tmp/batch13-${PREFIX}-${vp.name}.png`;
    fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
    results.push({ viewport: vp.name, screenshot: outPath, ...metrics.result.value });
  }
  cdp.close();
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
