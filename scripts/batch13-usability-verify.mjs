import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

const REPO_ROOT = process.cwd();
const CDP_PORT = 29229;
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
    this.consoleErrors = [];
    this.pageErrors = [];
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
      } else if (m.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(m.params.exceptionDetails.text);
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        this.consoleErrors.push(m.params.args.map((a) => a.value || a.description).join(' '));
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

function startStaticDist() {
  const distDir = path.join(REPO_ROOT, 'dist');
  const server = http.createServer((req, res) => {
    const clean = (req.url || '/').split('?')[0];
    const fp = path.join(distDir, clean === '/' ? 'index.html' : clean.replace(/^\//, ''));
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
  const server = await startStaticDist();
  const baseUrl = `http://127.0.0.1:${server.address().port}/`;
  const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const evalJs = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  };

  try {
    // Capture 5-viewport AFTER screenshots first
    const viewports = [
      { name: '1920x1080', width: 1920, height: 1080, mobile: false },
      { name: '1440x900', width: 1440, height: 900, mobile: false },
      { name: '1280x720', width: 1280, height: 720, mobile: false },
      { name: '768x1024', width: 768, height: 1024, mobile: true },
      { name: '390x844', width: 390, height: 844, mobile: true },
    ];
    const viewportMetrics = [];
    for (const vp of viewports) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 2,
        mobile: vp.mobile,
      });
      await cdp.send('Page.navigate', { url: baseUrl });
      await sleep(1600);
      const m = await evalJs(`(() => {
        const topbar = document.querySelector('.apex-topbar')?.getBoundingClientRect();
        const chart = document.querySelector('#apex-chart-mount')?.getBoundingClientRect();
        return {
          topbarHeightPx: Math.round(topbar?.height ?? 0),
          chartHeightPx: Math.round(chart?.height ?? 0),
          chartAreaRatioPct: Number((((chart?.height ?? 0) / window.innerHeight) * 100).toFixed(1)),
          horizontalOverflowPx: document.documentElement.scrollWidth - window.innerWidth,
        };
      })()`);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(`/tmp/batch13-after-${vp.name}.png`, Buffer.from(shot.data, 'base64'));
      viewportMetrics.push({ viewport: vp.name, ...m });
    }

    // Run 10-task scripted heuristic usability validation at 1440x900
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: baseUrl });
    await sleep(1800);

    const tasks = {};
    // 1. Identify data source & onboarding bar
    tasks.t1_identifySource = await evalJs(`(() => {
      const badge = document.querySelector('#apex-mode-badge')?.textContent?.trim();
      const onboardVisible = !document.querySelector('#apex-onboarding-bar')?.hidden;
      document.querySelector('#apex-onboard-dismiss')?.click();
      return { badge, onboardVisible, dismissedAfterClick: document.querySelector('#apex-onboarding-bar')?.hidden };
    })()`);

    // 2. Zoom, pan & reset via Help popover
    tasks.t2_panZoomReset = await evalJs(`(() => {
      const c = document.querySelector('#apex-chart-mount canvas');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new WheelEvent('wheel', { clientX: r.left + 300, clientY: r.top + 250, deltaY: -120, bubbles: true, cancelable: true }));
      document.querySelector('#apex-help-btn').click();
      const helpOpen = !document.querySelector('#apex-help-popover').hidden;
      document.querySelector('#apex-help-reset-view')?.click();
      return { helpOpen, helpClosedAfterReset: document.querySelector('#apex-help-popover').hidden };
    })()`);

    // 3. Inspect candle provenance (Market Event Microscope)
    await evalJs(`(() => {
      const c = document.querySelector('#apex-chart-mount canvas');
      const r = c.getBoundingClientRect();
      c.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 420, clientY: r.top + 250, bubbles: true }));
      c.dispatchEvent(new MouseEvent('click', { clientX: r.left + 420, clientY: r.top + 250, bubbles: true }));
      document.querySelector('#apex-toggle-lens').click();
    })()`);
    await sleep(300);
    tasks.t3_candleMicroscope = await evalJs(`(() => {
      const txt = document.querySelector('#apex-inspector-body')?.innerText || '';
      return { hasMicroscope: /Market Event Microscope/i.test(txt), hasOrigin: /Origin/i.test(txt), hasEvidence: /Evidence/i.test(txt) };
    })()`);

    // 4 & 5. Select range, pin Range A, compare B vs A with Base-100 SVG
    await evalJs(`(() => {
      document.querySelector('#tab-range').click();
      document.querySelector('#apex-analyze-visible')?.click();
    })()`);
    await sleep(250);
    await evalJs(`document.querySelector('#apex-pin-a')?.click()`);
    await sleep(250);
    tasks.t4_t5_rangeAndCompareSvg = await evalJs(`(() => {
      const hasSvg = Boolean(document.querySelector('#apex-inspector-body svg'));
      const txt = document.querySelector('#apex-inspector-body')?.innerText || '';
      return { hasReturn: /Return/i.test(txt), hasCompareHeading: /Compare B vs Pinned A/i.test(txt), hasBase100Svg: hasSvg };
    })()`);

    // Screenshot of Comparative Visual Intelligence (Base-100 SVG)
    const cmpShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('/tmp/batch13-after-compare-svg.png', Buffer.from(cmpShot.data, 'base64'));

    // 6. Data quality issue via Integrity fault lab
    await evalJs(`(() => {
      document.querySelector('#tab-integrity').click();
      document.querySelector('#sim-dup')?.click();
    })()`);
    await sleep(250);
    tasks.t6_dataQualityFault = await evalJs(`document.querySelector('#status-anomalies')?.textContent?.trim()`);

    // 7. Enter Replay directly from topbar 3-mode switcher
    await evalJs(`document.querySelector('#exp-replay').click()`);
    await sleep(300);
    tasks.t7_replayMode = await evalJs(`document.querySelector('#apex-mode-badge')?.textContent?.trim()`);
    await evalJs(`document.querySelector('#exp-explore').click()`);
    await sleep(200);

    // 8. Export Agent Context Studio JSON
    await evalJs(`document.querySelector('#tab-context').click()`);
    await sleep(250);
    tasks.t8_agentContextStudio = await evalJs(`(() => {
      const txt = document.querySelector('#apex-inspector-body')?.innerText || '';
      return { hasStudio: /Agent Context Studio/i.test(txt), hasSchema: /"schemaVersion": "1.0.0"/.test(txt) };
    })()`);

    // 9. API Lab + Developer Evidence Panel + Destroy/Recreate
    await evalJs(`document.querySelector('#apex-open-playground').click()`);
    await sleep(500);
    await evalJs(`document.querySelector('#pg-recreate')?.click()`);
    await sleep(300);
    tasks.t9_apiLabAndEvidence = await evalJs(`(() => {
      const host = document.querySelector('#apex-playground-host');
      const txt = host?.innerText || '';
      return { open: !host?.hidden, hasEvidence: /Developer Evidence/i.test(txt), hasSessionTelemetry: /Current-Session Telemetry/i.test(txt) };
    })()`);

    console.log(
      JSON.stringify(
        {
          evaluationType: 'heuristic_and_scripted_browser_validation',
          viewportMetrics,
          tasks,
          consoleErrors: cdp.consoleErrors,
          pageErrors: cdp.pageErrors,
        },
        null,
        2,
      ),
    );
  } finally {
    cdp.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
