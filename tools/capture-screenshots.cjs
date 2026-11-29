// Captures product-page screenshots for ranker labeling: a desktop and an iPhone 17 Pro shot of each URL in a CSV.
//
//   node /path/to/tools/capture-screenshots.cjs /Users/you/ranker-shots/retailers.csv [--out <folder>] [--only desktop|iphone] [--limit N] [--force]
//
// The CSV needs a header row with at least `rank`, `retailer` and `product_url` (extra columns are ignored). Shots go
// to <out>/desktop/ and <out>/iphone/ (default <out>: the CSV's folder, which must be outside this repo), plus
// <out>/capture-report.csv with every result. Existing shots are kept unless --force.
//
// Uses the Chrome installed on this Mac (or CHROME_PATH) through the DevTools protocol, with Node's built-in WebSocket:
// no packages. Each capture gets a fresh private browser context (no cookies), one page at a time, so each store sees
// two ordinary page loads. Bot walls are detected and reported, not worked around.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..');
const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LOAD_TIMEOUT_MS = 30000;
// Whole capture, load to saved file. A page stuck in a script or the screenshot (PacSun hung a run for hours) fails
// instead of stopping the run.
const CAPTURE_TIMEOUT_MS = 90000;
const SETTLE_MS = 3000; // after load: late prices, lazy images, cookie banners
const DEVICES = {
  // MacBook-class window at Retina scale.
  desktop: { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false, userAgent: null },
  // iPhone 17 Pro: 402×874 points at 3× (1206×2622 pixels), Safari on iOS 26 (which reports its OS as 18_6).
  iphone: {
    width: 402,
    height: 874,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  },
};
const BOT_WALL =
  /access denied|captcha|are you (a )?(human|robot)|robot or human|verify (that )?you are|unusual (traffic|activity)|pardon our interruption|press (&|and) hold|request unsuccessful|security check|request blocked|you have been blocked|robot check/i;

// RFC 4180-style CSV: quoted fields may hold commas, doubled quotes and newlines.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text).replace(/^﻿/, '');
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') field += source[++i];
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter(cells => cells.some(cell => cell.trim()));
}

