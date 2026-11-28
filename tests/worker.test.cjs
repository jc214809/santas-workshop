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

  // Sam's Club: the page data's current (member) price, not the JSON-LD list price or a carousel item; tracking params dropped.
  const sams = 'https://www.samsclub.com/ip/ninja-slushi-professional-frozen-drink-maker-5-preset-programs/17774305385?pid=aff_rak&siteID=abc&ranMID=38733&pubNAME=Rakuten+Rewards';
  pages = { [sams]: { body: fixture('samsclub.html') } };
  ({ status, body } = await lookup(sams));
  assert.equal(status, 200);
  assert.equal(body.store, 'Sam’s Club');
  assert.equal(body.name, 'Ninja SLUSHi 5-in-1 88 oz. Professional Frozen Drink Maker');
  assert.equal(body.price, 169);
  assert.equal(body.currency, 'USD');
  assert.match(body.imageUrl, /^https:\/\/i5\.samsclubimages\.com\//);
  assert.equal(body.url, 'https://www.samsclub.com/ip/ninja-slushi-professional-frozen-drink-maker-5-preset-programs/17774305385');

  // Walmart uses the same page data.
  const walmart = 'https://www.walmart.com/ip/ninja-slushi/9421461204?athbdg=L1600';
  pages = { [walmart]: { body: fixture('samsclub.html').replace(/Samsclub\.com/g, 'Walmart.com').replace('"currentPrice":{"price":169', '"currentPrice":{"price":229') } };
  ({ body } = await lookup(walmart));
  assert.equal(body.store, 'Walmart');
  assert.equal(body.price, 229);
  assert.equal(body.url, 'https://www.walmart.com/ip/ninja-slushi/9421461204');

  // A bot check (Walmart redirects to /blocked with "Robot or human?") is an error, not a product.
  const blocked = 'https://www.walmart.com/blocked?url=L2lwLzk0MjE0NjEyMDQ=';
  pages = {
    [walmart]: { status: 307, body: '', headers: { Location: blocked } },
    [blocked]: { body: '<html><head><title>Robot or human?</title></head><body>Activate and hold the button</body></html>' },
  };
  ({ status, body } = await lookup(walmart));
  assert.equal(status, 400);
  assert.equal(body.error, 'Walmart blocked the automatic lookup. Enter the details yourself.');
  const samsBlocked = 'https://www.samsclub.com/are-you-human?url=L2lw';
  pages = { [sams]: { status: 302, body: '', headers: { Location: samsBlocked } },
    [samsBlocked]: { body: "<html><head><title>Let us know you're not a robot - Sam's Club</title></head><body></body></html>" } };
  ({ status, body } = await lookup(sams));
  assert.equal(status, 400);
  assert.match(body.error, /^Sam’s Club blocked the automatic lookup/);
  pages = { [amazon]: { body: '<html><head><title>Access Denied</title></head><body>Reference #18.abc</body></html>' } };
  ({ status, body } = await lookup(amazon));
  assert.equal(status, 400);
  assert.match(body.error, /^Amazon blocked the automatic lookup/);

  // TikTok Shop: a share link redirects to shop.tiktok.com; the product_info component wins over other products' prices.
  const tiktokShare = 'https://www.tiktok.com/view/product/1732500518270439586?u_code=abc&share_app_id=1233&utm_source=copy';
  const tiktokPage = 'https://shop.tiktok.com/us/pdp/zila-cropped-cable-knit-top/1732500518270439586?source=product_detail&enter_method=url_semantic_301';
  pages = { [tiktokShare]: { status: 301, body: '', headers: { Location: tiktokPage } }, [tiktokPage]: { body: fixture('tiktok.html') } };
  ({ status, body } = await lookup(tiktokShare));
  assert.equal(status, 200);
  assert.equal(body.store, 'TikTok Shop');
  assert.equal(body.name, 'Zila Cropped Cable Knit Top');
  assert.equal(body.price, 21);
  assert.equal(body.currency, 'USD');
  assert.match(body.imageUrl, /^https:\/\/p16-oec-general-useast5\.ttcdn-us\.com\//);
  assert.equal(body.url, 'https://shop.tiktok.com/us/pdp/zila-cropped-cable-knit-top/1732500518270439586');

  // TikTok product without a price leaves it empty; a video link (no product_info) is a clear error.
  pages = { [tiktokPage]: { body: fixture('tiktok.html').replace(/"min_sku_price": "21.00"/, '"min_sku_price": ""') } };
  ({ body } = await lookup(tiktokPage));
  assert.equal(body.price, null);
  assert.equal(body.name, 'Zila Cropped Cable Knit Top');
  const tiktokVideo = 'https://www.tiktok.com/@someone/video/7400000000000000000';
  pages = { [tiktokVideo]: { body: '<html><head><title>Cute sweater haul | TikTok</title><meta property="og:title" content="Cute sweater haul"></head><body></body></html>' } };
  ({ status, body } = await lookup(tiktokVideo));
  assert.equal(status, 400);
  assert.match(body.error, /isn’t a TikTok Shop product/);
  assert.equal(body.detail.title, 'Cute sweater haul | TikTok');
  assert.equal(body.detail.page, 'www.tiktok.com/@someone/video/7400000000000000000');
  assert.equal(body.detail.hasRouterData, false);

  // TikTok's "Security Check" bot wall is a block, not a "not a product" page.
  pages = { [tiktokPage]: { body: '<html><head><title>Security Check</title></head><body><div id="captcha"></div></body></html>' } };
  ({ status, body } = await lookup(tiktokPage));
  assert.equal(status, 400);
  assert.equal(body.error, 'TikTok Shop blocked the automatic lookup. Enter the details yourself.');

  // A redirect off the allowlist names where it went (for debugging); a bad first URL doesn't.
  pages = { [tiktokShare]: { status: 302, body: '', headers: { Location: 'https://www.example.com/landing?x=1' } } };
  ({ status, body } = await lookup(tiktokShare));
  assert.equal(status, 400);
  assert.equal(body.error, 'This store URL is not supported yet.');
  assert.equal(body.detail.redirectedTo, 'https://www.example.com/landing');
  ({ body } = await lookup('https://www.example.com/item'));
  assert.equal(body.detail, undefined);

  console.log('Passed Worker checks: Amazon markup, price fallback, empty page, Sam’s Club and Walmart page data, bot-check pages, TikTok Shop.');
})().catch(error => { console.error(error); process.exitCode = 1; });
