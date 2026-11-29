// tools/serve-labels.cjs: the screenshot list (blocked shots left out), image and page serving, and refused paths.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const serve = require('../tools/serve-labels.cjs');

const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'ranker-shots-'));
for (const folder of ['desktop', 'iphone', 'iphone-real']) fs.mkdirSync(path.join(shots, folder));
fs.writeFileSync(path.join(shots, 'desktop', '001-walmart.com.png'), 'png-a');
fs.writeFileSync(path.join(shots, 'iphone', '001-walmart.com.png'), 'png-b');
fs.writeFileSync(path.join(shots, 'iphone', '024-nordstrom.com.png'), 'png-c');
fs.writeFileSync(path.join(shots, 'iphone', 'notes.txt'), 'not an image');
fs.writeFileSync(path.join(shots, 'iphone-real', 'tiktok order.jpg'), 'jpg');
fs.writeFileSync(path.join(shots, 'secret.png'), 'outside the shot folders');
fs.writeFileSync(
  path.join(shots, 'capture-report.csv'),
  'rank,retailer,device,status,detail,file,url\n' +
    `1,Walmart,iphone,ok,,${path.join(shots, 'iphone', '001-walmart.com.png')},https://walmart.com/ip/1\n` +
    `24,Nordstrom,iphone,blocked,unusual activity,${path.join(shots, 'iphone', '024-nordstrom.com.png')},https://n.com/s/1\n`
);

fs.writeFileSync(
  path.join(shots, 'retailers.csv'),
  'rank,retailer,domain,product_url,product_name,listed_price,verified\n' +
    '1,Walmart,walmart.com,https://www.walmart.com/ip/1,"LEGO Suitcase, 10713",11.80,yes\n' +
    '2,Bad,bad.com,javascript:alert(1),X,1,yes\n'
);

// List: real phone shots first, blocked and non-image files left out.
const list = serve.listShots(shots);
assert.deepEqual(
  list.shots.map(shot => shot.name),
  ['iphone-real/tiktok order.jpg', 'iphone/001-walmart.com.png', 'desktop/001-walmart.com.png']
);
assert.equal(list.skipped, 1);
assert.equal(list.shots[0].url, '/shots/iphone-real/tiktok%20order.jpg');
assert.equal(list.shots[0].link, undefined, 'real phone shots have no product link');
const { name: _name, url: _url, ...walmart } = list.shots[1];
assert.deepEqual(walmart, {
  link: 'https://www.walmart.com/ip/1',
  retailer: 'Walmart',
  product: 'LEGO Suitcase, 10713',
  price: '11.80',
});
assert.equal(serve.retailerRows(shots).has(2), false, 'non-http links are dropped');

// Marked bad by hand: only listed names and known reasons are accepted, and they leave the list.
assert.equal(serve.markBad(shots, '../secret.png', 'bot'), false);
assert.equal(serve.markBad(shots, 'desktop/001-walmart.com.png', 'ugly'), false, 'unknown reason');
assert.equal(serve.markBad(shots, 'iphone/024-nordstrom.com.png', 'bot'), false, 'already left out, so not listed');
assert.equal(serve.markBad(shots, 'desktop/001-walmart.com.png', 'popup'), true);
assert.deepEqual([...serve.badShots(shots)], [['desktop/001-walmart.com.png', 'popup']]);
fs.writeFileSync(path.join(shots, 'blocked-by-hand.txt'), 'iphone/old-mark.png\n');
assert.equal(serve.badShots(shots).get('iphone/old-mark.png'), 'bot', 'the earlier file still counts, as bot checks');
fs.rmSync(path.join(shots, 'blocked-by-hand.txt'));
assert.deepEqual(
  serve.listShots(shots).shots.map(shot => shot.name),
  ['iphone-real/tiktok order.jpg', 'iphone/001-walmart.com.png']
);
assert.equal(serve.listShots(shots).skipped, 2);
assert.equal(serve.retailerRows(path.join(shots, 'missing')).size, 0);
assert.equal(serve.unusableShots(path.join(shots, 'missing')).size, 0, 'no report: nothing left out');

// Paths: shot images and repo files only.
const repo = path.resolve(__dirname, '..');
assert.equal(serve.resolveRequest(shots, '/shots/iphone/001-walmart.com.png'), path.join(shots, 'iphone', '001-walmart.com.png'));
assert.equal(serve.resolveRequest(shots, '/shots/../secret.png'), null);
assert.equal(serve.resolveRequest(shots, '/shots/other/a.png'), null);
assert.equal(serve.resolveRequest(shots, '/shots/iphone/notes.txt'), null);
assert.equal(serve.resolveRequest(shots, '/tools/label-screenshots.html'), path.join(repo, 'tools', 'label-screenshots.html'));
assert.equal(serve.resolveRequest(shots, '/../../etc/passwd'), path.join(repo, 'etc', 'passwd'), 'normalized inside the repo');
assert.equal(serve.resolveRequest(shots, '/%2e%2e/%2e%2e/etc/passwd'), path.join(repo, 'etc', 'passwd'));
assert.equal(serve.resolveRequest(shots, '/.git/config'), null);
assert.equal(serve.resolveRequest(shots, '/api/.dev.vars'), null);
assert.equal(serve.resolveRequest(shots, '/%E0%A4%A'), null, 'bad escape');

// Arguments.
assert.throws(() => serve.parseArgs([]), /Give the screenshots folder/);
assert.throws(() => serve.parseArgs([shots, '--port', 'x']), /--port needs a number/);
assert.throws(() => serve.parseArgs([path.join(shots, 'nope')]), /No such folder/);
assert.equal(serve.parseArgs([shots, '--port', '9000']).port, 9000);

// Over HTTP.
(async () => {
  const server = serve.createServer(shots);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const listed = await (await fetch(`${base}/shots/list.json`)).json();
    assert.equal(listed.shots.length, 2);
    const post = (body, type = 'application/json') =>
      fetch(`${base}/shots/bad`, { method: 'POST', headers: { 'Content-Type': type }, body });
    const tiktok = reason => JSON.stringify({ name: 'iphone-real/tiktok order.jpg', reason });
    assert.equal((await post(tiktok('bot'), 'text/plain')).status, 415, 'JSON only');
    assert.equal((await post('not json')).status, 400);
    assert.equal((await post(tiktok('ugly'))).status, 400, 'unknown reason');
    assert.equal((await post('{"name":"iphone/nope.png","reason":"bot"}')).status, 404);
    assert.equal((await post(tiktok('not-loaded'))).status, 200);
    assert.equal(serve.badShots(shots).get('iphone-real/tiktok order.jpg'), 'not-loaded');
    assert.equal((await (await fetch(`${base}/shots/list.json`)).json()).shots.length, 1);
    const image = await fetch(`${base}${listed.shots[1].url}`);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(await image.text(), 'png-b');
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Label screenshots for the ranker/);
    assert.equal((await fetch(`${base}/shots/iphone/missing.png`)).status, 404);
    assert.equal((await fetch(`${base}/.git/config`)).status, 404);
    assert.equal((await fetch(`${base}/shots/list.json`, { method: 'POST' })).status, 405);
    console.log('Passed label server: screenshot list, blocked shots left out, image and page serving, refused paths.');
  } finally {
    server.close();
    fs.rmSync(shots, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
