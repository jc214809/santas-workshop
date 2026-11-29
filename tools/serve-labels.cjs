// Local server for the labeling page that also hands it the captured screenshots, so nobody has to pick files.
//
//   node /path/to/tools/serve-labels.cjs /Users/you/ranker-shots [--port 8765]
//
// Serves this repo's files (read-only) plus GET /shots/list.json and /shots/<folder>/<file>.png from the shots folder's
// desktop/, iphone/ and iphone-real/ subfolders. Screenshots the capture report marked blocked or failed are left out
// of the list (they're bot walls, not product pages). Listens on 127.0.0.1 only. Uses only Node's built-ins.
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { parseCsv } = require('./capture-screenshots.cjs');

const REPO = path.resolve(__dirname, '..');
// Real phone screenshots first: they're closest to what the app reads.
const SHOT_FOLDERS = ['iphone-real', 'iphone', 'desktop'];
const IMAGE = /\.(png|jpe?g|webp)$/i;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// Shots marked unusable by hand on the labeling page, one "name<TAB>reason" line each ("iphone/012-x.com.png\tbot").
// Each needs retaking: bot checks and pages that didn't load on the iPhone; pop-ups show what clearPopups() missed.
const BAD_SHOTS = 'bad-shots.txt';
const BAD_REASONS = ['bot', 'not-loaded', 'popup'];
// Earlier name for the file, bot checks only, one name per line. Still read so no mark is lost.
const OLD_BLOCKED = 'blocked-by-hand.txt';

// Shot name -> reason, from both files.
function badShots(shots) {
  const marks = new Map();
  for (const [name, fallback] of [
    [OLD_BLOCKED, 'bot'],
    [BAD_SHOTS, 'bot'],
  ]) {
    const file = path.join(shots, name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const [shot, reason] = line.trim().split('\t');
      if (shot) marks.set(shot, BAD_REASONS.includes(reason) ? reason : fallback);
    }
  }
  return marks;
}

// Adds a listed shot with a known reason. Only names currently in the list are accepted, so a request can't write
// anything else. Returns false for an unknown name or reason.
function markBad(shots, name, reason) {
  if (!BAD_REASONS.includes(reason)) return false;
  if (typeof name !== 'string' || !listShots(shots).shots.some(shot => shot.name === name)) return false;
  fs.appendFileSync(path.join(shots, BAD_SHOTS), `${name}\t${reason}\n`);
  return true;
}

// Full paths of screenshots the capture report marked blocked or failed. No report means nothing is left out.
function unusableShots(shots) {
  const report = path.join(shots, 'capture-report.csv');
  if (!fs.existsSync(report)) return new Set();
  const [header = [], ...rows] = parseCsv(fs.readFileSync(report, 'utf8'));
  const status = header.indexOf('status');
  const file = header.indexOf('file');
  if (status < 0 || file < 0) return new Set();
  return new Set(rows.filter(row => /^(blocked|failed)$/.test(row[status])).map(row => path.resolve(row[file])));
}

// The retailers CSV rows by rank, for linking a captured shot ("001-walmart.com.png") back to its product page so it
// can be checked. Rows with a non-http(s) link are left out. No CSV means no links.
function retailerRows(shots) {
  const csv = path.join(shots, 'retailers.csv');
  const rows = new Map();
  if (!fs.existsSync(csv)) return rows;
  const [header = [], ...lines] = parseCsv(fs.readFileSync(csv, 'utf8'));
  const columns = header.map(name => name.trim().toLowerCase());
  const cell = (line, name) => (columns.indexOf(name) < 0 ? '' : (line[columns.indexOf(name)] || '').trim());
  for (const line of lines) {
    const rank = Number(cell(line, 'rank'));
    const link = cell(line, 'product_url');
    if (!Number.isInteger(rank) || !/^https?:\/\//i.test(link)) continue;
    rows.set(rank, {
      link,
      retailer: cell(line, 'retailer'),
      product: cell(line, 'product_name'),
      price: cell(line, 'listed_price'),
    });
  }
  return rows;
}

// Every usable screenshot as { name: "iphone/001-walmart.com.png", url, link?, retailer?, product?, price? }, real
// phone shots first. Captured shots get their retailers.csv row; real phone shots have none.
function listShots(shots) {
  const skip = unusableShots(shots);
  const byHand = badShots(shots);
  const retailers = retailerRows(shots);
  const list = [];
  let skipped = 0;
  for (const folder of SHOT_FOLDERS) {
    const dir = path.join(shots, folder);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter(name => IMAGE.test(name)).sort()) {
      if (skip.has(path.join(dir, file)) || byHand.has(`${folder}/${file}`)) skipped++;
      else {
        const rank = folder === 'iphone-real' ? null : Number((file.match(/^(\d+)-/) || [])[1]);
        list.push({
          name: `${folder}/${file}`,
          url: `/shots/${folder}/${encodeURIComponent(file)}`,
          ...(retailers.get(rank) || {}),
        });
      }
    }
  }
  return { folder: shots, skipped, shots: list };
}