const csvField = value => (/[",\n\r]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

// Rows to capture, plus the reasons any were left out (bad URL, duplicate).
function readTargets(text) {
  const [header = [], ...rows] = parseCsv(text);
  const columns = header.map(name => name.trim().toLowerCase());
  const column = name => columns.indexOf(name);
  for (const name of ['rank', 'retailer', 'product_url'])
    if (column(name) < 0) throw Error(`The CSV needs a "${name}" column (found: ${columns.join(', ') || 'nothing'}).`);
  const targets = [];
  const skipped = [];
  const seen = new Set();
  rows.forEach((cells, i) => {
    const cell = name => (cells[column(name)] || '').trim();
    const line = i + 2;
    let url;
    try {
      url = new URL(cell('product_url'));
    } catch {
      return skipped.push(`line ${line}: not a URL`);
    }
    if (!['http:', 'https:'].includes(url.protocol)) return skipped.push(`line ${line}: not an http(s) URL`);
    if (seen.has(url.href)) return skipped.push(`line ${line}: duplicate URL`);
    seen.add(url.href);
    const rank = Number.parseInt(cell('rank'), 10);
    targets.push({ rank: Number.isFinite(rank) ? rank : line - 1, retailer: cell('retailer'), url: url.href });
  });
  return { targets, skipped };
}

// <out>/<device>/007-target.com.png
function shotPath(out, device, target) {
  const host = new URL(target.url).hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '-');
  return path.join(out, device, `${String(target.rank).padStart(3, '0')}-${host}.png`);
}

const insideRepo = folder => {
  const relative = path.relative(REPO, path.resolve(folder));
  return !relative.startsWith('..') && !path.isAbsolute(relative);
};

// Stores send a gone product to their home page or a "not found" page, often with HTTP 200.
const NOT_FOUND =
  /page not found|page (you requested |you're looking for )?(could not|can't|cannot) be found|no longer available|404 error|error 404/i;

// What the page looks like it is: ok, or a reason it probably isn't the product page.
// `overlay` is the text of open dialogs plus "captcha" when a PerimeterX box is present: Walmart's press-and-hold modal
// sits over a fully rendered product page, past the start of the body text.
function pageVerdict({ status, title, text, overlay, errorText, requested, landed }) {
  if (errorText) return { status: 'failed', detail: errorText };
  if (status >= 400) return { status: 'blocked', detail: `HTTP ${status}` };
  const sample = `${title || ''} ${String(overlay || '').slice(0, 2000)} ${String(text || '').slice(0, 3000)}`;
  if (BOT_WALL.test(sample)) return { status: 'blocked', detail: sample.match(BOT_WALL)[0] };
  if (requested && landed && new URL(requested).pathname.length > 1 && new URL(landed).pathname === '/')
    return { status: 'check', detail: 'redirected to the home page' };
  if (NOT_FOUND.test(sample)) return { status: 'check', detail: sample.match(NOT_FOUND)[0] };
  if (String(text || '').trim().length < 200) return { status: 'check', detail: 'almost no text on the page' };
  return { status: 'ok', detail: '' };
}

// Runs inside the page (sent as source text), after the verdict is read so a captcha is never hidden. Hides cookie
// banners, app-install bars, sign-up and promo pop-ups and their backdrops, which cover much of a phone screenshot,
// and turns page scrolling back on. Real people close these before taking a screenshot. Nothing is clicked, so the page
// can't navigate. Anything holding the page's <h1> is kept, so a product panel is never hidden. Returns how many it hid.
function clearPopups() {
  const NAMED =
    /cookie|consent|onetrust|truste|gdpr|privacy|modal|popup|pop-up|popover|overlay|backdrop|tooltip|toast|newsletter|sign-?up|email-capture|smart-?banner|app-?banner|download-app|interstitial|lightbox|chat|attentive|klaviyo|ltkpopup|bx-|nudge|coachmark|flyout|(^|[\s_-])tt([\s_-]|$)/i;
  const WORDING =
    /cookies|privacy policy|privacy choices|personal information|tracking technologies|in the .{0,20}app|get the app|download (the|our) app|open in app|sign up for (emails|texts)|unlock \d+% off|% off your first/i;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const heading = document.querySelector('h1');
  const screen = innerWidth * innerHeight;
  let hidden = 0;
  for (const box of document.body ? document.body.querySelectorAll('*') : []) {
    const style = getComputedStyle(box);
    const pinned = style.position === 'fixed' || style.position === 'sticky';
    if ((!pinned && style.position !== 'absolute') || style.display === 'none' || (heading && box.contains(heading))) continue;
    const rect = box.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const name = `${box.id} ${typeof box.className === 'string' ? box.className : ''} ${box.getAttribute('aria-label') || ''}`;
    const text = box.innerText || '';
    const dialog = box.matches('[role="dialog"], [role="alertdialog"], [role="tooltip"], [aria-modal="true"], dialog[open]');
    // Absolute boxes are mostly page layout: only short ones named or marked as a tooltip/pop-up (Ulta's sign-in
    // nudge, Macy's AI tip) are hidden.
    if (!pinned && (text.length > 600 || !(dialog || NAMED.test(name)))) continue;
    const backdrop = style.position === 'fixed' && rect.width * rect.height > screen * 0.5 && !text.trim();
    if (dialog || backdrop || NAMED.test(name) || (text.length < 1500 && WORDING.test(text))) {
      box.style.setProperty('display', 'none', 'important');
      hidden++;
    }
  }
  for (const root of [document.documentElement, document.body])
    if (root && getComputedStyle(root).overflowY === 'hidden') root.style.setProperty('overflow', 'visible', 'important');
  return hidden;
}

function parseArgs(args) {
  const options = { csv: null, out: null, only: null, limit: Infinity, force: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--force') options.force = true;
    else if (arg === '--out') options.out = args[++i];
    else if (arg === '--only') options.only = args[++i];
    else if (arg === '--limit') options.limit = Number(args[++i]);
    else if (arg.startsWith('--')) throw Error(`Unknown option ${arg}`);
    else options.csv = arg;
  }
  if (!options.csv) throw Error('Give the CSV path.');
  if (options.only && !DEVICES[options.only]) throw Error('--only must be desktop or iphone.');
  if (!(options.limit > 0)) throw Error('--limit must be a positive number.');
  options.csv = path.resolve(options.csv);
  options.out = path.resolve(options.out || path.dirname(options.csv));
  if (insideRepo(options.out)) throw Error(`Screenshots never go inside the repo. Choose a folder outside ${REPO}.`);
  return options;
}

// A DevTools protocol connection: send() returns the result; on() listens for events on a session.
class Devtools {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(Error(`${message.error.message} (${message.error.code})`));
        else resolve(message.result);
      } else for (const listener of this.listeners) listener(message);
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(Error('Couldn’t connect to Chrome.')), { once: true });
    });
    return new Devtools(socket);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

