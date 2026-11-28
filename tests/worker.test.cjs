// Runs api/worker.js in a sandbox with store pages served from tests/fixtures/.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
let pages = {};
const context = vm.createContext({
  URL, Request, Response, Headers, AbortSignal, console,
  caches: { default: { match: async () => undefined, put: async () => {} } },
  fetch: async url => {
    const page = pages[url];
    if (!page) throw new Error('Unexpected fetch: ' + url);
    return new Response(page.body, { status: page.status || 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...page.headers } });
  },
});
const source = fs.readFileSync(path.join(__dirname, '..', 'api', 'worker.js'), 'utf8').replace('export default {', 'globalThis.worker = {');
vm.runInContext(source, context);

async function lookup(url, env = {}) {
  const request = new Request('https://api.test/fetch?url=' + encodeURIComponent(url), { headers: { Origin: 'https://jc214809.github.io' } });
  const response = await context.worker.fetch(request, env);
  return { status: response.status, body: await response.json() };
}

(async () => {
  // Amazon: no JSON-LD, so name, price and image come from Amazon's own markup.
  const amazon = 'https://www.amazon.com/dp/B0DQBRQ7H8';
  pages = { [amazon]: { body: fixture('amazon.html') } };
  let { status, body } = await lookup(amazon);
  assert.equal(status, 200);
  assert.equal(body.store, 'Amazon');
  assert.equal(body.name, 'Beats Solo 4 - Wireless Bluetooth On-Ear Headphones, Apple & Android Compatible, Up to 50 Hours of Battery Life - Warm White');
  assert.equal(body.price, 125.44);
  assert.equal(body.currency, 'USD');
  assert.equal(body.imageUrl, 'https://m.media-amazon.com/images/I/51unima66sL._AC_SL1500_.jpg');
  assert.match(body.note, /renewed or used/);

  // Amazon without buy-box data falls back to the displayed price-to-pay; a new offer gets no note.
  const plain = fixture('amazon.html').replace(/<div class="a-section aok-hidden twister-plus-buying-options-price-data">.*?<\/div>/s, '').replace('$125.44 </span>', '$1,099.00 </span>');
  pages = { [amazon]: { body: plain } };
  ({ body } = await lookup(amazon));
  assert.equal(body.price, 1099);
  assert.equal(body.note, undefined);

  // Amazon page with no product markup (e.g. a captcha) leaves price empty rather than guessing.
  pages = { [amazon]: { body: '<html><head><title>Amazon.com</title></head><body>Type the characters you see</body></html>' } };
  ({ body } = await lookup(amazon));
  assert.equal(body.price, null);
  assert.equal(body.imageUrl, '');

  console.log('Passed Worker checks: Amazon markup, price fallback, empty page.');
})().catch(error => { console.error(error); process.exitCode = 1; });