// The file a request may read, or null: repo files, or images in the shot folders. Nothing outside either.
function resolveRequest(shots, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const shot = decoded.match(/^\/shots\/([^/]+)\/([^/]+)$/);
  if (shot) {
    if (!SHOT_FOLDERS.includes(shot[1]) || !IMAGE.test(shot[2]) || shot[2].startsWith('.')) return null;
    return path.join(shots, shot[1], shot[2]);
  }
  const file = path.resolve(REPO, '.' + path.posix.normalize(decoded));
  const relative = path.relative(REPO, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  // Dot folders (.git, .wrangler, .claude) may hold history or credentials.
  if (relative.split(path.sep).some(part => part.startsWith('.'))) return null;
  return file;
}

// POST /shots/bad {"name": "iphone/012-x.com.png", "reason": "bot" | "not-loaded" | "popup"}. JSON only: a JSON body from another site needs a CORS
// preflight, which this server never answers, so other pages can't post here.
function receiveBad(shots, request, send) {
  if (!/^application\/json\b/i.test(request.headers['content-type'] || '')) return send(415, 'JSON only.');
  let body = '';
  request.setEncoding('utf8');
  request.on('data', chunk => {
    body += chunk;
    if (body.length > 2000) request.destroy();
  });
  request.on('end', () => {
    let mark;
    try {
      mark = JSON.parse(body) || {};
    } catch {
      return send(400, 'Bad JSON.');
    }
    if (!BAD_REASONS.includes(mark.reason)) return send(400, `Reason must be one of: ${BAD_REASONS.join(', ')}.`);
    try {
      if (!markBad(shots, mark.name, mark.reason)) return send(404, 'No such screenshot in the list.');
      console.log(`Marked ${mark.reason}:`, mark.name);
      return send(200, JSON.stringify({ ok: true }), TYPES['.json']);
    } catch (error) {
      console.error('Couldn’t save the blocked mark', error);
      return send(500, `Couldn’t save: ${error.message}`);
    }
  });
}

function createServer(shots) {
  return http.createServer((request, response) => {
    const send = (code, body, type = 'text/plain; charset=utf-8') => {
      response.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      response.end(body);
    };
    const urlPath = new URL(request.url, 'http://localhost').pathname;
    if (request.method === 'POST' && urlPath === '/shots/bad') return receiveBad(shots, request, send);
    if (request.method !== 'GET' && request.method !== 'HEAD') return send(405, 'Only GET.');
    if (urlPath === '/') {
      response.writeHead(302, { Location: '/tools/label-screenshots.html' });
      return response.end();
    }
    if (urlPath === '/shots/list.json') {
      try {
        return send(200, JSON.stringify(listShots(shots)), TYPES['.json']);
      } catch (error) {
        console.error('Couldn’t list screenshots', error);
        return send(500, `Couldn’t list screenshots: ${error.message}`);
      }
    }
    let file = resolveRequest(shots, urlPath);
    if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!file || !fs.existsSync(file)) return send(404, 'Not found.');
    response.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    if (request.method === 'HEAD') return response.end();
    fs.createReadStream(file)
      .on('error', error => {
        console.error('Couldn’t read', file, error.message);
        response.destroy(error);
      })
      .pipe(response);
  });
}

function parseArgs(args) {
  const options = { shots: null, port: 8765 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') options.port = Number(args[++i]);
    else if (!options.shots) options.shots = path.resolve(args[i]);
    else throw Error(`Unexpected argument: ${args[i]}`);
  }
  if (!options.shots) throw Error('Give the screenshots folder, e.g. /Users/you/ranker-shots');
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw Error('--port needs a number.');
  if (!fs.existsSync(options.shots)) throw Error(`No such folder: ${options.shots}`);
  return options;
}

function main(args) {
  let options;
  try {
    options = parseArgs(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  const server = createServer(options.shots);
  server.on('error', error => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${options.port} is in use (another preview server?). Stop it, or add --port 8766.`
        : error.message
    );
    process.exitCode = 1;
  });
  server.listen(options.port, '127.0.0.1', () => {
    const { shots, skipped } = listShots(options.shots);
    console.log(`${shots.length} screenshots ready (${skipped} blocked or failed left out) from ${options.shots}`);
    console.log(`Open http://localhost:${options.port}/tools/label-screenshots.html  (Ctrl+C to stop)`);
  });
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { BAD_REASONS, badShots, markBad, retailerRows, listShots, resolveRequest, createServer, parseArgs, unusableShots };