// Starts headless Chrome with a throwaway profile and returns its DevTools connection.
async function launchChrome(chromePath) {
  if (!fs.existsSync(chromePath)) throw Error(`Chrome not found at ${chromePath}. Set CHROME_PATH.`);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ranker-capture-'));
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  const portFile = path.join(profile, 'DevToolsActivePort');
  const started = Date.now();
  while (!fs.existsSync(portFile) || !fs.readFileSync(portFile, 'utf8').includes('\n')) {
    if (Date.now() - started > 20000 || chrome.exitCode != null) throw Error('Chrome didn’t start.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const [port, browserPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  const devtools = await Devtools.connect(`ws://127.0.0.1:${port}${browserPath}`);
  // Chrome writes to its profile until it exits, so the profile is removed only after that.
  const close = async () => {
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    chrome.kill();
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      console.warn('Couldn’t remove the temporary Chrome profile', profile, error.message);
    }
  };
  return { devtools, close };
}

// One page load in a fresh context, emulating the device; saves the viewport and returns the verdict.
async function capture(devtools, device, url, file, desktopAgent) {
  const { browserContextId } = await devtools.send('Target.createBrowserContext');
  let stopDialogs = () => {};
  try {
    const { targetId } = await devtools.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => devtools.send(method, params, sessionId);
    const spec = DEVICES[device];
    await send('Page.enable');
    // An alert/confirm/beforeunload dialog blocks every later script and the screenshot, so each is dismissed.
    stopDialogs = devtools.on(message => {
      if (message.sessionId === sessionId && message.method === 'Page.javascriptDialogOpening')
        send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    });
    await send('Network.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: spec.width,
      height: spec.height,
      deviceScaleFactor: spec.deviceScaleFactor,
      mobile: spec.mobile,
    });
    if (spec.mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setUserAgentOverride', {
      userAgent: spec.userAgent || desktopAgent,
      acceptLanguage: 'en-US',
    });
    let status = 0;
    let loaded;
    const done = new Promise(resolve => (loaded = resolve));
    const stop = devtools.on(message => {
      if (message.sessionId !== sessionId) return;
      if (message.method === 'Network.responseReceived' && message.params.type === 'Document' && !status)
        status = message.params.response.status;
      if (message.method === 'Page.loadEventFired') loaded();
    });
    const { errorText } = await send('Page.navigate', { url });
    if (!errorText) await Promise.race([done, new Promise(resolve => setTimeout(resolve, LOAD_TIMEOUT_MS))]);
    stop();
    if (errorText) return pageVerdict({ errorText });
    await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' });
    const { result } = await send('Runtime.evaluate', {
      expression:
        'JSON.stringify({ title: document.title, text: document.body ? document.body.innerText : "", landed: location.href, ' +
        'overlay: [...document.querySelectorAll(\'[role="dialog"], [aria-modal="true"], dialog[open]\')].map(box => box.innerText).join(" ") + ' +
        '(document.querySelector(\'[id^="px-captcha"]\') ? " captcha" : "") })',
      returnByValue: true,
    });
    const page = JSON.parse(result.value || '{}');
    const verdict = pageVerdict({ status, ...page, requested: url });
    if (verdict.status !== 'blocked') {
      const cleared = await send('Runtime.evaluate', { expression: `(${clearPopups})()`, returnByValue: true });
      const count = cleared.result.value;
      if (count) {
        await new Promise(resolve => setTimeout(resolve, 700));
        if (verdict.status === 'ok') verdict.detail = `hid ${count} pop-up${count === 1 ? '' : 's'}`;
      }
    }
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return verdict;
  } finally {
    stopDialogs();
    await devtools.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  }
}

// Each file's verdict from the last run's report, so a re-run doesn't turn a kept bot-wall shot into a usable one.
function previousVerdicts(reportFile) {
  const verdicts = new Map();
  if (!fs.existsSync(reportFile)) return verdicts;
  const [header = [], ...rows] = parseCsv(fs.readFileSync(reportFile, 'utf8'));
  const column = name => header.indexOf(name);
  for (const row of rows)
    if (row[column('file')])
      verdicts.set(row[column('file')], { status: row[column('status')], detail: row[column('detail')], row });
  return verdicts;
}

// A kept file keeps a blocked, failed or check status from before; anything else is just "kept".
function keptVerdict(previous) {
  if (previous && /^(blocked|failed|check)$/.test(previous.status))
    return { status: previous.status, detail: previous.detail };
  return { status: 'kept', detail: 'already captured' };
}

