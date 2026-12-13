import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execSync } from 'node:child_process';

const REPO_ROOT = process.cwd();
const CONSUMER_DIR = '/tmp/apex-sdk-consumer';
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
    this.errors = [];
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
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params.exceptionDetails.text);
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

async function main() {
  // 1. Copy built dist-sdk artifacts into an isolated external consumer project
  fs.rmSync(CONSUMER_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(CONSUMER_DIR, 'node_modules/apex-engine'), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, 'dist-sdk'), path.join(CONSUMER_DIR, 'node_modules/apex-engine/dist-sdk'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(CONSUMER_DIR, 'node_modules/apex-engine/package.json'));

  // 2. Verify TypeScript consumer import against generated .d.ts declarations
  fs.writeFileSync(
    path.join(CONSUMER_DIR, 'consumer.ts'),
    `import { createChart, compareRanges, type ApexChartHandle, type Candle, type UpdateReceipt } from 'apex-engine';
export function check(el: HTMLElement, bars: Candle[]): UpdateReceipt {
  const chart: ApexChartHandle = createChart(el);
  chart.setSeries({ id: 'btc', symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 });
  chart.setTimeframe('1m');
  chart.setHistory(bars, { mode: 'replace', timeframe: '1m' });
  const r = chart.pushUpdate({ kind: 'tick', symbol: 'BTC/USD', timestampMs: Date.now(), price: 100, sequenceId: 's1' });
  const vr = chart.getVisibleRange();
  if (vr) {
    const cmp = compareRanges(chart.getRangeAnalysis(vr), chart.getRangeAnalysis(vr));
    void cmp.deltas.returnDiffPp;
  }
  chart.destroy();
  return r;
}
`,
  );
  fs.writeFileSync(
    path.join(CONSUMER_DIR, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        lib: ['ES2022', 'DOM'],
      },
      include: ['consumer.ts'],
    }, null, 2),
  );

  execSync(`${path.join(REPO_ROOT, 'node_modules/.bin/tsc')} -p ${path.join(CONSUMER_DIR, 'tsconfig.json')}`, {
    stdio: 'pipe',
  });

  // 3. Create HTML pages testing UMD, ESM, iframe, multi-instance, hidden+resize, and 20x create/destroy
  fs.writeFileSync(
    path.join(CONSUMER_DIR, 'iframe.html'),
    `<!doctype html><html><body style="margin:0;background:#0B0E11;"><div id="c" style="width:320px;height:200px;"></div>
    <script src="/node_modules/apex-engine/dist-sdk/apex-engine.umd.js"></script>
    <script>
      const ch = ApexEngine.createChart(document.getElementById('c'));
      ch.setSeries({ id: 'iframe-eth', symbol: 'ETH/USD', assetClass: 'crypto', pricePrecision: 2 });
      ch.setTimeframe('1m');
      ch.setHistory([{ timestampMs: 1765612800000, open: 3000, high: 3050, low: 2980, close: 3020, volume: 10 }], { mode: 'replace', timeframe: '1m' });
      window.__iframeReady = document.querySelectorAll('#c canvas').length === 2;
    </script></body></html>`,
  );

  fs.writeFileSync(
    path.join(CONSUMER_DIR, 'index.html'),
    `<!doctype html><html><body style="margin:0;background:#0B0E11;color:#E6EDF3;">
      <div id="umd-box" style="width:400px;height:220px;"></div>
      <div id="esm-box" style="width:400px;height:220px;"></div>
      <div id="hidden-box" style="display:none;width:400px;height:220px;"></div>
      <div id="churn-box" style="width:300px;height:180px;"></div>
      <iframe id="frame" src="/iframe.html" style="width:340px;height:220px;border:0;"></iframe>
      <script src="/node_modules/apex-engine/dist-sdk/apex-engine.umd.js"></script>
      <script type="module">
        import { createChart } from '/node_modules/apex-engine/dist-sdk/apex-engine.esm.js';
        const bars = Array.from({ length: 40 }, (_, i) => ({
          timestampMs: 1765612800000 + i * 60000,
          open: 100 + i, high: 103 + i, low: 98 + i, close: 101 + i, volume: 10,
        }));

        // A. Plain HTML/JS UMD instance
        const cUmd = window.ApexEngine.createChart(document.getElementById('umd-box'));
        cUmd.setSeries({ id: 'umd', symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 });
        cUmd.setTimeframe('1m');
        cUmd.setHistory(bars, { mode: 'replace', timeframe: '1m' });

        // B. ESM multi-instance peer
        const cEsm = createChart(document.getElementById('esm-box'));
        cEsm.setSeries({ id: 'esm', symbol: 'SOL/USD', assetClass: 'crypto', pricePrecision: 2 });
        cEsm.setTimeframe('1m');
        cEsm.setHistory(bars, { mode: 'replace', timeframe: '1m' });
        const tickReceipt = cEsm.pushUpdate({ kind: 'tick', symbol: 'SOL/USD', timestampMs: 1765612800000 + 40 * 60000, price: 145, sequenceId: 'esm-1' });

        // C. Hidden container init -> reveal -> resize()
        const hiddenEl = document.getElementById('hidden-box');
        const cHidden = createChart(hiddenEl);
        cHidden.setSeries({ id: 'hid', symbol: 'EUR/USD', assetClass: 'forex', pricePrecision: 4 });
        cHidden.setTimeframe('1m');
        cHidden.setHistory(bars, { mode: 'replace', timeframe: '1m' });
        hiddenEl.style.display = 'block';
        cHidden.resize();

        // D. 20x repeated createChart() / destroy() lifecycle
        const churnEl = document.getElementById('churn-box');
        for (let k = 0; k < 20; k++) {
          const tmp = createChart(churnEl);
          tmp.setSeries({ id: 'c-' + k, symbol: 'BTC/USD', assetClass: 'crypto', pricePrecision: 2 });
          tmp.setHistory(bars, { mode: 'replace', timeframe: '1m' });
          tmp.destroy();
        }

        window.__sdkConsumerReport = {
          umdCanvases: document.querySelectorAll('#umd-box canvas').length,
          esmCanvases: document.querySelectorAll('#esm-box canvas').length,
          esmTickStatus: tickReceipt.status,
          hiddenRevealedWidth: hiddenEl.querySelector('canvas')?.width ?? 0,
          churnLeftoverChildren: churnEl.children.length,
          multiInstanceIsolated: cUmd.getDataQuality().summary.observedBarCount === 40 && cEsm.getDataQuality().summary.observedBarCount === 41,
        };
      </script>
    </body></html>`,
  );

  // 4. Serve isolated consumer directory and verify in real Chrome
  const server = http.createServer((req, res) => {
    const filePath = path.join(CONSUMER_DIR, req.url === '/' ? 'index.html' : req.url);
    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    const mime = ext === '.js' ? 'application/javascript' : ext === '.html' ? 'text/html' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(filePath).pipe(res);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const targets = await getJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = new CDPClient(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await new Promise((r) => setTimeout(r, 1200));

  const res = await cdp.send('Runtime.evaluate', {
    expression: `({
      report: window.__sdkConsumerReport,
      iframeReady: document.getElementById('frame').contentWindow.__iframeReady === true
    })`,
    returnByValue: true,
  });

  cdp.close();
  server.close();

  // 5. Build downloadable tarball artifact (local only, never published to npm)
  const tgzName = execSync('npm pack --pack-destination /tmp', { cwd: REPO_ROOT, encoding: 'utf8' }).trim();

  const summary = {
    tsDeclarationCheck: 'PASS',
    browserVerification: res.result.value,
    runtimeErrors: cdp.errors,
    downloadableArtifact: `/tmp/${tgzName}`,
  };
  console.log(JSON.stringify(summary, null, 2));

  const r = summary.browserVerification.report;
  if (
    !r ||
    r.umdCanvases !== 2 ||
    r.esmCanvases !== 2 ||
    r.esmTickStatus !== 'accepted' ||
    r.hiddenRevealedWidth <= 0 ||
    r.churnLeftoverChildren !== 0 ||
    !r.multiInstanceIsolated ||
    !summary.browserVerification.iframeReady ||
    summary.runtimeErrors.length > 0
  ) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
