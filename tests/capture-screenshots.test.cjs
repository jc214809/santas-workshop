// tools/capture-screenshots.cjs without Chrome: CSV reading, file names, page verdicts and the outside-the-repo rule.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const capture = require('../tools/capture-screenshots.cjs');

// Quoted fields keep commas, doubled quotes and newlines; a BOM and blank lines are ignored.
assert.deepEqual(capture.parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\n\n'), [
  ['a', 'b'],
  ['x, y', 'say "hi"\nthere'],
]);
assert.equal(capture.csvField('plain'), 'plain');
assert.equal(capture.csvField('a,"b"'), '"a,""b"""');

// Columns are found by name (any order, any case, extras ignored); bad and repeated URLs are skipped with a reason.
const { targets, skipped } = capture.readTargets(
  [
    'Product_URL,Rank,Retailer,product_name',
    'https://www.target.com/p/toy/-/A-1,1,Target,Toy',
    'https://www.target.com/p/toy/-/A-1,2,Target again,Toy',
    'not a url,3,Broken,x',
    'javascript:alert(1),4,Script,x',
    'https://shop.example.com/item?id=5,,"Shop, Inc",x',
  ].join('\n')
);
assert.deepEqual(
  targets.map(target => [target.rank, target.retailer, target.url]),
  [
    [1, 'Target', 'https://www.target.com/p/toy/-/A-1'],
    [5, 'Shop, Inc', 'https://shop.example.com/item?id=5'],
  ],
  'a missing rank falls back to the row number'
);
assert.deepEqual(skipped, ['line 3: duplicate URL', 'line 4: not a URL', 'line 5: not an http(s) URL']);
assert.throws(() => capture.readTargets('retailer,url\nA,https://a.com/p'), /needs a "rank" column/);

// Files are numbered by rank and named by host.
assert.equal(
  capture.shotPath('/shots', 'iphone', { rank: 7, url: 'https://www.target.com/p/x' }),
  path.join('/shots', 'iphone', '007-target.com.png')
);

// Verdicts: network failure, HTTP error, bot wall, gone product, empty page, then ok.
const page = { status: 200, title: 'Plush Reindeer', text: 'x'.repeat(300) };
assert.equal(capture.pageVerdict({ errorText: 'net::ERR_NAME_NOT_RESOLVED' }).status, 'failed');
assert.deepEqual(capture.pageVerdict({ ...page, status: 403 }), { status: 'blocked', detail: 'HTTP 403' });
assert.equal(capture.pageVerdict({ ...page, title: 'Access Denied' }).status, 'blocked');
assert.equal(capture.pageVerdict({ ...page, text: 'Press & Hold to confirm you are a human' }).status, 'blocked');
assert.equal(
  capture.pageVerdict({ ...page, text: 'LEGO Classic '.repeat(400) + 'Robot or human?', overlay: 'Robot or human? Activate and hold' })
    .status,
  'blocked',
  'a captcha modal over a rendered product page'
);
assert.equal(capture.pageVerdict({ ...page, overlay: ' captcha' }).status, 'blocked');
assert.equal(
  capture.pageVerdict({ ...page, text: "We've noticed some unusual activity. " + page.text }).status,
  'blocked',
  'Nordstrom'
);
assert.deepEqual(
  capture.pageVerdict({ ...page, requested: 'https://shop.com/products/gone', landed: 'https://shop.com/' }),
  { status: 'check', detail: 'redirected to the home page' }
);
assert.equal(
  capture.pageVerdict({ ...page, requested: 'https://shop.com/', landed: 'https://shop.com/' }).status,
  'ok',
  'a home page that was asked for is fine'
);
assert.equal(
  capture.pageVerdict({ ...page, text: 'Sorry, this item is no longer available. ' + page.text }).status,
  'check'
);
assert.deepEqual(capture.pageVerdict({ ...page, text: 'Loading' }), {
  status: 'check',
  detail: 'almost no text on the page',
});
assert.deepEqual(capture.pageVerdict(page), { status: 'ok', detail: '' });

// Re-runs: a kept file keeps its blocked/failed/check verdict from the last report.
const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-report-'));
const reportFile = path.join(reportDir, 'capture-report.csv');
fs.writeFileSync(
  reportFile,
  'rank,retailer,device,status,detail,file,url\n1,A,iphone,blocked,HTTP 403,/s/iphone/a.png,https://a.com/p\n2,B,iphone,ok,,/s/iphone/b.png,https://b.com/p\n'
);
const earlier = capture.previousVerdicts(reportFile);
assert.deepEqual(capture.keptVerdict(earlier.get('/s/iphone/a.png')), { status: 'blocked', detail: 'HTTP 403' });
assert.deepEqual(capture.keptVerdict(earlier.get('/s/iphone/b.png')), { status: 'kept', detail: 'already captured' });
assert.deepEqual(capture.keptVerdict(undefined), { status: 'kept', detail: 'already captured' });
assert.equal(capture.previousVerdicts(path.join(reportDir, 'none.csv')).size, 0);
assert.equal(earlier.get('/s/iphone/a.png').row[1], 'A', 'the whole row is kept, to carry into the next report');
fs.rmSync(reportDir, { recursive: true, force: true });

// Options: output defaults to the CSV's folder and is refused inside the repo.
const repo = path.resolve(__dirname, '..');
const outside = path.join(path.dirname(repo), 'ranker-shots-test');
const options = capture.parseArgs([path.join(outside, 'retailers.csv'), '--only', 'iphone', '--limit', '5']);
assert.equal(options.out, outside);
assert.equal(options.only, 'iphone');
assert.equal(options.limit, 5);
assert.throws(() => capture.parseArgs([path.join(repo, 'retailers.csv')]), /never go inside the repo/);
assert.throws(
  () => capture.parseArgs([path.join(outside, 'r.csv'), '--out', path.join(repo, 'tools')]),
  /inside the repo/
);
assert.throws(() => capture.parseArgs([path.join(outside, 'r.csv'), '--only', 'android']), /desktop or iphone/);
assert.throws(() => capture.parseArgs([path.join(outside, 'r.csv'), '--limit', '0']), /positive/);
assert.throws(() => capture.parseArgs(['--force']), /CSV path/);

// The iPhone 17 Pro shape: 402×874 points at 3×, as a mobile device.
assert.deepEqual(
  [capture.DEVICES.iphone.width, capture.DEVICES.iphone.height, capture.DEVICES.iphone.deviceScaleFactor],
  [402, 874, 3]
);
assert.equal(capture.DEVICES.iphone.mobile, true);

console.log(
  'Passed screenshot capture: CSV reading, file names, page verdicts, options and the outside-the-repo rule.'
);

// Timeouts: a stuck capture becomes a failure instead of hanging the run.
(async () => {
  assert.equal(await capture.withTimeout(Promise.resolve('shot'), 50, 'slow'), 'shot');
  await assert.rejects(capture.withTimeout(new Promise(() => {}), 20, 'timed out after 0.02 s'), /timed out/);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