// Closes the DevTools connection and Chrome. Never throws: a stuck browser is what this is often called for.
async function closeBrowser({ devtools, close }) {
  try {
    devtools.socket.close();
  } catch (error) {
    console.warn('DevTools connection didn’t close cleanly', error.message);
  }
  await close();
}

// The promise's result, or a rejection with `message` after `ms`. The slow work isn't cancelled; its browser context is
// still closed by capture()'s own cleanup whenever it ends.
function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((resolve, reject) => (timer = setTimeout(() => reject(Error(message)), ms)));
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function main(args) {
  let options;
  try {
    options = parseArgs(args);
  } catch (error) {
    console.error(error.message);
    console.error(
      'Usage: node tools/capture-screenshots.cjs <retailers.csv> [--out <folder>] [--only desktop|iphone] [--limit N] [--force]'
    );
    return 2;
  }
  const { targets, skipped } = readTargets(fs.readFileSync(options.csv, 'utf8'));
  for (const reason of skipped) console.warn('Skipped', reason);
  const devices = options.only ? [options.only] : Object.keys(DEVICES);
  const jobs = targets
    .slice(0, options.limit)
    .flatMap(target => devices.map(device => ({ target, device, file: shotPath(options.out, device, target) })));
  const chromePath = process.env.CHROME_PATH || DEFAULT_CHROME;
  // `let`: a timed-out page leaves Chrome stuck (after PacSun hung, every later page timed out too), so it's relaunched.
  let browser = await launchChrome(chromePath);
  const report = [['rank', 'retailer', 'device', 'status', 'detail', 'file', 'url']];
  const reportFile = path.join(options.out, 'capture-report.csv');
  const counts = {};
  const earlier = previousVerdicts(reportFile);
  // Written after every page as well as at the end, so a killed or crashed run keeps its verdicts. Rows from the last
  // report that this run hasn't reached yet are kept, so stopping early never forgets a blocked shot.
  const writeReport = () => {
    const reached = new Set(report.slice(1).map(row => row[5]).filter(Boolean));
    const carried = [...earlier]
      .filter(([file]) => !reached.has(file))
      .map(([file, verdict]) => verdict.row)
      .filter(Boolean);
    fs.mkdirSync(options.out, { recursive: true });
    fs.writeFileSync(reportFile, [...report, ...carried].map(row => row.map(csvField).join(',')).join('\n') + '\n');
  };
  try {
    const { userAgent } = await browser.devtools.send('Browser.getVersion');
    const desktopAgent = userAgent.replace('HeadlessChrome', 'Chrome');
    for (const [i, { target, device, file }] of jobs.entries()) {
      let verdict;
      if (!options.force && fs.existsSync(file)) verdict = keptVerdict(earlier.get(file));
      else
        verdict = await withTimeout(
          capture(browser.devtools, device, target.url, file, desktopAgent),
          CAPTURE_TIMEOUT_MS,
          `timed out after ${CAPTURE_TIMEOUT_MS / 1000} s`
        ).catch(error => ({
          status: 'failed',
          detail: error.message,
        }));
      if (/^timed out/.test(verdict.detail)) {
        console.warn('Restarting Chrome after a stuck page');
        await closeBrowser(browser);
        browser = await launchChrome(chromePath);
      }
      counts[verdict.status] = (counts[verdict.status] || 0) + 1;
      const saved = fs.existsSync(file) ? file : '';
      report.push([target.rank, target.retailer, device, verdict.status, verdict.detail, saved, target.url]);
      writeReport();
      console.log(
        `[${i + 1}/${jobs.length}] ${verdict.status.padEnd(7)} ${device.padEnd(7)} ${target.retailer} ${saved || target.url}${verdict.detail ? ` (${verdict.detail})` : ''}`
      );
    }
  } finally {
    // The report is written even when a run stops early, so finished captures are never lost track of.
    writeReport();
    await closeBrowser(browser);
  }
  console.log('Done:', JSON.stringify(counts));
  console.log('Report:', reportFile);
  console.log('Screenshots:', devices.map(device => path.join(options.out, device)).join(' and '));
  return 0;
}

if (require.main === module)
  main(process.argv.slice(2)).then(
    code => (process.exitCode = code),
    error => {
      console.error(error);
      process.exitCode = 1;
    }
  );

module.exports = { withTimeout, previousVerdicts, keptVerdict, parseCsv, csvField, readTargets, shotPath, insideRepo, pageVerdict, clearPopups, parseArgs, DEVICES };
