const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const elements = new Map();
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      value: '',
      innerHTML: '',
      dataset: {},
      focus() {},
      classList: (() => {
        const set = new Set();
        return {
          add: c => set.add(c),
          remove: c => set.delete(c),
          contains: c => set.has(c),
          toggle: (c, force) => ((force ?? !set.has(c)) ? set.add(c) : set.delete(c)),
        };
      })(),
      addEventListener() {},
      setAttribute(name, value) {
        (this.attrs ??= {})[name] = value;
      },
      removeAttribute() {},
      replaceChildren() {
        this.innerHTML = '';
      },
      querySelector() {
        return {};
      },
      querySelectorAll() {
        return [];
      },
      close() {},
    });
  }
  return elements.get(id);
}
const storage = new Map([['santas-workshop-v1', '{"gifts":["old private data"]}']]);
const readKeys = [];
let callback;
let account;
let rows = [];
let created = 0;
const copied = [];
const driveCalls = [];
const driveConsents = [];
let driveFailure = null;
let driveGranted = true;
let driveAccount = 'alice';
// Workbook search at sign-in: Drive files per account, and column A of each candidate ('error' = no SantaWorkshop tab).
const driveFiles = {};
const driveSearches = [];
let searchFailure = null;
const workbookColumns = {};
const goneWorkbooks = new Set();
const replaced = [];
let productOk = true;
let productResponse = {
  name: 'Fetched toy',
  store: 'Target',
  price: 19.99,
  currency: 'USD',
  imageUrl: 'https://target.scene7.com/toy.jpg',
  url: 'https://www.target.com/p/toy/-/A-123',
};
// Tesseract.js stand-in: `ocrText` is what the screenshot "reads" as; `ocrGate` holds a read open.
let ocrText = '';
let ocrGate = null;
let ocrWorkers = 0;
let ocrLoadFails = false;
// Private workbooks (people only you see): id → rows; `${account}:${sharedId}` → id; Drive searches for them.
const tokenRequests = [];
const privateBooks = {};
const privateLinks = {};
const privateSearches = [];
let privateSearchFailure = null;
let clipboardItems = [];
let clipboardError = null;
const warnings = [];
const infos = [];
const docListeners = {};
const ocrCalls = [];
const ocrSettings = [];
let ocrLineHeight = 40;
const context = vm.createContext({
  console: { ...console, warn: (...args) => warnings.push(args), info: (...args) => infos.push(args) },
  Tesseract: {
    async createWorker(lang) {
      assert.equal(lang, 'eng');
      if (ocrLoadFails) {
        ocrLoadFails = false;
        throw Error('Couldn’t load the text reader. Check your connection and try again.');
      }
      ocrWorkers++;
      return {
        async setParameters(parameters) {
          ocrSettings.push({ ...parameters, readsBefore: ocrCalls.length });
        },
        async recognize(image) {
          ocrCalls.push(image);
          if (ocrGate) await ocrGate;
          return {
            data: { text: ocrText, blocks: [{ paragraphs: [{ lines: [{ bbox: { y0: 0, y1: ocrLineHeight } }] }] }] },
          };
        },
      };
    },
  },
  URL,
  URLSearchParams,
  Intl,
  Date,
  AbortController,
  setTimeout() {},
  clearTimeout() {},
  // Reads the fake form's fields the way the browser's FormData reads inputs.
  FormData: class {
    constructor(form) {
      this.entries = Object.entries(form.elements).map(([k, v]) => [k, String(v.value)]);
    }
    [Symbol.iterator]() {
      return this.entries[Symbol.iterator]();
    }
    getAll(key) {
      return this.entries.filter(([k]) => k === key).map(([, v]) => v);
    }
  },
  crypto: require('node:crypto').webcrypto,
  document: {
    getElementById: element,
    querySelectorAll() {
      return [];
    },
    // Several files can listen for one event; the test calls them all.
    addEventListener(type, fn) {
      const earlier = docListeners[type];
      docListeners[type] = earlier ? (...args) => (earlier(...args), fn(...args)) : fn;
    },
  },
  localStorage: {
    getItem(key) {
      readKeys.push(key);
      return storage.get(key);
    },
    setItem(key, value) {
      storage.set(key, value);
    },
    removeItem(key) {
      storage.delete(key);
    },
  },
  window: { addEventListener() {} },
  location: { origin: 'https://jc214809.github.io', pathname: '/santas-workshop/', search: '' },
  history: {
    replaceState(state, title, url) {
      replaced.push(url);
    },
  },
  navigator: {
    clipboard: {
      // The Paste screenshot button's clipboard: `clipboardItems` (or `clipboardError`) is what read() gives.
      read: async () => {
        if (clipboardError) throw clipboardError;
        return clipboardItems;
      },
      writeText: async text => {
        copied.push(text);
      },
    },
  },
  fetch: async (url, options) => {
    // Google Drive sharing from "Add editor": the sign-in token, or the separate on-demand Drive token.
    if (options?.headers?.Authorization === 'Bearer drive-token' || url.includes('/permissions')) {
      const parsed = new URL(url);
      if (parsed.hostname === 'openidconnect.googleapis.com')
        return { ok: true, json: async () => ({ sub: driveAccount }) };
      driveCalls.push({
        token: options.headers.Authorization,
        method: options.method || 'GET',
        path: parsed.pathname,
        query: Object.fromEntries(parsed.searchParams),
        body: options.body && JSON.parse(options.body),
      });
      if (driveFailure)
        return { ok: false, status: driveFailure.status, json: async () => ({ error: driveFailure.error }) };
      if (options.method === 'POST') return { ok: true, status: 200, json: async () => ({ id: 'p2', role: 'writer' }) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          permissions: [
            { type: 'user', role: 'writer', emailAddress: 'wife@example.com' },
            { type: 'user', role: 'owner', emailAddress: 'alice@example.com', displayName: 'Alice <b>' },
          ],
        }),
      };
    }
    if (url.startsWith('https://santas-workshop-product-api.')) {
      // The app sends the cleaned link (tracking such as ref= removed).
      assert.equal(new URL(url).searchParams.get('url'), 'https://www.target.com/p/toy/-/A-123');
      return { ok: productOk, json: async () => productResponse };
    }
    assert.equal(options.headers.Authorization, 'Bearer account-token');
    const parsed = new URL(url);
    let data;
    const workbook = parsed.pathname.split('/')[3];
    if (parsed.hostname === 'openidconnect.googleapis.com') data = { sub: account };
    else if (parsed.pathname === '/drive/v3/files' && options.method === 'POST') {
      // Creating the private workbook: an untitled spreadsheet tagged with the shared workbook's ID.
      const body = JSON.parse(options.body);
      const id = `private-book-${account}-${Object.keys(privateBooks).length + 1}`;
      privateLinks[`${account}:${body.appProperties.santasWorkshopPrivateFor}`] = id;
      privateBooks[id] = [];
      data = { id, created: body };
      driveCalls.push({ method: 'POST', path: parsed.pathname, body });
    } else if (parsed.pathname === '/drive/v3/files' && /appProperties/.test(parsed.searchParams.get('q'))) {
      const q = parsed.searchParams.get('q');
      privateSearches.push({ account, q });
      if (privateSearchFailure)
        return { ok: false, status: 500, json: async () => ({ error: { message: 'Backend Error' } }) };
      const id = privateLinks[`${account}:${q.match(/value='([^']+)'/)[1]}`];
      data = { files: id ? [{ id }] : [] };
    } else if (workbook?.startsWith('private-book-')) {
      const book = workbook.split(':')[0];
      if (parsed.pathname.includes('/values/')) data = { values: privateBooks[book] };
      else if (parsed.pathname.endsWith(':batchUpdate')) {
        const { updateCells, addSheet } = JSON.parse(options.body).requests.at(-1);
        // A new private workbook gets its SantaWorkshop tab first.
        if (addSheet)
          return { ok: true, json: async () => ({ replies: [{ addSheet: { properties: { sheetId: 7 } } }] }) };
        privateBooks[book] = updateCells.rows
          .map(row => row.values.map(cell => cell.userEnteredValue.stringValue))
          .filter(row => row.some(Boolean));
        data = {};
      } else
        data = { sheets: [{ properties: { title: 'SantaWorkshop', sheetId: 7, gridProperties: { rowCount: 1000 } } }] };
    } else if (goneWorkbooks.has(workbook))
      return { ok: false, status: 404, json: async () => ({ error: { message: 'Requested entity was not found.' } }) };
    else if (parsed.pathname === '/drive/v3/files') {
      driveSearches.push({ account, ...Object.fromEntries(parsed.searchParams) });
      if (searchFailure) return { ok: false, status: 403, json: async () => ({ error: searchFailure }) };
      data = { files: driveFiles[account] || [] };
    } else if (parsed.pathname.includes('/values/') && workbook in workbookColumns) {
      if (workbookColumns[workbook] === 'error')
        return { ok: false, status: 400, json: async () => ({ error: { message: 'Unable to parse range' } }) };
      if (workbookColumns[workbook] === 'down')
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: { message: 'The service is currently unavailable.' } }),
        };
      data = { values: workbookColumns[workbook] };
    } else if (parsed.pathname === '/v4/spreadsheets') {
      created++;
      data = { spreadsheetId: 'new-workbook-for-account-' + account };
    } else if (parsed.pathname.includes('/values/')) {
      data = { values: parsed.pathname.includes('old-workbook-for-alice') ? rows : [] };
    } else if (parsed.pathname.endsWith(':batchUpdate')) {
      const { updateCells } = JSON.parse(options.body).requests.at(-1);
      rows = updateCells.rows.map(row => row.values.map(cell => cell.userEnteredValue.stringValue));
      data = {};
    } else {
      data = { sheets: [{ properties: { title: 'SantaWorkshop', sheetId: 1, gridProperties: { rowCount: 1000 } } }] };
    }
    return { ok: true, json: async () => data };
  },
});
context.window.google = context.google = {
  accounts: {
    oauth2: {
      initTokenClient(config) {
        // The Drive scope is a separate, on-demand consent; answer it straight away.
        if (config.scope === 'https://www.googleapis.com/auth/drive.file')
          return {
            requestAccessToken(options) {
              driveConsents.push(options);
              config.callback(
                driveGranted
                  ? { access_token: 'drive-token', expires_in: 3600, scope: config.scope }
                  : { error: 'access_denied' }
              );
            },
          };
        callback = config.callback;
        return {
          requestAccessToken(options) {
            tokenRequests.push(options || {});
          },
        };
      },
      hasGrantedAllScopes: (result, scope) => (result.scope || '').split(' ').includes(scope),
    },
  },
};
// Load the app's scripts the way the page does: the src/ files in index.html's order, sharing one global scope.
const scripts = [
  ...fs.readFileSync(__dirname + '/index.html', 'utf8').matchAll(/<script src="(src\/[^"]+)" defer><\/script>/g),
].map(m => m[1]);
assert.ok(scripts.length > 5, 'index.html lists the src/ scripts');
for (const file of scripts)
  vm.runInContext(fs.readFileSync(__dirname + '/' + file, 'utf8'), context, { filename: file });
vm.runInContext(
  '\n globalThis.test={icon,openDialog,validate,emptyList,totals,validURL,esc,saveToSheet,openEditor,fetchProductDetails,finishChoices,parseScreenshotText,screenshotOptions,readScreenshot,findPhotoBox,validImage,showWay,cleanProductURL,readInvite,addEditor,setView:v=>{view=v;render()},currentView:()=>view,forgetDrive:()=>{session.drive=null},forgetOcr:()=>{ocrWorker=null},christmasCountdown,ringColor,advanceStatus,saveStatuses,priceText,giftHTML,sortGifts,budgetBar,saveEditor,onEditorInput,showFieldError,clearFieldError,pasteScreenshot,showLookupFields,overviewBar,mergeLists,autoSignIn,currentState:()=>state,currentSession:()=>session};',
  context
);

// A synthetic order-details page: grey page, white bordered card, an 80×80 photo at (40,60) whose top 20px is a pale
// wall and the rest colourful, title lines starting 4px to its right (sharing a tile with the photo edge), and a divider below. No real screenshot is used.
function orderPagePixels(titleWidth = 240) {
  const W = 400,
    H = 220,
    data = new Uint8ClampedArray(W * H * 4);
  const paint = (x0, y0, w, h, colour) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set(colour(x, y), (y * W + x) * 4);
  };
  paint(0, 0, W, H, () => [236, 238, 236, 255]);
  paint(20, 30, 360, 170, () => [255, 255, 255, 255]);
  for (const [x, y, w, h] of [
    [20, 30, 360, 1],
    [20, 199, 360, 1],
    [20, 30, 1, 170],
    [379, 30, 1, 170],
  ])
    paint(x, y, w, h, () => [200, 200, 200, 255]);
  paint(40, 60, 80, 20, (x, y) => {
    const v = 236 + ((x * 7 + y * 3) % 9);
    return [v, v, v - 4, 255];
  });
  paint(40, 80, 80, 60, (x, y) => [(x * 37) % 256, (y * 53) % 256, ((x + y) * 29) % 256, 255]);
  for (let y = 62; y < 140; y += 12) paint(124, y, titleWidth, 5, () => [30, 30, 30, 255]);
  paint(30, 160, 340, 1, () => [210, 210, 210, 255]);
  return { data, width: W, height: H };
}
const SIGN_IN_SCOPES = 'openid https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file';
function startSignIn(id, sheet = '', scope = SIGN_IN_SCOPES) {
  account = id;
  element('sheet-id').value = sheet;
  element('settings-form').onsubmit({ preventDefault() {} });
  return callback({ access_token: 'account-token', expires_in: 3600, scope });
}
async function signIn(id, sheet = '') {
  await startSignIn(id, sheet);
}
// Waits for the sign-in dialog to offer a workbook choice.
async function choicesShown() {
  for (let i = 0; i < 50 && element('workbook-choices').hidden !== false; i++)
    await new Promise(resolve => setImmediate(resolve));
  assert.equal(element('workbook-choices').hidden, false);
}

(async () => {
  assert.equal(element('workspace').hidden, true);

  // Every icon the page links to exists (header logo, favicons, Apple touch icon).
  const html = fs.readFileSync(__dirname + '/index.html', 'utf8');
  // Elements render() writes to must exist in the page (the fake DOM here would invent them).
  for (const id of ['add-link-label', 'stats', 'spending-summary', 'status-chips', 'account-toggle', 'person-field', 'person-select', 'sort-select', 'sync-now', 'share-list']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /name="viewport" content="[^"]*viewport-fit=cover/, 'viewport-fit=cover so env(safe-area-inset-*) works on iPhone');
  const icons = [
    ...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g),
    ...html.matchAll(/<img class="brand-icon" src="([^"]+)"/g),
  ].map(m => m[1]);
  assert.equal(icons.length, 4);
  for (const icon of icons) assert.ok(fs.existsSync(__dirname + '/' + icon), `missing ${icon}`);
  const { validate, emptyList, totals, validURL, esc, saveToSheet } = context.test;
  const list = emptyList();
  list.gifts.push({
    id: 'gift',
    name: 'A private test gift',
    recipientId: null,
    status: 'Purchased',
    store: '',
    paid: null,
    target: null,
    url: '',
    notes: '',
    icon: '🎁',
  });
  assert.equal(totals(validate(list).gifts).unknown, 1);
  list.gifts[0].paid = 0;
  assert.equal(totals(validate(list).gifts).unknown, 0);
  assert.equal(validURL('javascript:alert(1)'), '');
  assert.equal(esc('<script>'), '&lt;script&gt;');
  assert.throws(() => validate({ version: 2 }));

  // Product links lose tracking, affiliate and cashback parameters but keep what identifies the product.
  const clean = context.test.cleanProductURL;
  assert.equal(
    clean(
      'https://www.samsclub.com/ip/ninja-slushi-professional-frozen-drink-maker-5-preset-programs/17774305385?pid=aff_rak&siteID=AysPbYF8vuM-nsAvPRg6ruPrRsLEbty2IA&ranMID=38733&ranEAID=AysPbYF8vuM&ranSiteID=AysPbYF8vuM-nsAvPRg6ruPrRsLEbty2IA&pubNAME=Rakuten+Rewards'
    ),
    'https://www.samsclub.com/ip/ninja-slushi-professional-frozen-drink-maker-5-preset-programs/17774305385'
  );
  assert.equal(
    clean('https://www.amazon.com/Beats-Solo-4/dp/b0dqbrq7h8/ref=sr_1_3?crid=X&keywords=beats&tag=someone-20&th=1'),
    'https://www.amazon.com/dp/B0DQBRQ7H8'
  );
  assert.equal(
    clean('https://www.amazon.com/gp/product/B0D1XD1ZV3?psc=1&linkCode=ll1&tag=x-20'),
    'https://www.amazon.com/dp/B0D1XD1ZV3'
  );
  // A phone share can paste words around the link; the link is pulled out. Amazon short links pass through
  // unchanged (the Worker follows them to the product page).
  assert.equal(
    clean('Check out this item on Amazon https://a.co/d/0aBcDeF1 '),
    'https://a.co/d/0aBcDeF1'
  );
  assert.equal(
    clean('Apple AirPods Pro 2\nhttps://www.amazon.com/dp/B0D1XD1ZV3?ref=x'),
    'https://www.amazon.com/dp/B0D1XD1ZV3'
  );
  assert.equal(clean('no link here'), '');
  assert.equal(clean('javascript:alert(1) https://a.co/d/x'), 'https://a.co/d/x');
  assert.equal(
    clean('https://www.target.com/p/toy/-/A-93342491?preselect=93342490&clkid=abc&lnk=snippet#lnk=sametab'),
    'https://www.target.com/p/toy/-/A-93342491?preselect=93342490#lnk=sametab'
  );
  assert.equal(
    clean('https://www.walmart.com/ip/slushi/9421461204?athbdg=L1600&wmlspartner=x'),
    'https://www.walmart.com/ip/slushi/9421461204'
  );
  assert.equal(
    clean('https://www.ulta.com/p/primer-pimprod2030073?sku=2591795&utm_source=email&utm_medium=x&gclid=1&fbclid=2'),
    'https://www.ulta.com/p/primer-pimprod2030073?sku=2591795'
  );
  // Shopify search and recommendation tracking (_pos, _psq, _psid, _ss, _sid, _fid) goes; the variant stays.
  assert.equal(
    clean('https://frostbuddy.com/products/to-go-buddy-emerald-glitz-1?_pos=2&_psq=em&_psid=c17a4f96d&_ss=e'),
    'https://frostbuddy.com/products/to-go-buddy-emerald-glitz-1'
  );
  assert.equal(
    clean('https://frostbuddy.com/products/to-go-buddy?variant=48245120401563&_pos=1&_sid=ab12&_fid=cd34&_ss=r'),
    'https://frostbuddy.com/products/to-go-buddy?variant=48245120401563'
  );
  assert.equal(
    clean(
      'https://shop.tiktok.com/us/pdp/zila-top/1732500518270439586?source=product_detail&enter_method=url_semantic_301'
    ),
    'https://shop.tiktok.com/us/pdp/zila-top/1732500518270439586'
  );
  assert.equal(
    clean('https://www.tiktok.com/view/product/1732500518270439586?u_code=abc&share_app_id=1233'),
    'https://www.tiktok.com/view/product/1732500518270439586'
  );
  assert.equal(
    clean('https://shop.example.com/item?pid=12345&color=red'),
    'https://shop.example.com/item?pid=12345&color=red'
  );
  assert.equal(clean('https://shop.example.com/item?pid=12345&ranMID=1&siteID=x'), 'https://shop.example.com/item');
  assert.equal(
    clean(
      'https://click.linksynergy.com/deeplink?id=abc&mid=38733&murl=' +
        encodeURIComponent('https://www.samsclub.com/ip/x/17774305385?pid=aff_rak')
    ),
    'https://www.samsclub.com/ip/x/17774305385'
  );
  assert.equal(
    clean(
      'https://goto.target.com/c/1/2/3?u=' + encodeURIComponent('https://www.target.com/p/x/-/A-1?afid=y') + '&subId1=z'
    ),
    'https://www.target.com/p/x/-/A-1'
  );
  assert.equal(
    clean('https://click.linksynergy.com/deeplink?murl=javascript%3Aalert(1)'),
    'https://click.linksynergy.com/deeplink?murl=javascript%3Aalert(1)'
  );
  assert.equal(clean('javascript:alert(1)'), '');
  assert.equal(clean('not a url'), '');

  // Old rows with a single recipientId load as a recipientIds list; unknown or duplicate recipients are handled.
  const legacy = emptyList();
  legacy.recipients.push({ id: 'mom', name: 'Mom', budget: 100 }, { id: 'dad', name: 'Dad', budget: null });
  legacy.gifts.push(
    {
      id: 'g1',
      name: 'Scarf',
      recipientId: 'mom',
      status: 'Searching',
      store: '',
      paid: null,
      target: null,
      url: '',
      notes: '',
      icon: '🎁',
    },
    {
      id: 'g2',
      name: 'Idea',
      recipientId: null,
      status: 'Searching',
      store: '',
      paid: null,
      target: null,
      url: '',
      notes: '',
      icon: '🎁',
    },
    {
      id: 'g3',
      name: 'Puzzle',
      recipientIds: ['mom', 'dad', 'mom'],
      status: 'Searching',
      store: '',
      paid: null,
      target: null,
      url: '',
      notes: '',
      icon: '🎁',
    }
  );
  const migrated = validate(legacy);
  assert.equal(
    JSON.stringify(migrated.gifts.map(g => [g.recipientIds, 'recipientId' in g])),
    JSON.stringify([
      [['mom'], false],
      [[], false],
      [['mom', 'dad'], false],
    ])
  );
  legacy.gifts[2].recipientIds = ['mom', 'grandpa'];
  assert.throws(() => validate(legacy), /unknown recipient/);

  await signIn('alice', 'old-workbook-for-alice');
  assert.equal(element('workspace').hidden, false);
  // A new list starts by asking for people.
  assert.match(element('cards').innerHTML, /<h3>Add the people you’re shopping for<\/h3>[^]*data-add-person/);
  assert.equal(element('account-actions').hidden, false);
  assert.equal(await saveToSheet(list, 'Saved'), true);
  assert.match(element('cards').innerHTML, /A private test gift/);
  assert.match(element('cards').innerHTML, /<h3>Up for grabs<\/h3>/);
  assert.equal(element('spending-summary').hidden, true); // no recipients yet
  assert.doesNotMatch(element('cards').innerHTML, /Unassigned ideas/);

  // A bought gift shows only what was paid; a gift still being searched for shows its target.
  const row = {
    id: 'r',
    name: 'Robot',
    recipientIds: [],
    status: 'Purchased',
    store: 'Target',
    paid: 68,
    target: 75,
    url: '',
    notes: '',
    icon: '🎁',
  };
  assert.equal(context.test.priceText(row), 'Paid $68.00');
  assert.equal(context.test.priceText({ ...row, status: 'Searching', paid: null, target: 149 }), 'Target $149.00');
  // The store name in the meta line is the link; there's no separate store link beside the pill.
  const linked = context.test.giftHTML({ ...row, url: 'https://www.target.com/p/robot' });
  assert.match(
    linked,
    /<p class="gift-meta">[^]*<a class="store-link" href="https:\/\/www\.target\.com\/p\/robot" target="_blank" rel="noopener noreferrer" aria-label="Open Robot on Target">Target<\/a><\/p>/
  );
  assert.match(linked, /<span class="gift-actions"><button class="pill pill-purchased"[^>]*>Purchased<\/button><\/span>/);
  assert.doesNotMatch(context.test.giftHTML({ ...row, url: 'javascript:alert(1)' }), /<a /);
  assert.match(context.test.giftHTML(row), /<p class="gift-meta">Target<\/p>/);

  // A shared gift shows under each person, splits its price across their budgets, and counts once overall.
  const shared = JSON.parse(JSON.stringify(list));
  shared.recipients.push({ id: 'mom', name: 'Mom', budget: 100 }, { id: 'dad', name: 'Dad', budget: 80 });
  shared.gifts.push({
    id: 'tv',
    name: 'Shared TV',
    recipientIds: ['mom', 'dad'],
    status: 'Purchased',
    store: '',
    paid: 120,
    target: null,
    url: '',
    notes: '',
    icon: '🎁',
  });
  shared.gifts.push({
    id: 'lego',
    name: 'Shared Lego',
    recipientIds: ['mom', 'dad'],
    status: 'Searching',
    store: '',
    paid: null,
    target: 90,
    url: '',
    notes: '',
    icon: '🎁',
  });
  assert.equal(await saveToSheet(shared, 'Saved'), true);
  const cards = element('cards').innerHTML;
  const section = name => cards.split('<section').find(part => part.includes(`<h3>${name}</h3>`));
  assert.match(section('Mom'), /Shared TV/);
  assert.match(section('Mom'), /aria-label="Shared with Dad, split 2 ways"><span class="share-chip" title="Dad">D<\/span>/);
  assert.match(section('Dad'), /title="Mom">M<\/span>/);
  // The footer is just "+ Add gift" while nobody is over budget: the header's bar shows spend against budget.
  for (const name of ['Mom', 'Dad'])
    assert.match(section(name), /<div class="recipient-foot"><span class="foot-warning"><\/span><button data-add-for=/);
  assert.doesNotMatch(cards, /known spend|remaining/);
  // Each person's card leads with their share of a shared gift, with the full price beneath.
  for (const name of ['Mom', 'Dad'])
    assert.match(section(name), /\$60\.00 share<small class="price-full">of \$120\.00 paid<\/small>/);
  assert.match(section('Mom'), /\$45\.00 share<small class="price-full">of \$90\.00 target<\/small>/);
  assert.doesNotMatch(section('Up for grabs'), /price-full/);
  // Rows: one per gift, the whole row opens the editor, and the status pill has its own colour class.
  assert.match(section('Mom'), /<article class="gift-row" tabindex="0" data-edit="tv" data-personal="false"/);
  assert.match(section('Mom'), /class="pill pill-purchased" data-status="tv"/);
  assert.match(section('Mom'), /class="pill pill-searching" data-status="lego"/);
  assert.match(section('Mom'), /<small>\$60 \/ \$100<\/small>/);
  assert.match(section('Mom'), /<small>2 Gifts · 1 Bought<\/small>/);
  // Over budget (or with paid prices missing) the footer says so.
  const over = JSON.parse(JSON.stringify(shared));
  over.recipients.find(person => person.id === 'dad').budget = 50;
  const tv = over.gifts.find(gift => gift.id === 'tv');
  over.gifts.push({ ...tv, id: 'mystery', name: 'Mystery', recipientIds: ['dad'], paid: null });
  assert.equal(await saveToSheet(over, 'Saved'), true);
  const overSection = name =>
    element('cards')
      .innerHTML.split('<section')
      .find(part => part.includes(`<h3>${name}</h3>`));
  assert.match(
    overSection('Dad'),
    /class="foot-warning"><span class="alert-chip alert-danger"><svg[^]*?<\/svg> \$10\.00 over budget<\/span><span class="alert-chip alert-warning"><svg[^]*?<\/svg> 1 price unknown<\/span><\/span>/
  );
  assert.match(overSection('Mom'), /class="foot-warning"><\/span>/);
  // The header bar: white well under budget, gold within $10 either side, red beyond that.
  const { budgetBar } = context.test;
  const person = { id: 'p', budget: 100 };
  const tone = spent => budgetBar(person, spent).match(/class="budget-bar ?([a-z]*)"/)[1];
  assert.equal(tone(89.99), '');
  assert.equal(tone(90), 'near');
  assert.equal(tone(110), 'near');
  assert.equal(tone(110.01), 'over');
  assert.match(budgetBar(person, 120), /aria-label="\$120\.00 of \$100\.00 budget, over budget"/);
  assert.match(budgetBar(person, 95), /aria-label="\$95\.00 of \$100\.00 budget, close to budget"/);
  assert.equal(budgetBar({ id: 'p', budget: null }, 50), '');
  assert.match(overSection('Dad'), /class="budget-bar near"/);
  assert.equal(await saveToSheet(shared, 'Saved'), true);
  element('editor').showModal = function () {
    this.open = true;
  };
  const target = (attr, dataset) => ({ target: { closest: () => ({ hasAttribute: name => name === attr, dataset }) } });
  const rowTarget = { hasAttribute: name => name === 'data-edit', dataset: { edit: 'tv', personal: 'false' } };
  element('cards').onclick({ target: { closest: () => rowTarget } });
  assert.equal(element('editor').open, true);
  // Enter opens a focused row; other keys and links do not.
  element('editor').open = false;
  let prevented = 0;
  const key = name => ({ target: rowTarget, key: name, preventDefault: () => prevented++ });
  element('cards').onkeydown(key('a'));
  element('cards').onclick({ target: { closest: () => ({ tagName: 'A', hasAttribute: () => true }) } });
  assert.equal(element('editor').open, false);
  element('cards').onkeydown(key('Enter'));
  assert.equal(element('editor').open, true);
  assert.equal(prevented, 1);
  element('editor').open = false;
  // The pill changes the list at once and saves in the background. Quick clicks (one gift or several) go out as one
  // save, which reads the Sheet once (its rows; the tab's properties are known) and writes once.
  const { advanceStatus, saveStatuses } = context.test;
  const giftStatus = id => context.test.currentState().gifts.find(gift => gift.id === id).status;
  const realFetch = context.fetch;
  const sheetCalls = [];
  context.fetch = (url, options = {}) => {
    if (url.startsWith('https://sheets.googleapis.com/'))
      sheetCalls.push(url.includes('/values/') ? 'read rows' : url.includes(':batchUpdate') ? 'write' : 'read tab');
    return realFetch(url, options);
  };
  assert.equal(advanceStatus('lego', false), true);
  assert.match(element('cards').innerHTML, /pill-purchased" data-status="lego"/);
  assert.equal(element('storage-state').textContent, 'Saving…');
  assert.equal(advanceStatus('lego', false), true);
  // Delivered comes before Wrapped: gifts arrive, then get wrapped.
  assert.match(element('cards').innerHTML, /pill-delivered" data-status="lego"[^>]*title="Mark wrapped"/);
  assert.equal(advanceStatus('tv', false), true);
  assert.deepEqual(sheetCalls, []); // nothing sent until the clicks stop
  assert.equal(await saveStatuses(), true);
  assert.deepEqual(sheetCalls, ['read rows', 'write']);
  assert.equal(element('notice').textContent, 'Updated the status of 2 gifts.');
  assert.equal(element('storage-state').textContent, '✓ Saved');
  assert.equal(giftStatus('lego'), 'Delivered');
  assert.equal(giftStatus('tv'), 'Delivered');
  assert.equal(await saveStatuses(), true); // nothing queued: no request
  assert.deepEqual(sheetCalls, ['read rows', 'write']);
  // A failed save puts every unsaved status back (here the Sheet changed elsewhere).
  const revision = rows[0][1];
  advanceStatus('lego', false);
  advanceStatus('tv', false);
  rows[0][1] = 'edited-elsewhere';
  assert.equal(await saveStatuses(), false);
  assert.equal(giftStatus('lego'), 'Delivered');
  assert.equal(giftStatus('tv'), 'Delivered');
  assert.match(element('cards').innerHTML, /pill-delivered" data-status="lego"/);
  assert.equal(element('storage-state').textContent, 'Changed elsewhere');
  rows[0][1] = revision;
  await element('sync-now').onclick();
  // A click while a save is in flight stays on the list and goes out next: here when the tab is hidden.
  sheetCalls.length = 0;
  advanceStatus('lego', false);
  const inFlight = saveStatuses();
  advanceStatus('tv', false);
  assert.equal(await saveStatuses(), false); // waits for the save in flight
  assert.equal(await inFlight, true);
  assert.equal(element('notice').textContent, 'Marked wrapped.');
  assert.equal(giftStatus('tv'), 'Wrapped');
  assert.equal(element('storage-state').textContent, 'Saving…');
  context.document.visibilityState = 'hidden';
  docListeners.visibilitychange();
  await new Promise(resolve => setImmediate(resolve));
  delete context.document.visibilityState;
  assert.deepEqual(sheetCalls, ['read rows', 'write', 'read rows', 'write']);
  assert.equal(element('storage-state').textContent, '✓ Saved');
  assert.match(element('cards').innerHTML, /<span class="pill pill-wrapped">Wrapped<\/span>/);
  // If the remembered tab has gone (its rows read fails with 400), the save reads the tab's properties again.
  sheetCalls.length = 0;
  let tabGone = true;
  context.fetch = (url, options = {}) => {
    if (url.includes('/values/') && tabGone) {
      tabGone = false;
      sheetCalls.push('read rows (400)');
      return { ok: false, status: 400, json: async () => ({ error: { message: 'Unable to parse range' } }) };
    }
    if (url.startsWith('https://sheets.googleapis.com/'))
      sheetCalls.push(url.includes('/values/') ? 'read rows' : url.includes(':batchUpdate') ? 'write' : 'read tab');
    return realFetch(url, options);
  };
  assert.equal(await saveToSheet(context.test.currentState(), 'Saved'), true);
  assert.deepEqual(sheetCalls, ['read rows (400)', 'read tab', 'read rows', 'write']);
  context.fetch = realFetch;
  // Wrapped and unknown ids do nothing.
  assert.equal(advanceStatus('lego', false), false);
  assert.equal(advanceStatus('missing', false), false);
  // Folding a person is remembered in localStorage, and broken stored data falls back to everything open.
  element('cards').onclick(target('data-collapse', { collapse: 'mom' }));
  assert.equal(storage.get('santas-workshop-collapsed'), '["mom"]');
  const folded = element('cards').innerHTML.split('<section').find(part => part.includes('<h3>Mom</h3>'));
  assert.match(folded, /aria-expanded="false"/);
  assert.doesNotMatch(folded, /gift-row/);
  element('cards').onclick(target('data-collapse', { collapse: 'mom' }));
  assert.equal(storage.get('santas-workshop-collapsed'), '[]');
  storage.set('santas-workshop-collapsed', 'not json');
  context.test.setView('christmas');
  assert.match(element('cards').innerHTML, /gift-row/);
  storage.delete('santas-workshop-collapsed');
  // Spending: a card per person (their share of shared gifts), most of their budget used first.
  const chart = element('spending-summary');
  const cardOf = name => chart.innerHTML.split('<li').find(part => part.includes(`<h4>${name}</h4>`)) || '';
  assert.equal(chart.hidden, false);
  assert.doesNotMatch(chart.innerHTML, /spend-stat|spent so far/); // the totals live in the overview row
  assert.match(element('stats').innerHTML, /<strong>\$120\.00<\/strong><small>Spent of \$180 budget<\/small>/);
  assert.match(element('stats').innerHTML, /<strong>\$60\.00<\/strong><small>Left to spend<\/small>/);
  assert.match(element('stats').innerHTML, /<strong>\d+ of \d+<\/strong><small>Gifts bought<\/small>/);
  // The overview card: money on top, then a bar for spent against the whole budget, then the counts.
  assert.match(
    element('stats').innerHTML,
    /^<div class="stats-money">[^]*<\/div><div class="stats-bar" role="img" aria-label="67% of budget used"><span style="width:67%"><\/span><\/div><div class="stats-counts">/
  );
  assert.match(
    cardOf('Mom'),
    /conic-gradient\(var\(--success\) 216\.0deg[^]*<span>60%<\/span>[^]*\$60\.00 of \$100<\/p><p>\$40\.00 left/
  );
  assert.match(cardOf('Dad'), /<span>75%<\/span>[^]*\$20\.00 left/);
  assert.ok(chart.innerHTML.indexOf('<h4>Dad</h4>') < chart.innerHTML.indexOf('<h4>Mom</h4>'));
  const overspent = JSON.parse(JSON.stringify(shared));
  overspent.recipients[1].budget = 50;
  overspent.recipients.push({ id: 'kid', name: 'Kid <b>', budget: null });
  assert.equal(await saveToSheet(overspent, 'Saved'), true);
  // Over budget: a full red ring, a red edge, and the amount over in words.
  assert.match(
    cardOf('Dad'),
    /^ class="spend-card over"[^]*conic-gradient\(var\(--danger\) 360\.0deg[^]*<span>120%<\/span>[^]*<p class="spend-over"><svg class="icon"[^]*<\/svg> \$10\.00 over<\/p>/
  );
  assert.match(element('stats').innerHTML, /<strong>\$40\.00<\/strong><small>Left to spend<\/small>/);
  // Someone without a budget still shows their spend, last.
  assert.match(cardOf('Kid &lt;b&gt;'), /<span>—<\/span>[^]*\$0\.00 spent · no budget/);
  assert.ok(chart.innerHTML.indexOf('Kid &lt;b&gt;') > chart.innerHTML.indexOf('<h4>Mom</h4>'));
  // With no budgets at all, the totals and cards still show.
  const noBudgets = JSON.parse(JSON.stringify(shared));
  noBudgets.recipients.forEach(r => {
    r.budget = null;
  });
  assert.equal(await saveToSheet(noBudgets, 'Saved'), true);
  assert.equal(chart.hidden, false);
  assert.match(element('stats').innerHTML, /<strong>—<\/strong><small>Left to spend<\/small>/);
  assert.doesNotMatch(element('stats').innerHTML, /stats-bar/, 'no budgets, no bar');
  // Over the whole budget: the bar fills, turns red, and says so in words.
  assert.equal(
    context.test.overviewBar(200, 150),
    '<div class="stats-bar over" role="img" aria-label="133% of budget used · over budget"><span style="width:100%"></span></div>'
  );
  assert.match(cardOf('Mom'), /\$60\.00 spent · no budget/);
  assert.doesNotMatch(chart.innerHTML, /left<\/p>/);
  // Ring colours: green under 80%, gold from 80 to 100%, red over 100%.
  const ring = context.test.ringColor;
  assert.deepEqual([50, 79.9, 80, 100, 100.1, Infinity].map(ring), [
    'var(--success)',
    'var(--success)',
    'var(--warning)',
    'var(--warning)',
    'var(--danger)',
    'var(--danger)',
  ]);
  // Clicking a person's card filters the list to them and sets the person dropdown; "Everyone" clears it.
  assert.equal(element('person-select').value, '');
  assert.match(element('person-select').innerHTML, /^<option value="" selected>Everyone<\/option><option value="mom">Mom<\/option>/);
  assert.match(element('person-select').innerHTML, /<option value="up-for-grabs">Up for grabs<\/option>$/);
  chart.onclick({ target: { closest: () => ({ dataset: { filterPerson: 'mom' } }) } });
  assert.match(element('cards').innerHTML, /<h3>Mom<\/h3>/);
  assert.doesNotMatch(element('cards').innerHTML, /<h3>Dad<\/h3>|<h3>Up for grabs<\/h3>/);
  assert.equal(element('person-select').value, 'mom');
  element('person-select').value = 'up-for-grabs';
  element('person-select').onchange();
  assert.match(element('cards').innerHTML, /<h3>Up for grabs<\/h3>/);
  assert.doesNotMatch(element('cards').innerHTML, /<h3>Mom<\/h3>/);
  element('person-select').value = '';
  element('person-select').onchange();
  assert.match(element('cards').innerHTML, /<h3>Dad<\/h3>/);
  // Sort reorders gifts inside each section: status puts Searching first; price puts the dearest first.
  const liveSection = name => element('cards').innerHTML.split('<section').find(part => part.includes(`<h3>${name}</h3>`));
  const momRows = () => [...liveSection('Mom').matchAll(/data-edit="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(momRows(), ['tv', 'lego']);
  element('sort-select').value = 'status';
  element('sort-select').onchange();
  assert.deepEqual(momRows(), ['lego', 'tv']);
  // Status sort (still chosen above) follows the status order: Delivered before Wrapped.
  const byStatus = ['Wrapped', 'Delivered', 'Searching', 'Purchased'].map(status => ({ status }));
  const statusOrder = context.test.sortGifts(byStatus).map(gift => gift.status);
  assert.equal(statusOrder.join(), 'Searching,Purchased,Delivered,Wrapped');
  element('sort-select').value = 'price';
  element('sort-select').onchange();
  assert.deepEqual(momRows(), ['tv', 'lego']);
  element('sort-select').value = 'list';
  element('sort-select').onchange();
  // Edit person: "$" inside the budget field, and a summary of their gifts (their share of shared ones).
  context.test.openEditor('recipient', 'mom');
  assert.match(element('fields').innerHTML, /<span class="money"><span aria-hidden="true">\$<\/span><input name="budget"/);
  assert.match(element('fields').innerHTML, /<p class="person-summary">2 gifts · 1 bought · \$60\.00 spent<\/p>/);
  element('editor').open = false;
  // The person dropdown is for the Christmas list only.
  context.test.setView('personal');
  assert.equal(element('person-field').hidden, true);
  context.test.setView('christmas');
  assert.equal(element('person-field').hidden, false);
  assert.match(element('status-chips').innerHTML, /data-status="all" aria-pressed="true">All <span>\d+<\/span>/);
  assert.match(element('status-chips').innerHTML, /"Searching"[^]*"Purchased"[^]*"Delivered"[^]*"Wrapped"/);
  element('status-chips').onclick({ target: { closest: () => ({ dataset: { status: 'Searching' } }) } });
  assert.match(element('status-chips').innerHTML, /data-status="Searching" aria-pressed="true"/);
  assert.doesNotMatch(element('cards').innerHTML, /Shared TV/); // purchased, so hidden by the Searching filter
  element('status-chips').onclick({ target: { closest: () => ({ dataset: { status: 'all' } }) } });
  assert.match(element('cards').innerHTML, /Shared TV/);
  // Phones: the chart leaves the list and gets its own Spending tab, which hides the list, search and add buttons.
  context.window.matchMedia = () => ({ matches: true });
  context.test.setView('christmas');
  assert.equal(chart.hidden, true);
  assert.equal(element('cards').hidden, false);
  context.test.setView('spending');
  assert.equal(chart.hidden, false);
  for (const id of ['cards', 'section-heading', 'item-actions']) assert.equal(element(id).hidden, true, id);
  // A wider screen has no Spending tab: back to the list, with the chart above it.
  delete context.window.matchMedia;
  context.test.setView('spending');
  assert.equal(context.test.currentView(), 'christmas');
  assert.equal(chart.hidden, false);
  assert.equal(element('cards').hidden, false);
  assert.doesNotMatch(section('Up for grabs'), /Shared TV/);
  assert.match(element('stats').innerHTML, /\$120\.00/);

  // The editor offers a checkbox per person, with the gift's recipients checked.
  element('editor').showModal = function () {
    this.open = true;
  };
  context.test.openEditor('gifts', 'tv');
  assert.match(element('fields').innerHTML, /name="recipientIds" value="mom" checked/);
  assert.match(
    element('fields').innerHTML,
    /value="Searching"[^]*value="Purchased"[^]*value="Delivered"[^]*value="Wrapped"/
  );
  assert.match(element('fields').innerHTML, /name="recipientIds" value="dad" checked/);
  context.test.openEditor('gifts', null, 'dad');
  assert.match(element('fields').innerHTML, /value="mom" ><span>Mom/);
  assert.match(element('fields').innerHTML, /value="dad" checked><span>Dad/);
  // One "＋ Add gift" entry point: a person's card button opens the same link/screenshot/manual panel, with them ticked.
  assert.equal(element('add-link-label').textContent, 'Add gift');
  element('cards').onclick({
    target: { closest: () => ({ hasAttribute: name => name === 'data-add-for', dataset: { addFor: 'mom' } }) },
  });
  assert.equal(element('edit-form').classList.contains('link-only'), true);
  assert.match(element('fields').innerHTML, /data-way="type"/);
  assert.match(element('fields').innerHTML, /value="mom" checked><span>Mom/);
  assert.match(element('fields').innerHTML, /value="dad" ><span>Dad/);
  assert.equal(await saveToSheet(list, 'Saved'), true);
  assert.match(rows[2][1], /A private test gift/);
  // Store logo comes from the product link's site and is skipped without a link.
  assert.doesNotMatch(element('cards').innerHTML, /store-logo/);
  const withLink = JSON.parse(JSON.stringify(list));
  withLink.gifts.push({
    id: 'linked',
    name: 'Linked gift',
    recipientId: null,
    status: 'Searching',
    store: 'Target',
    paid: null,
    target: null,
    url: 'https://www.target.com/p/toy/-/A-1?x=1',
    notes: '',
    icon: '🎁',
  });
  assert.equal(await saveToSheet(withLink, 'Saved'), true);
  const logos = element('cards').innerHTML.match(/class="store-logo" src="[^"]+"/g);
  assert.deepEqual(logos, ['class="store-logo" src="https://www.target.com/favicon.ico"']);
  // A store without /favicon.ico (Frost Buddy) falls back to Google's favicon service for its domain.
  assert.match(element('cards').innerHTML, /data-fallback="https:\/\/www\.google\.com\/s2\/favicons\?sz=32&amp;domain=www\.target\.com"/);
  assert.equal(await saveToSheet(list, 'Saved'), true);

  // Changed elsewhere: coming back to the tab spots an edit made on another device, and saves are refused until Sync.
  const settle = () => new Promise(resolve => setImmediate(resolve));
  element('editor').open = false;
  assert.equal(element('storage-state').textContent, '✓ Saved');
  context.document.visibilityState = 'visible';
  docListeners.visibilitychange();
  await settle();
  assert.equal(element('sync-now').hidden, true); // nothing changed yet
  rows[0][1] = 'edited-elsewhere';
  docListeners.visibilitychange();
  await settle();
  assert.equal(element('storage-state').textContent, 'Changed elsewhere');
  assert.equal(element('sync-now').hidden, false);
  assert.equal(await saveToSheet(list, 'Saved'), false);
  assert.match(element('notice').textContent, /changed elsewhere\. Sync/);
  await element('sync-now').onclick();
  assert.equal(element('storage-state').textContent, '✓ Saved');
  assert.equal(element('sync-now').hidden, true);
  assert.equal(await saveToSheet(list, 'Saved'), true);
  // A refused save also flags it, without the tab check.
  rows[0][1] = 'edited-again';
  assert.equal(await saveToSheet(list, 'Saved'), false);
  assert.equal(element('sync-now').hidden, false);
  await element('load-shared').onclick();
  assert.equal(element('sync-now').hidden, true);
  delete context.document.visibilityState;

  // Hero only when signed out; signed in, a slim strip counts the days to Christmas.
  assert.equal(element('hero').hidden, true);
  assert.equal(element('season-strip').hidden, false);
  assert.match(element('days-to-go').textContent, /^Christmas \d{4} · (Merry Christmas!|\d+ days? to go)$/);
  const countdown = context.test.christmasCountdown;
  assert.equal(countdown(new Date(2026, 10, 28)), 'Christmas 2026 · 27 days to go');
  assert.equal(countdown(new Date(2026, 11, 24)), 'Christmas 2026 · 1 day to go');
  assert.equal(countdown(new Date(2026, 11, 25)), 'Christmas 2026 · Merry Christmas!');
  assert.equal(countdown(new Date(2026, 11, 26)), 'Christmas 2027 · 364 days to go');
  // Account menu: a disclosure button; Esc and outside clicks close it, choosing an action closes it too.
  const panel = element('account-panel');
  const toggle = element('account-toggle');
  panel.hidden = true;
  toggle.onclick();
  assert.equal(panel.hidden, false);
  assert.equal(toggle.attrs?.['aria-expanded'], 'true');
  docListeners.keydown({ key: 'Escape' });
  assert.equal(panel.hidden, true);
  toggle.onclick();
  docListeners.click({ target: { closest: () => null } });
  assert.equal(panel.hidden, true);
  toggle.onclick();
  docListeners.click({ target: { closest: selector => (selector === '.account-menu' ? {} : null) } });
  assert.equal(panel.hidden, false);
  docListeners.keydown({ key: 'a' });
  assert.equal(panel.hidden, false);

  element('disconnect').onclick();
  assert.equal(element('hero').hidden, false);
  assert.equal(element('workspace').hidden, true);
  // The header's workbook actions (Open Google Sheet … Sign out) hide with the list.
  assert.equal(element('account-actions').hidden, true);
  assert.equal(element('cards').innerHTML, '');
  // A blank field with nothing remembered searches Drive; finding nothing asks before creating a workbook.
  const bobSignIn = startSignIn('bob');
  await choicesShown();
  assert.match(
    element('sign-in-status').textContent,
    /No Santa’s Workshop workbook was found in your Google Drive\. Create a new one/
  );
  assert.equal(element('workbook-list').hidden, true);
  assert.equal(created, 0);
  element('create-workbook').onclick();
  await bobSignIn;
  assert.equal(element('workbook-choices').hidden, true);
  assert.equal(created, 1);
  assert.equal(element('workspace').hidden, false);
  assert.doesNotMatch(element('cards').innerHTML, /A private test gift/);
  assert.match(driveSearches[0].q, /name='Santa’s Workshop'/);
  assert.match(driveSearches[0].q, /trashed=false/);
  assert.match(driveSearches[0].q, /mimeType='application\/vnd\.google-apps\.spreadsheet'/);

  // Several workbooks: only real SantaWorkshop tabs are offered, with owner, date and size, and the pick is remembered.
  const carolGift = {
    id: 'cg',
    name: 'Carol’s found gift',
    recipientIds: ['kid'],
    status: 'Searching',
    store: '',
    paid: null,
    target: null,
    url: '',
    notes: '',
    icon: '🎁',
  };
  workbookColumns['carol-workbook-full-1'] = [
    ['SantaWorkshop-v1', 'r1'],
    ['recordType', 'json'],
    ['recipients', JSON.stringify({ id: 'kid', name: 'Kid', budget: null })],
    ['gifts', JSON.stringify(carolGift)],
    ['gifts', JSON.stringify({ ...carolGift, id: 'cg2' })],
    ['watchlist', JSON.stringify({ ...carolGift, id: 'cw', recipientIds: undefined })],
  ];
  workbookColumns['carol-workbook-empty-1'] = [];
  workbookColumns['carol-other-format-1'] = [['Something else']];
  workbookColumns['carol-no-tab-sheet-1'] = 'error';
  driveFiles.carol = [
    {
      id: 'carol-workbook-full-1',
      name: 'Santa’s Workshop',
      modifiedTime: '2026-11-20T12:00:00Z',
      owners: [{ me: true }],
    },
    {
      id: 'carol-workbook-empty-1',
      name: 'Santa’s Workshop <i>',
      modifiedTime: '2026-11-27T12:00:00Z',
      owners: [{ displayName: 'Dan', emailAddress: 'dan@example.com' }],
    },
    { id: 'carol-other-format-1', name: 'Santa’s Workshop' },
    { id: 'carol-no-tab-sheet-1', name: 'Santa’s Workshop' },
    { id: 'short', name: 'Santa’s Workshop' },
  ];
  element('disconnect').onclick();
  const carolSignIn = startSignIn('carol');
  await choicesShown();
  assert.match(element('sign-in-status').textContent, /You have 2 Santa’s Workshop workbooks/);
  const offered = element('workbook-list').innerHTML;
  assert.equal(element('workbook-list').hidden, false);
  assert.deepEqual(
    [...offered.matchAll(/data-workbook="([^"]+)"/g)].map(m => m[1]),
    ['carol-workbook-full-1', 'carol-workbook-empty-1']
  );
  assert.match(offered, /Owner: You · Changed [^<]+ · 1 person, 3 items/);
  assert.match(offered, /Santa’s Workshop &lt;i&gt;<\/strong><small>Owner: Dan · Changed [^<]+ · Empty/);
  assert.ok(warnings.some(w => /carol-no-tab-sheet-1/.test(w[0])));
  assert.ok(!warnings.some(w => /carol-other-format-1/.test(w[0])));
  element('workbook-list').onclick({ target: { closest: () => ({ dataset: { workbook: 'carol-workbook-full-1' } }) } });
  await carolSignIn;
  assert.equal(created, 1);
  assert.match(element('cards').innerHTML, /Carol’s found gift/);
  assert.equal(storage.get('santas-workshop-workbook-v2:carol'), 'carol-workbook-full-1');

  // Exactly one workbook opens without asking.
  workbookColumns['dave-only-workbook-1'] = [];
  driveFiles.dave = [{ id: 'dave-only-workbook-1', name: 'Santa’s Workshop' }];
  element('disconnect').onclick();
  await signIn('dave');
  assert.equal(element('workbook-choices').hidden, true);
  assert.equal(element('workspace').hidden, false);
  assert.equal(created, 1);
  assert.equal(storage.get('santas-workshop-workbook-v2:dave'), 'dave-only-workbook-1');

  // A workbook that couldn't be checked (outage, rate limit) means the result is unknown: never open the other one unasked.
  workbookColumns['gina-workbook-ok-01'] = [];
  workbookColumns['gina-workbook-down-1'] = 'down';
  driveFiles.gina = [
    { id: 'gina-workbook-ok-01', name: 'Santa’s Workshop' },
    { id: 'gina-workbook-down-1', name: 'Santa’s Workshop' },
  ];
  element('disconnect').onclick();
  const ginaSignIn = startSignIn('gina');
  await choicesShown();
  assert.match(
    element('sign-in-status').textContent,
    /couldn’t check every Santa’s Workshop workbook.*choose one below/
  );
  assert.deepEqual(
    [...element('workbook-list').innerHTML.matchAll(/data-workbook="([^"]+)"/g)].map(m => m[1]),
    ['gina-workbook-ok-01']
  );
  element('workbook-list').onclick({ target: { closest: () => ({ dataset: { workbook: 'gina-workbook-ok-01' } }) } });
  await ginaSignIn;
  assert.equal(storage.get('santas-workshop-workbook-v2:gina'), 'gina-workbook-ok-01');

  // A remembered workbook that was deleted or unshared is forgotten, and the Drive search takes over.
  storage.set('santas-workshop-workbook-v2:hank', 'hank-deleted-workbook-1');
  goneWorkbooks.add('hank-deleted-workbook-1');
  workbookColumns['hank-found-workbook-1'] = [];
  driveFiles.hank = [{ id: 'hank-found-workbook-1', name: 'Santa’s Workshop' }];
  element('disconnect').onclick();
  await signIn('hank');
  assert.equal(element('workspace').hidden, false);
  assert.equal(storage.get('santas-workshop-workbook-v2:hank'), 'hank-found-workbook-1');
  // A pasted link that's gone still fails plainly, without searching.
  element('disconnect').onclick();
  const searchesBeforeHank = driveSearches.length;
  await signIn('hank', 'hank-deleted-workbook-1');
  assert.equal(element('workspace').hidden, true);
  assert.match(element('sign-in-status').textContent, /Requested entity was not found/);
  assert.equal(driveSearches.length, searchesBeforeHank);

  // The dialog closed while searching (Chrome's repeated Esc): sign-in ends instead of waiting in a closed dialog.
  element('settings').open = false;
  const ivySignIn = startSignIn('ivy');
  await ivySignIn;
  assert.equal(element('workspace').hidden, true);
  assert.notEqual(element('workbook-choices').hidden, false);
  delete element('settings').open;

  // A failed search still asks before creating, and says why.
  searchFailure = { message: 'Google Drive API has not been used in project 1 before or it is disabled.' };
  element('disconnect').onclick();
  const erinSignIn = startSignIn('erin');
  await choicesShown();
  assert.match(element('sign-in-status').textContent, /couldn’t search your Google Drive\. Create a new one/);
  element('create-workbook').onclick();
  await erinSignIn;
  assert.equal(created, 2);
  assert.equal(storage.get('santas-workshop-workbook-v2:erin'), 'new-workbook-for-account-erin');
  searchFailure = null;

  // Drive unticked at consent: no search, and cancelling the choice signs out without creating anything.
  element('disconnect').onclick();
  const searchesBefore = driveSearches.length;
  const frankSignIn = startSignIn('frank', '', 'openid https://www.googleapis.com/auth/spreadsheets');
  await choicesShown();
  assert.equal(driveSearches.length, searchesBefore);
  assert.match(element('sign-in-status').textContent, /Drive access wasn’t granted/);
  element('close-settings').onclick();
  await frankSignIn;
  assert.equal(element('workbook-choices').hidden, true);
  assert.equal(element('workspace').hidden, true);
  assert.equal(created, 2);
  assert.equal(storage.has('santas-workshop-workbook-v2:frank'), false);

  // A remembered workbook opens without searching.
  element('disconnect').onclick();
  await signIn('alice');
  assert.equal(driveSearches.length, searchesBefore);
  assert.equal(created, 2);
  assert.match(element('cards').innerHTML, /A private test gift/);
  assert.equal(readKeys.includes('santas-workshop-v1'), false);

  // Share list: one dialog. Copy invite link puts a link to this workbook on the clipboard, with a reminder about Google sharing.
  element('share-dialog').showModal = () => {};
  element('share-list').onclick();
  await element('copy-invite').onclick();
  assert.equal(copied.at(-1), 'https://jc214809.github.io/santas-workshop/?sheet=old-workbook-for-alice');
  assert.match(element('share-status').textContent, /Invite link copied\. They also need edit access/);

  // Add editor: uses the Drive access granted at sign-in (no second consent), shares as a writer with a Google email, then lists who has access.
  element('share-email').value = 'not an email';
  await context.test.addEditor();
  assert.equal(element('share-status').textContent, 'Enter their Google email address.');
  assert.equal(driveCalls.length, 0);
  element('share-email').value = ' wife@example.com ';
  await context.test.addEditor();
  assert.equal(driveConsents.length, 0);
  const [post, listing] = driveCalls;
  assert.equal(post.token, 'Bearer account-token');
  assert.equal(post.method, 'POST');
  assert.equal(post.path, '/drive/v3/files/old-workbook-for-alice/permissions');
  assert.equal(JSON.stringify(post.body), '{"type":"user","role":"writer","emailAddress":"wife@example.com"}');
  assert.equal(post.query.sendNotificationEmail, 'true');
  assert.match(
    post.query.emailMessage,
    /https:\/\/jc214809\.github\.io\/santas-workshop\/\?sheet=old-workbook-for-alice/
  );
  assert.equal(listing.method, 'GET');
  assert.equal(element('share-status').textContent, 'wife@example.com is now an editor. Google emailed them the link.');
  assert.match(element('share-people').innerHTML, /Alice &lt;b&gt; \(alice@example\.com\)<\/span><small>Owner/);
  assert.match(element('share-people').innerHTML, /wife@example\.com<\/span><small>Editor/);
  assert.ok(element('share-people').innerHTML.indexOf('Owner') < element('share-people').innerHTML.indexOf('Editor'));

  // The Drive token is reused, and Google's errors become plain next steps.
  element('share-email').value = 'friend@example.com';
  driveFailure = {
    status: 403,
    error: {
      message: 'Google Drive API has not been used in project 1 before or it is disabled.',
      errors: [{ reason: 'accessNotConfigured' }],
    },
  };
  await context.test.addEditor();
  assert.equal(driveConsents.length, 0);
  assert.match(element('share-status').textContent, /Drive API isn’t turned on for this app yet/);
  driveFailure = { status: 404, error: { message: 'File not found: x.', errors: [{ reason: 'notFound' }] } };
  await context.test.addEditor();
  assert.match(element('share-status').textContent, /can only share workbooks it created/);
  driveFailure = {
    status: 403,
    error: {
      message: 'The user has not granted the app access to the file.',
      errors: [{ reason: 'appNotAuthorizedToFile' }],
    },
  };
  await context.test.addEditor();
  assert.match(element('share-status').textContent, /can only share workbooks it created/);
  driveFailure = null;

  // Without Drive from sign-in, Add editor asks separately; declined consent, or a different account, shares nothing.
  const sessionBefore = driveCalls.length;
  context.test.forgetDrive();
  driveGranted = false;
  await context.test.addEditor();
  assert.equal(driveConsents.length, 1);
  assert.equal(driveConsents[0].login_hint, 'alice');
  assert.match(element('share-status').textContent, /Drive access wasn’t granted/);
  driveGranted = true;
  driveAccount = 'mallory';
  await context.test.addEditor();
  assert.match(element('share-status').textContent, /same Google account/);
  assert.equal(driveCalls.length, sessionBefore);
  driveAccount = 'alice';

  // Opening an invite link pre-fills sign-in with that workbook, then the link is tidied away.
  element('disconnect').onclick();
  element('settings').showModal = () => {};
  context.test.readInvite('?sheet=bad');
  element('connect').onclick();
  assert.equal(element('sheet-id').value, '');
  context.test.readInvite('?sheet=old-workbook-for-alice');
  assert.match(element('sign-in-message').textContent, /invited to a shared Christmas list/);
  element('connect').onclick();
  assert.equal(element('sheet-id').value, 'old-workbook-for-alice');
  assert.equal(element('other-list').open, true);
  await signIn('alice', element('sheet-id').value);
  assert.equal(replaced.at(-1), '/santas-workshop/');
  element('connect').onclick();
  assert.equal(element('sheet-id').value, '');

  // Fetch works while editing an existing gift and fills the store's product link.
  const field = value => ({ value, focus() {} });
  const form = element('edit-form');
  const resetForm = () =>
    (form.elements = {
      url: field('https://www.target.com/p/toy/-/A-123?ref=share'),
      name: field('A private test gift'),
      store: field(''),
      imageUrl: field(''),
      target: field(''),
      notes: field(''),
      paid: field(''),
      status: field('Searching'),
    });
  resetForm();
  element('editor').showModal = function () {
    this.open = true;
  };
  element('lookup-title').focus = () => {};
  // Opening a saved gift with a photo shows it large at the top of the form; a bad link shows nothing.
  form.elements.imageUrl.value = 'https://example.com/photo.jpg';
  context.test.openEditor('gifts', 'gift');
  assert.match(element('fields').innerHTML, /<legend>Item<\/legend><figure id="edit-photo" class="edit-photo" hidden><\/figure>/);
  assert.equal(element('edit-photo').hidden, false);
  form.elements.imageUrl.value = 'javascript:alert(1)';
  context.test.openEditor('gifts', 'gift');
  assert.equal(element('edit-photo').hidden, true);
  resetForm();
  context.test.openEditor('gifts', 'gift');
  assert.match(element('fields').innerHTML, /Product link \(optional\)/);
  assert.match(element('fields').innerHTML, /id="fetch-product"/);
  // Short labels with the hint below the field, and "Get details" for the lookup.
  assert.match(element('fields').innerHTML, />Get details<\/button>/);
  assert.match(
    element('fields').innerHTML,
    /<label>Paid<span class="money">[^]*?<input name="paid"[^>]*aria-describedby="hint-paid"><\/span><\/label><p id="hint-paid" class="help">/
  );
  assert.match(element('fields').innerHTML, /<label>Target<span class="money">[^]*?<input name="target"/);
  // Icons are decorative inline SVG; unknown names render an empty icon rather than throwing.
  assert.match(context.test.icon('gift'), /^<svg class="icon"[^>]*aria-hidden="true"/);
  assert.doesNotMatch(context.test.icon('nope'), /<path|<rect/);
  // Every dialog opens on its first field, never the ✕ close button.
  const focused = [];
  const primary = { focus: () => focused.push('primary') };
  const fakeDialog = fieldTakesFocus => {
    const field = { focus: () => { focused.push('first field'); if (fieldTakesFocus) context.document.activeElement = field; } };
    return { showModal: () => focused.push('opened'), querySelector: selector => (/^input/.test(selector) ? field : primary) };
  };
  context.test.openDialog(fakeDialog(true));
  assert.deepEqual(focused, ['opened', 'first field']);
  // A field hidden in a closed <details> can't take focus, so the main action gets it instead of the ✕.
  focused.length = 0;
  context.test.openDialog(fakeDialog(false));
  assert.deepEqual(focused, ['opened', 'first field', 'primary']);
  delete context.document.activeElement;
  assert.doesNotThrow(() => context.test.openDialog({ showModal() {}, querySelector: () => null }));
  // Footers: the share dialog's dismiss button is "Cancel" like every other dialog.
  assert.match(html, /id="cancel-share">Cancel<\/button/);
  assert.match(html, /id="load-shared"[^>]*>Sync<\/button/);
  // While a lookup runs, the preview slot is a moving progress bar, not an empty card that looks stuck.
  context.test.showLookupFields({}, true);
  assert.match(element('lookup-fields').innerHTML, /^<div class="lookup-loading" role="progressbar" aria-label="Looking up the product">/);
  assert.equal(element('lookup-fields').classList.contains('pending'), true);
  await context.test.fetchProductDetails();
  assert.equal(form.elements.url.value, 'https://www.target.com/p/toy/-/A-123');
  assert.equal(element('lookup-fields').classList.contains('pending'), false);
  assert.equal(form.elements.name.value, 'Fetched toy');
  assert.equal(form.elements.target.value, 19.99);
  // The panel keeps one compact preview card: photo, name, store and price, flagging only what is missing.
  assert.equal(element('lookup-found-title').hidden, false);
  const preview = element('lookup-fields').innerHTML;
  assert.match(preview, /<img class="lookup-thumb" src="https:\/\/target\.scene7\.com\/toy\.jpg"/);
  assert.match(preview, /<strong>Fetched toy<\/strong><span>Target · \$19\.99<\/span>/);
  assert.doesNotMatch(preview, /Missing|Currency|Found/);
  // …and the large photo at the top of the form follows the image field.
  assert.equal(element('edit-photo').hidden, false);
  assert.match(
    element('edit-photo').innerHTML,
    /<img src="https:\/\/target\.scene7\.com\/toy\.jpg" alt="Product photo"/
  );

  // Editing an existing Searching item: the finish step starts on "not bought yet".
  assert.equal(element('lookup-finish').hidden, false);
  assert.equal(element('lookup-dismiss').hidden, true);
  assert.equal(element('paid-question').textContent, 'Did you pay $19.99?');
  assert.equal(element('paid-found-label').textContent, 'Yes, I paid $19.99');
  assert.equal(element('paid-none').checked, true);
  assert.equal(element('quick-save').textContent, 'Save changes');

  // ＋ Add gift starts with only the link, Fetch, screenshot and manual entry.
  const people = JSON.parse(JSON.stringify(list));
  people.recipients.push({ id: 'mom', name: 'Mom', budget: null }, { id: 'dad', name: 'Dad', budget: null });
  assert.equal(await saveToSheet(people, 'Saved'), true);
  const addFromLink = async () => {
    context.test.openEditor('gifts', null, null, true);
    resetForm();
    await context.test.fetchProductDetails();
  };
  context.test.openEditor('gifts', null, null, true);
  assert.equal(form.classList.contains('link-only'), true);
  assert.match(element('fields').innerHTML, /data-way="type"/);
  assert.match(element('fields').innerHTML, /<div id="more-fields" hidden>/);
  // Three equal tabs; "Type it" opens the whole form; the link field and Get details are one group.
  assert.equal((element('fields').innerHTML.match(/class="add-way"/g) || []).length, 3);
  assert.match(element('fields').innerHTML, /<div class="link-group"><label>Product link<input name="url"/);
  context.test.showWay('type');
  assert.equal(element('more-fields').hidden, false);
  assert.equal(form.classList.contains('link-only'), false);
  // Pasting a link starts the lookup; typing one does not.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  context.test.onEditorInput({ target: form.elements.url, inputType: 'insertText' });
  assert.equal(element('lookup-tracker').hidden, true);
  context.test.onEditorInput({ target: { name: 'url', value: 'https://www.target.com/p/toy/-/A-123' }, inputType: 'insertFromPaste' });
  assert.equal(element('lookup-tracker').hidden, false);
  context.test.openEditor('gifts', null, null, true);
  // Editing a gift (the full form): a pasted link waits for Get details.
  context.test.openEditor('gifts', 'tv');
  context.test.onEditorInput({ target: { name: 'url', value: 'https://www.target.com/p/toy/-/A-123' }, inputType: 'insertFromPaste' });
  assert.equal(element('lookup-tracker').hidden, true);
  // Delete asks inline in the dialog footer instead of confirm(), and explains shared gifts for a person.
  context.test.openEditor('recipient', 'mom');
  element('delete-item').onclick();
  assert.equal(element('delete-confirm').hidden, false);
  assert.equal(element('edit-actions').hidden, true);
  assert.match(element('delete-question').textContent, /shared gifts stay with the others/);
  element('delete-no').onclick();
  assert.equal(element('delete-confirm').hidden, true);
  assert.equal(element('edit-actions').hidden, false);
  // People but no gifts: the list asks for a first gift.
  assert.equal(await saveToSheet({ ...people, gifts: [] }, 'Saved'), true);
  assert.match(element('cards').innerHTML, /<h3>Add your first gift<\/h3>[^]*data-add-for=""/);
  // Deleting confirms in a toast with Undo, which puts the person back on the gifts they shared.
  const withShared = JSON.parse(JSON.stringify(people));
  withShared.gifts.push({ ...withShared.gifts[0], id: 'pair', name: 'Pair gift', recipientIds: ['mom', 'dad'] });
  assert.equal(await saveToSheet(withShared, 'Saved'), true);
  assert.doesNotMatch(element('cards').innerHTML, /empty-state/);
  element('editor').open = false;
  context.test.openEditor('recipient', 'mom');
  await element('delete-yes').onclick();
  const afterDelete = context.test.currentState();
  assert.equal(afterDelete.recipients.some(person => person.id === 'mom'), false);
  assert.deepEqual([...afterDelete.gifts.find(gift => gift.id === 'pair').recipientIds], ['dad']);
  assert.equal(element('notice').textContent, 'Deleted “Mom”.');
  assert.equal(element('toast').classList.contains('visible'), true);
  assert.equal(element('toast-action').hidden, false);
  assert.equal(element('toast-action').textContent, 'Undo');
  await element('toast-action').onclick();
  const restored = context.test.currentState();
  assert.deepEqual([...restored.recipients.map(person => person.id)], ['mom', 'dad']);
  assert.deepEqual([...restored.gifts.find(gift => gift.id === 'pair').recipientIds], ['dad', 'mom']);
  assert.equal(element('notice').textContent, 'Restored “Mom”.');
  assert.equal(element('toast-action').hidden, true);
  // The ✕ dismisses a toast.
  element('toast-close').onclick();
  assert.equal(element('toast').classList.contains('visible'), false);
  assert.equal(element('notice').textContent, '');
  // A search with no results offers Clear filters.
  element('search').value = 'nothing like this';
  element('search').oninput();
  assert.match(element('cards').innerHTML, /<h3>No matches<\/h3>[^]*data-clear-filters/);
  element('cards').onclick({ target: { closest: () => ({ hasAttribute: name => name === 'data-clear-filters', dataset: {} }) } });
  assert.equal(element('search').value, '');
  assert.match(element('cards').innerHTML, /Pair gift/);
  assert.equal(await saveToSheet(people, 'Saved'), true);
  // Field errors show under the field instead of the browser's bubble, and clear on the next edit.
  let bubbled = true;
  const label = { after: node => (label.next = node) };
  const badField = {
    name: 'name',
    validationMessage: 'Fill in this field.',
    attrs: {},
    closest: () => label,
    setAttribute(key, value) { this.attrs[key] = value; },
    getAttribute(key) { return this.attrs[key]; },
    removeAttribute(key) { delete this.attrs[key]; },
    focus() { this.focused = true; },
  };
  badField.form = { querySelector: () => badField };
  context.test.showFieldError({ target: badField, preventDefault: () => (bubbled = false) });
  assert.equal(bubbled, false);
  assert.equal(element('error-name').textContent, 'Fill in this field.');
  assert.deepEqual({ ...badField.attrs }, { 'aria-invalid': 'true', 'aria-errormessage': 'error-name' });
  assert.equal(badField.focused, true);
  let removed = false;
  element('error-name').remove = () => (removed = true);
  context.test.clearFieldError({ target: badField });
  assert.equal(removed, true);
  assert.deepEqual(badField.attrs, {});
  context.test.openEditor('gifts', null, null, true);

  // The link-first dialog offers two ways side by side; the screenshot panel starts hidden.
  assert.match(element('fields').innerHTML, /data-way="link" aria-pressed="true"/);
  assert.match(
    element('fields').innerHTML,
    /<div id="way-shot" class="add-panel" hidden><button type="button" id="screenshot-entry" class="drop-zone">/
  );
  context.test.showWay('shot');
  assert.equal(element('way-shot').hidden, false);
  assert.equal(element('way-link').hidden, true);
  context.test.showWay('link');
  assert.equal(element('way-link').hidden, false);

  // A new item has no answer chosen, offers each person, and Save requires a paid answer.
  resetForm();
  await context.test.fetchProductDetails();
  assert.equal(element('paid-found').checked, false);
  assert.equal(element('paid-none').checked, false);
  assert.match(element('lookup-for-list').innerHTML, /value="mom" ><span>Mom/);
  assert.equal(element('quick-save').textContent, 'Save gift');
  await element('quick-save').onclick();
  assert.match(element('finish-error').textContent, /Choose what you paid/);

  // Picking the found price and two people saves straight to the sheet as Purchased.
  element('paid-found').checked = true;
  element('lookup-for-list').querySelectorAll = () => [{ value: 'mom' }, { value: 'dad' }];
  await element('quick-save').onclick();
  const savedGift = rows
    .slice(2)
    .map(r => JSON.parse(r[1]))
    .find(g => g.name === 'Fetched toy');
  assert.ok(savedGift, 'quick save wrote the gift');
  assert.equal(savedGift.paid, 19.99);
  assert.equal(savedGift.status, 'Purchased');
  assert.equal(savedGift.target, 19.99);
  assert.equal(JSON.stringify(savedGift.recipientIds), '["mom","dad"]');
  assert.equal(savedGift.icon, '🎁');
  // The form has no icon field, but saving an existing gift keeps the emoji it already has.
  const withEmoji = JSON.parse(JSON.stringify(context.test.currentState()));
  withEmoji.gifts.find(gift => gift.id === savedGift.id).icon = '🎄';
  assert.equal(await saveToSheet(withEmoji, 'Saved'), true);
  context.test.openEditor('gifts', savedGift.id);
  assert.doesNotMatch(element('fields').innerHTML, /name="icon"|Icon \/ emoji/);
  resetForm();
  form.elements.name.value = 'Fetched toy';
  assert.equal(await context.test.saveEditor(), true);
  const keptEmoji = rows
    .slice(2)
    .map(r => JSON.parse(r[1]))
    .find(gift => gift.id === savedGift.id);
  assert.equal(keptEmoji.icon, '🎄');
  assert.equal(element('lookup-tracker').hidden, true);
  element('lookup-for-list').querySelectorAll = () => [];

  // Another amount: rejects bad input, rounds a valid one, keeps a non-Searching status; "not bought" leaves paid alone.
  await addFromLink();
  form.elements.status.value = 'Wrapped';
  element('paid-other-choice').checked = true;
  element('paid-found').checked = false;
  element('paid-other').value = '-5';
  await element('quick-save').onclick();
  assert.match(element('finish-error').textContent, /\$0 or more/);
  element('paid-other').value = '17.499';
  const { overrides } = context.test.finishChoices();
  assert.equal(overrides.paid, 17.5);
  assert.equal('status' in overrides, false);
  element('paid-other-choice').checked = false;
  element('paid-none').checked = true;
  assert.equal(JSON.stringify(context.test.finishChoices().overrides), '{"recipientIds":[]}');
  element('paid-none').checked = false;

  // Review all details copies the answers into the form and shows every field.
  form.elements.status.value = 'Searching';
  element('paid-found').checked = true;
  element('more-fields').hidden = true;
  element('review-details').onclick();
  assert.equal(form.elements.paid.value, 19.99);
  assert.equal(form.elements.status.value, 'Purchased');
  assert.equal(element('more-fields').hidden, false);
  assert.equal(form.classList.contains('link-only'), false);
  element('paid-found').checked = false;

  // No price found: asks what was paid without offering an amount.
  productResponse = {
    name: 'Fetched toy',
    store: 'Target',
    price: null,
    currency: 'USD',
    url: 'https://www.target.com/p/toy/-/A-123',
  };
  await addFromLink();
  assert.equal(element('paid-question').textContent, 'What did you pay?');
  assert.equal(element('paid-found-row').hidden, true);

  // A failed fetch offers manual entry, which reveals the full form.
  productOk = false;
  productResponse = { error: 'The store returned HTTP 403.' };
  await addFromLink();
  assert.equal(element('lookup-progress').textContent, 'The store returned HTTP 403.');
  assert.equal(element('lookup-manual').hidden, false);
  assert.equal(element('lookup-dismiss').textContent, 'Try another link');
  assert.equal(element('lookup-screenshot').hidden, false, 'a failed fetch also offers a screenshot');
  element('more-fields').hidden = true;
  element('lookup-manual').onclick();
  assert.equal(element('more-fields').hidden, false);
  assert.equal(element('lookup-tracker').hidden, true);
  assert.equal(form.elements.url.required, false);
  assert.equal(element('way-link').hidden, false);
  productOk = true;

  // Screenshot parsing: first $ price, longest real line as the name.
  const tiktokText =
    '9:41 .ul 5G\n< Q Search\n$12.99 $24.99 -48%\n4.8 ★★★★★ (2.3K)\n12.5K sold\nStanley Quencher H2.0 FlowState Tumbler 40 oz, Rose Quartz\nFree shipping\nVisit shop\nAdd to cart\nBuy now';
  assert.equal(
    JSON.stringify(context.test.parseScreenshotText(tiktokText)),
    JSON.stringify({ name: 'Stanley Quencher H2.0 FlowState Tumbler 40 oz, Rose Quartz', price: 12.99, total: null })
  );
  // Real Tesseract output from a mock TikTok page: the title wraps onto a second line.
  assert.equal(
    context.test.parseScreenshotText(
      '9:41 5G\n$12.99 $2400 -48%\nStanley Quencher H2.0 FlowState Tumbler 40 oz,\nRose Quartz\n4.8 (2.3K) | 12.5K sold\nFree shipping\n\nAdd to cart Buy now\n'
    ).name,
    'Stanley Quencher H2.0 FlowState Tumbler 40 oz Rose Quartz'
  );
  // A desktop screenshot of a store page, shaped like real Tesseract output of frostbuddy.com (the bookmarks bar is
  // made up). Browser bars and the store's menu aren't names, the title sits right above the price (under a small
  // category line), and the address bar names the site.
  const desktopText = [
    '25 frostbuddy.com/products/to-go-buddy-emerald-glitz-1?_pos=2&_psq=em 6 @ a',
    'Work Mail § News .& Weather Recipes XX Maps - Videos Im! Garden Notes PL... TR Sports sd Deals w! Music Al',
    '< BLACK FRIDAY SALE STARTS NOW! UP TO 50% OFF SITE-WIDE* >',
    '',
    'FROSTBUDDY DRINKWARE COZY new UPCOMING DROPS BEST SELLERS COLLECTIONS ACCESSORIES SALE BULK & WHOLESALE OF > Qa & ©',
    'TO-GO BUDDY',
    'Emerald Glitz',
    '$27.99 $39.99',
    'wR kk (4,333)',
    "Your iced coffee's new best friend. Fits S, M, L cups.",
    'al 4 def ~ R DESIGN: Emerald Glitz',
    '[a] Solids Patterns Seasonal ONE Lid',
    'a | P==1 rt PF (5; Add to cart',
  ].join('\n');
  const desktop = context.test.screenshotOptions(desktopText);
  assert.equal(desktop.names[0].text, 'Emerald Glitz');
  assert.ok(desktop.names.some(name => name.text === 'TO-GO BUDDY Emerald Glitz'));
  assert.ok(desktop.names.every(name => !/Work Mail|DRINKWARE|FRIDAY/.test(name.text)));
  assert.equal(JSON.stringify(desktop.prices.map(price => price.value)), '[27.99,39.99]');
  assert.equal(desktop.site, 'frostbuddy.com');
  // No address bar at the top (a phone screenshot, or an address further down the page): no site.
  assert.equal(context.test.screenshotOptions(tiktokText).site, '');
  assert.equal(context.test.screenshotOptions('Gift set\nLovely mug\nCozy socks\nshop.example.com\n$5').site, '');
  assert.equal(
    JSON.stringify(context.test.parseScreenshotText('Gift set\n$1,299 today')),
    JSON.stringify({ name: 'Gift set', price: 1299, total: null })
  );
  assert.equal(
    JSON.stringify(context.test.parseScreenshotText('~~ |@# 12:00\n')),
    JSON.stringify({ name: '', price: null, total: null })
  );
  assert.equal(
    JSON.stringify(context.test.parseScreenshotText(undefined)),
    JSON.stringify({ name: '', price: null, total: null })
  );

  // Store product pages read on a phone (trimmed real Tesseract output of public product pages). Each case is a fix
  // for a wrong first pick: [OCR text, right name, right price].
  const storePages = [
    // Social proof ("172 people have viewed…") isn't a name; an Afterpay instalment and a struck "reg" price rank below.
    [
      'Lancôme\nLa Vie Est Belle Eau De Parfum with Vanilla Bean & Iris\n4.7 kk kd: 11,536 Reviews | Q&A\nSale\n® 172 people have viewed this in the last 3 hours\n\n$99.75 reg $3366\nor 4 payments of $24.94 with [ Afterpay © or Klarna ®',
      'La Vie Est Belle Eau De Parfum with Vanilla Bean & Iris',
      99.75,
    ],
    // A breadcrumb isn't a name; "Reg:5459" labels the next price, not $2.99.
    [
      'Home > Holidays & Occasions > Gift Shop > Gifts for Kids > Budding Artist\n\nKids 101 Piece Art Set by Creatology™\n\nItem # 10828147 M Share\n\nkkk 4.5 (63) fe AReden [Q&A\n\n$2.99 Reg:5459 You save $2.00 (40%)',
      'Kids 101 Piece Art Set by Creatology',
      2.99,
    ],
    // A word hyphenated at a line's end joins the next line, across OCR's blank lines.
    [
      'REI Co-op.\n\nNalgene Sustain Logo Wide-\n\nMouth Water Bottle - 32 fl. oz.\n\nWh kw A 47 | 27 Reviews\n\nTOP RATED\n\n$17.00\n\nStay hydrated with this 32 fl. oz. REI Co-op Nalgene water bottle. It\'s leakproof',
      'Nalgene Sustain Logo Wide-Mouth Water Bottle - 32 fl. oz',
      17,
    ],
    // A star rating on the name's line is trimmed off instead of losing the line.
    ['COACH ® =p\nCR ox)\nNew York Slim Card Case * 4.8 (467)\n$95\nBrass/Maple', 'New York Slim Card Case', 95],
    // "®" and an inch mark don't drop the line; a "Shop <brand>" link isn't a name.
    [
      'Kitchen > Kitchen Knives & Cutlery > Individual Knives > Chef\'s Knives\n\nZWILLING ® Four Star 8" Chef\'s Knife\n\nShop Zwilling J.A. Henckels\n\nSale $59.95 60% Off reg. $149.95\n\nMail In Rebate: Receive A Free Set Of 4 Zwilling Kitchen Dish Towels ®',
      'ZWILLING ® Four Star 8" Chef\'s Knife',
      59.95,
    ],
    // OCR reads a struck-through "$109.99" as "$109:99": it's the old price, not $1.09 or the price to pay.
    ['Botanicals #10345\nFlower Arrangement\nhhh A (45)\n$109:99\n$76.99 Price info\nAvailable now', 'Flower Arrangement', 76.99],
    // A coupon price ("with TAKE25OFF") and the struck regular price lose to the clearance price.
    [
      'The Big One® Oversized Supersoft Plush Throw Blanket\nThe Big One\nJkkk 4.6 (28373)\n$5.61 with TAKE250FF ©\n$7.49 Clearance $14-99-Reg-\n$11.24 vith TaKE250FF ©\n$14.99 Reg.',
      'The Big One® Oversized Supersoft Plush Throw Blanket',
      7.49,
    ],
    // Only an instalment is on screen: 4 payments of $6.25 offer the whole $25.
    [
      'Armor All Detail Cleaning Kit E304430500 [4\nShop All Armor All\nPart #E304430500 Ye Ye YW Yk Yr 4.5 (514)\nIP PayPal Pay in 4 interest-free payments of $6.25. Learn more 15',
      'Armor All Detail Cleaning Kit E304430500',
      25,
    ],
    // Size buttons over their prices: the picked size's price; the buttons aren't a name.
    [
      'Dog Supplies / Dog Toys / Chew Toys\nKONG Classic Dog Toy, Large\nBy KONG\n4.6 A Xr Kr Ar 8687 Ratings 38 Answered Questions\nSize: Large\nX-Small Small Medium Large X-Large XX-Large\n$7.96 $8.46 $11.96 $13.96 $19.96 $25.96\n@® Buy once\nSave $2.03 (-13%) » $1599 ©',
      'KONG Classic Dog Toy, Large',
      13.96,
    ],
    // The photo between title and price reads as scraps ("o Uo py Ev"); the title with its rating under it wins.
    [
      '< Gift Sets\nBurt\'s Bees Hand Cream Trio Holiday Gift Set\n% % % % % 5.0 (1 reviews) « Share\nRl pe\n_ BURTS BEES\no Uo py Ev o\n£1\ndar gy $\n$12.99 (=)\n$4.33/0z.\nPrices may vary from online to in store',
      'Burt\'s Bees Hand Cream Trio Holiday Gift Set',
      12.99,
    ],
    // A two-column title: the right column's price line sits between its lines.
    [
      'Murdle: Volume 1: 100 Elementary to ~~ Paperback\n. . $18.00\nImpossible Mysteries to Solve Using\nLogic, Skill, and the Power of Deduction\nBy G. T. Karber\nY % % %¥ 20 | Write a Review',
      'Murdle: Volume 1: 100 Elementary to Impossible Mysteries to Solve Using Logic, Skill, and the Power of Deduction',
      18,
    ],
    // A title split by a blank line ("Gift Set" under it) is offered whole.
    [
      '= Q Bath & Body Works* Q 0\n\nJapanese Cherry Blossom ©\n\nGift Set\n\nJookk kk 4.8 (31) Wite a review\n\n$23.37 $3895\n\nLimited time only x',
      'Japanese Cherry Blossom Gift Set',
      23.37,
    ],
    // A two-line title in mixed case stays whole (only a capitals category line is left off).
    ['Women / Sweaters\nSoSoft Crew-Neck\nPointelle Sweater\n$31.99 52 ™ XD oi\n. 20% off 13 ratings', 'SoSoft Crew-Neck Pointelle Sweater', 31.99],
    // Raised cents read again ("$39.98"): the nav bar and "Limit 2 per order" aren't part of the name.
    [
      'Departments v Deals Gifting Appliances Tools Bath\nHover Image to Zoom\nEcho Pop (1st Gen) Full Sound Compact Smart\nSpeaker with Alexa, Charcoal 0 pp\nRRR KY (161) VV Questions & Answers (13)\nLimit 2 per order\n$39.98 0',
      'Echo Pop (1st Gen) Full Sound Compact Smart Speaker with Alexa, Charcoal 0',
      39.98,
    ],
    // The same pages as Chrome read them, with blank lines: the brand line set apart under the title isn't offered
    // on its own, and the two-column title joins across the blank after its price.
    [
      'The Big One® Oversized Supersoft Plush Throw Blanket\nThe Big One\n\nkkk 4.6 (28.373)\n\n&\n\n$5.61 with TAKE250FF ©\n\n$7.49 Clearance $14-99-Reg-',
      'The Big One® Oversized Supersoft Plush Throw Blanket',
      7.49,
    ],
    [
      'Murdle: Volume 1: 100 Elementary to ~~ Paperback\n: : : $18.00\n\nImpossible Mysteries to Solve Using\n\nLogic, Skill, and the Power of Deduction\n\nBy G. T. Karber',
      'Murdle: Volume 1: 100 Elementary to Impossible Mysteries to Solve Using Logic, Skill, and the Power of Deduction',
      18,
    ],
    // Desktop pages. A title-case menu bar isn't a name, however long; nor is a cart's $0.00 the price.
    [
      '0 - $0.00\nHunting Shooting Suppressors Personal Protection Fishing Camping Knives & Tools Boating Cooking Clothing Footwear\nHome / Camping / Cups\nORCA Camper 16oz Mug with Flip Top Lid\nBe the first to write a review | 1 Question\n$14.77 $32.00',
      'ORCA Camper 16oz Mug with Flip Top Lid',
      14.77,
    ],
    // A bar naming several departments; "Starting at" labels the price.
    [
      'Fresh Pantry Beverages Frozen Household & Laundry Bakery Floral Health & Beauty Baby Seasonal New Arrivals\nStarting at\n$70.00\nGourmet Chocolate Lovers Gift Basket\n1 ct',
      'Gourmet Chocolate Lovers Gift Basket',
      70,
    ],
    // A description that runs on in lower case isn't a name.
    [
      'Purdy Nylox Mode\n10 Reviews | Write a Review\nPurdy’s handcrafted Nylox brushes are perfect for smooth interior projects such as doors, trim, and\nList Price: $25.59',
      'Purdy Nylox Mode',
      25.59,
    ],
    // A bar of brand names repeats them.
    [
      'Williams Sonoma Williams Sonoma Home WS Business to Business Pottery Barn PB Kids\nThe Original Williams Sonoma Peppermint Bark\nQ&A\n$34.95 - $139.80',
      'The Original Williams Sonoma Peppermint Bark',
      34.95,
    ],
    // A wrapped title's last line: a unit isn't a sentence's end ("3 lbs. Total"), and sizes may fill a line.
    [
      'Shop Dilettante Chocolates\nDilettante Premium Chocolate Gift 4-tier\nTower, 3 lbs. Total\nItem 1988519\n$59.99',
      'Dilettante Premium Chocolate Gift 4-tier Tower, 3 lbs. Total',
      59.99,
    ],
    [
      'Smartfood\nSmartfood White Cheddar Cheese\nPopcorn, 0.625 oz., 50 pk.\n(47) 2,749 ratings\n$19.98',
      'Smartfood White Cheddar Cheese Popcorn, 0.625 oz., 50 pk',
      19.98,
    ],
    // Store links, "sold by", social proof and ratings for… aren't names; a title's own lower-case line still joins.
    [
      'Visit the Amazon Echo Store\nAmazon Echo Dot (5th gen), Vibrant sounding speaker,\nGreat for bedrooms, dining rooms and offices, Designed for\nAlexa+, Charcoal\n5K+ bought since yesterday\nSold by Best Buy\nHighly rated by customers for: Sound, Value, Size\n$49.99',
      'Amazon Echo Dot (5th gen), Vibrant sounding speaker Great for bedrooms, dining rooms and offices, Designed for Alexa+, Charcoal',
      49.99,
    ],
    // A promo banner's amounts aren't the price.
    [
      'Buy $150 or $250 in gift cards online & earn a $25 or $50 promo card.\nCozyChic Heathered Socks\n(115)\n$18.00',
      'CozyChic Heathered Socks',
      18,
    ],
    // Was then now on one line; a struck price that lost its point ("$4495") beside the sale price.
    [
      'Tease Creme Cloud Eau de Parfum Travel Spray .23 oz\n(4.8) 5371 Reviews\nLimited Time Offer $19.95 $11.97',
      'Tease Creme Cloud Eau de Parfum Travel Spray .23 oz',
      11.97,
    ],
    [
      'Men’s Everyday 6-Pack Midweight Crew Socks\n4 based on 341 Reviews\n$4495 $31.47 Item 39121',
      'Men’s Everyday 6-Pack Midweight Crew Socks',
      31.47,
    ],
    // A much smaller amount beside the price is the next column's monthly payment, not a markdown.
    ['Beats Studio Pro Wireless Headphones\n4.7 (16,477)\n$139.99 $35.00\n4 payments starting at', 'Beats Studio Pro Wireless Headphones', 139.99],
    // A carousel row of other products' prices.
    [
      'SIMILAR STYLES\n$69.99 $59.99 $64.99 $39.99 $49.99\nMinnetonka Sheepskin Bootie Slipper - Women’s Brown\n$99.99\nExcluded from any promotions.',
      'Minnetonka Sheepskin Bootie Slipper - Women’s Brown',
      99.99,
    ],
    // OCR spaces out a big price's digits; "0z" is "oz".
    ['LEGO Classic Creative Suitcase 10713\n829 8 Questions\n$1 1.89 reg $15:89 $4off', 'LEGO Classic Creative Suitcase 10713', 11.89],
    ['Pepperidge Farm Chessmen Chocolate Cookies Collection\n13oz $0.85/0z\n$10.99 ea', 'Pepperidge Farm Chessmen Chocolate Cookies Collection', 10.99],
    // A wrapped line starting "with" carries on the title.
    [
      '<< G Qa ©\nONE+ 18V Lithium Starter Kit\nwith (1) 2.0 Ah Battery, (1) 4.0 Ah\nBattery, and Charger\n$99.00',
      'ONE+ 18V Lithium Starter Kit with (1) 2.0 Ah Battery, (1) 4.0 Ah Battery, and Charger',
      99,
    ],
    // Two capitals before a real word are a brand, not an icon's scrap.
    ['[2] Accessories ¢ Hats & Visors\n\nUA x USA Limitless Trapper\n$59.97', 'UA x USA Limitless Trapper', 59.97],
    // A speck between a title's lines doesn't end it.
    ['Home / Stuffed Animals\nPeanuts® Snoopy Evergreen\n"n\nFloppy Plush, 11"\n$15.19', 'Peanuts® Snoopy Evergreen Floppy Plush, 11"', 15.19],
    // A title's words may sit between sizes.
    ['1 350+ people’s carts\nPhilips 65" Class 7875 Series 4K UltraHD\nAmbilight Roku Smart TV\n$389.00', 'Philips 65" Class 7875 Series 4K UltraHD Ambilight Roku Smart TV', 389],
    // A title in capitals with a size isn't a menu bar.
    ['Home > Camping\n\nYETI RAMBLER 64-OZ. BOTTLE WITH CHUG CAP NAVY BLUE\n\n$65.00', 'YETI RAMBLER 64-OZ. BOTTLE WITH CHUG CAP NAVY BLUE', 65],
    // A price label, "how many" and "Free engraving" aren't titles; a one-word title sits right above its price.
    ['Schleich Dinosaurs Baryonyx\nToday’s Price\n$24.99', 'Schleich Dinosaurs Baryonyx', 24.99],
    ['Free Engraving\nBuy AirTag\n4 How many would you like\n$29.00', 'Buy AirTag', 29],
    // A was price on its own line over the price to pay.
    ['Men’s > Accessories > Hats\nNew!\nBeanie\n$45\n$33.75\nBlack Friday Price', 'Beanie', 33.75],
    // An estimated value is a was price; a delivery charge is a fee.
    ['Dell Pro Wireless Mouse\nEstimated Value $24.99\n$19.99', 'Dell Pro Wireless Mouse', 19.99],
    ['La Vie Est Belle Eau de Parfum\nReady in 2 hours or Delivered for $6.95\n$25.00', 'La Vie Est Belle Eau de Parfum', 25],
    // A down payment ("$99 & payments starting at") and a misread rating before a review count aren't the price.
    ['Beats Studio Pro Wireless Headphones\n$99 & poyments starting at\n$139.99 $35.00', 'Beats Studio Pro Wireless Headphones', 139.99],
    ['Classic Clog Kids Lined\n$123.45 45 (28392 Reviews)\n$49.99', 'Classic Clog Kids Lined', 49.99],
    // A lower price with a code is the price to pay; the first is its was price.
    ['Unisex Sweater Fleece Shirt Jacket\n© Write a Review\n2 $64.95 $29.22\nWITH CODE: EVERGREEN', 'Unisex Sweater Fleece Shirt Jacket', 29.22],
    // OCR lost the "$" at a line's start, or read it as "S".
    ['Armor All Complete Car Care Gift Pack\n(0) Write a review\n34.99 rer kit Reg-39.99\nADD TO CART', 'Armor All Complete Car Care Gift Pack', 34.99],
    ['Chunky Double Knit Throw Blanket\nS58.41 $15 in 4 interest-free', 'Chunky Double Knit Throw Blanket', 58.41],
    // On a phone shot (status-bar clock first), an amount in the app header is the cart total.
    [
      '12:58 ail 56 G\n0\n4 Q Search Sam’s =\n$199.81\nSmartfood White Cheddar Cheese Popcorn\n(4.7) 2,749 ratings\n$19.98',
      'Smartfood White Cheddar Cheese Popcorn',
      19.98,
    ],
    // "Comp. Value" is a was price; "(0)" after a price isn't a review count.
    ['Bambu Lab P2S Combo 3D Printer\n$649.99 $36.12/mo.\nComp. Value: $749.99', 'Bambu Lab P2S Combo 3D Printer', 649.99],
    ['Beats Studio Pro Wireless Headphones\nDoorbuster\n*1 $139.99 (0) 99 4 payments starting at\n$35.00', 'Beats Studio Pro Wireless Headphones', 139.99],
    // A bar naming a department twice is a menu.
    ['Deals YourPicks New Black Friday Deals Our Holiday\nCozy Soft Moments Throw Blanket\n$39.98', 'Cozy Soft Moments Throw Blanket', 39.98],
    // "How you'll get it: Store Pickup" is delivery furniture, not a name.
    ["Acrylic Paint Art Set by Artist's\nLoft™\nItem # 10746380\nYk kkh 4.7 (52) Write AReview\nHow you'll get it: Store Pickup", "Acrylic Paint Art Set by Artist's Loft", null],
    // Walmart's "Price when purchased online" and Lands' End's "High Quality" badge are labels, not names.
    ['Price when purchased online\nSony WH-1000XM5 Wireless Headphones', 'Sony WH-1000XM5 Wireless Headphones', null],
    ["High Quality\nWomen's Petite Max 600 Down Long Maxi Coat", "Women's Petite Max 600 Down Long Maxi Coat", null],
    // The same with OCR debris around "WITH CODE".
    ["Plus Size Supima Cotton Long Sleeve V-Neck T-shirt\n7 = $44.95 $26.97\nEe: N\n) GEE WITH CODE: HOLIDAYS", 'Plus Size Supima Cotton Long Sleeve V-Neck T-shirt', 26.97],
    ["Women's Petite Max 600 Down Long Maxi Coat\n$64.95 $38.97\nW/ITU CADE: UAL INAVE 3)", "Women's Petite Max 600 Down Long Maxi Coat", 38.97],
    // A header account balance, a protection plan and the address bar's icons aren't the price.
    ['Departments Columbus, Morse Account $199.81\nNinja Fireside360 Outdoor Heater\n$339.00', 'Ninja Fireside360 Outdoor Heater', 339],
    ['WHOOP Peak Membership Fitness Tracker\n2 Year Plan - $49.99 3 Year Plan - $69.99\nToday $199.00', 'WHOOP Peak Membership Fitness Tracker', 199],
    ['landsend.com/products/womens-coat Mm $1 =)\nWomen\'s Down Long Maxi Coat\n$299.95', "Women's Down Long Maxi Coat", 299.95],
    // Browser and chat furniture: Chrome's debugging bar and Ask Gemini button, a store's chat.
    ['"ChatGPT" started debugging this browser Cancel\nAsk Gemini\nAnker 32W USB-C Wall Charger\n$19.99', 'Anker 32W USB-C Wall Charger', 19.99],
    // Page furniture above a title: a promo banner, a tab bar, a store picker, a search box, badges.
    ['Last Chance for Holiday Delivery\nTech Specs Features Compatibility R\nDell Pro 5 Mouse - MS3320W\nKk Kk kJ  4.5(5845)', 'Dell Pro 5 Mouse - MS3320W', null],
    ['In-Store Schnucks 11th Street Change v\nHome / Shop / Product Details\n$4.99\nOreo - Double Stuf Chocolate\nSandwich Cookie, 24.9 oz', 'Oreo - Double Stuf Chocolate Sandwich Cookie, 24.9 oz', 4.99],
    ['Ssearch by Title, Author, Keyword, ISBN\nNEW COLORS\nBest seller\nWhale Harbor A Novel\n$18.99', 'Whale Harbor A Novel', 18.99],
    // A title with its price on its line; price-validity, store-event and nutrition lines aren't names.
    ['View Pricing Policy »\nFrito Lay Snacks Bold Mix Variety Packs $15.89\n17 oz • $0.93/oz\nSugar Sodium SatFat Protein Quantity', 'Frito Lay Snacks Bold Mix Variety Packs', 15.89],
    ['Price valid Dec 1, 2026 - Dec 21, 2026 or while supplies last\nDJUNGELSKOG Soft toy, brown bear\n$14.99', 'DJUNGELSKOG Soft toy, brown bear', 14.99],
    ['Today at Apple Easton Town Center\nOnly at Apple\nMOFT Snap Field MagSafe Wallet Stand\n$49.95', 'MOFT Snap Field MagSafe Wallet Stand', 49.95],
    // Was prices: "SAVE $8.00" after one, "Regular price:" before one, and a lower price starting the next line.
    ['Logitech M240 Silent Bluetooth Mouse\n* Black $22.99 SAVE $8.00\n$14.99', 'Logitech M240 Silent Bluetooth Mouse', 14.99],
    ['GOSIG GOLDEN Soft toy, dog\n$16.99 off, save $8.00\nRegular price: $24.99', 'GOSIG GOLDEN Soft toy, dog', 16.99],
    ['Hoodie Pouch\nf $34.95 Yc % % % YK rating\nJ\\ $17.00\n50% off + extra 15% in the app', 'Hoodie Pouch', 17],
    // A model number's digits don't count against a title, but OCR debris's marks still do.
    ['emm—— BY Pair it with (3) J\nClassic UGGfluff Throw, 50" x 70"\n$120.00', 'Classic UGGfluff Throw, 50" x 70"', 120],
    // A description sentence under a title in capitals isn't part of it, or the title.
    ['ADIDAS X COCA-COLA SAMBA OG SHOES\nSAMBA OG shoes in collaboration with Coca-Cola.\n\n$100', 'ADIDAS X COCA-COLA SAMBA OG SHOES', 100],
    // Spec lists, and a wrapped piece of one with an unopened ")", aren't names.
    ['Inland PLA 3D Printer Filament 1.0 kg Spool\nFilament Fabrication)\nApple M5 Pro 18-Core CPU; 48GB Unified Memory; 1TB Drive', 'Inland PLA 3D Printer Filament 1.0 kg Spool', null],
    // IKEA: a family name in capitals above the title starts it; a size and a slash of options are title words;
    // the series link and option picker under it aren't names.
    ['... > Storage & organization » Room dividers\nKALLAX\nShelf unit, white, 57 7/8x57 5/8 "\nMore from the KALLAX series\n% % & kr Jr 2666\n| $179.99\nChoose color: White ce', 'KALLAX Shelf unit, white, 57 7/8x57 5/8 "', 179.99],
    ['... > Armchairs & accent chairs » Leather armchairs\nPOANG\nArmchair, black/Grann black\nMore from the POANG series\n* hx Kx Ir 14\n-\n$299.00\nChoose cover: Grann black', 'POANG Armchair, black/Grann black', 299],
    // A store line with a slash isn't the title.
    ['Pickup at Main/Elm St\nLEGO(R) Classic Creative Suitcase 10713\n$19.99', 'Classic Creative Suitcase 10713', 19.99],
    // Brand initials start a title; dashes join its parts.
    ["UA Freedom Motion\nWomen's Ankle Leggings - $49.97 $55\nFast-Drying 9% OFF", 'UA Freedom Motion', 49.97],
    ['Disney Store / Toys & Plush\nLIMITED TIME OFFER\nStitch Plush — Lilo & Stitch — Mini\nBean Bag — 6"\n* kK kA 460)\n$1409 $11.99\nPay with VISA @&Pay PayPal’ Dfsszp GIFT carD', 'Stitch Plush — Lilo & Stitch — Mini Bean Bag — 6"', 11.99],
    // A bookstore's format and price beside the title: the title goes on under the price, without the format.
    ['Whale Harbor (2026 B&N Hardcover\n$29.00\nBook of the Year)\nBy Mary Beth Keane\nY x % KY 71 | Write a Review', 'Whale Harbor (2026 B&N Book of the Year)', 29],
    ['The Christmas Stocking ~~ Paperback\n$17.99\nMurders\nBy Denzil Meyrick', 'The Christmas Stocking Murders', 17.99],
    // A column right of the title ("You save", "Price when purchased online") ran into its lines.
    ['Visit the LEGO Store Now $16.00\nLEGO Classic Creative Suitcase 10713 Building Set with Yousave $3.99\nSorting Storage Case (213 Pieces) Price when purchased online ()', 'LEGO Classic Creative Suitcase 10713 Building Set with Sorting Storage Case (213 Pieces)', 16],
    // A sponsored ad and a trial offer ("Try 30 days for just $1!") hold other products' prices.
    ['Toniebox Lite now $47.99 Hottest toy for the holidays Sponsored\nGreat Value Classic Medium Roast Instant Coffee, 12 oz\nTry 30 days for just $1! Choose a plan at checkout.\nNow $8.48', 'Great Value Classic Medium Roast Instant Coffee, 12 oz', 8.48],
    // A loyalty line ("10 stamps = $5.") isn't the price; a row of book formats isn't the title.
    ['The Calamity Club: A Novel\nHardcover eBook Audiobook Large Print\n$18.00\nPremium Members save an extra 10% and all\nMembers collect stamps to save with Rewards. 10\nstamps = $5.', 'The Calamity Club: A Novel', 18],
    // Grocery and store furniture over the title.
    ['SNAP EBT Eligible\nKroger® Boneless Skinless Chicken Breasts\n$9.99\nLocated in AISLE 7 Everyday Low Price', 'Kroger® Boneless Skinless Chicken Breasts', 9.99],
  ];
  // A sentence's end: 5+ words or a wrapped piece starting lowercase; not a short title OCR put a "." after.
  const sentenceEnd = vm.runInContext('SENTENCE_END', context);
  for (const line of ['SAMBA OG shoes in collaboration with Coca-Cola.', '. one-of-a-kind candy experience.'])
    assert.ok(sentenceEnd.test(line), line);
  for (const line of ["Men's Running Shoes.", 'Gift Set of five, 3 lbs.']) assert.ok(!sentenceEnd.test(line), line);
  // Desktop furniture is never a name; a menu counts "iPad" as capitalised; a size with a fraction is a title's.
  const isNameLine = vm.runInContext('isNameLine', context);
  for (const line of ['Hear overview and reviews 00:56', 'Actual Color: Mussel Gray', 'Most Orders Ship within 24 Hours', '5th gen Visit the Amazon Echo Store', 'Save 20% with Trade-In', 'Low Price Guarantee', 'Pack Size: Single', 'Collect 29 points with IKEA Family', 'IKEA Family price', 'How do you want your item', 'Explore what you can get', 'Black Friday savings thru 11/30', 'Columbus Morse My Items Account', 'Universal Smart Integration: Stream content from Apple/Android devices', '3 Free shipping © Free 90-day returns', 'Freeshipping © Free Holiday returns', 'Hardcover eBook Audiobook Large Print', 'Paperback'])
    assert.ok(!isNameLine(line), line);
  assert.ok(vm.runInContext('isMenuLine', context)('Store Mac iPad iPhone Watch Vision AirPods TV & Home Entertainment Accessories Support'));
  // A home-improvement store's department bar is a menu, and an amount OCR finds in it (an icon or an offer) ranks
  // below the product's price (Lowe's "Design & Ideas $99 Maintenance" over "$4.99").
  const lowesMenu = 'Shop All Installations Deals Design & Ideas $99 Maintenance Appliances Bathroom Flooring Holiday';
  assert.ok(vm.runInContext('isMenuLine', context)(lowesMenu));
  assert.equal(
    context.test.screenshotOptions(`${lowesMenu}\nRTIC Outdoors 30-fl oz Stainless Steel Insulated Tumbler - White\n$4.99\nYou save $10.99\n`).prices[0].value,
    4.99
  );
  for (const line of ['Soft toy, shark, 39 ¼ "', 'Soft toy, shark, 39 % "', 'Side table, black-brown, 21 5/8x215/8 "'])
    assert.ok(isNameLine(line), line);
  for (const [text, name, price] of storePages) {
    const found = context.test.parseScreenshotText(text);
    assert.equal(found.name, name, text.slice(0, 40));
    assert.equal(found.price, price, text.slice(0, 40));
  }
  // The struck-through and regular prices are still offered, after the price to pay.
  assert.equal(
    JSON.stringify(context.test.screenshotOptions(storePages[5][0]).prices.map(p => p.value)),
    '[76.99,109.99]'
  );

  // Add from a screenshot fills the form, labels it TikTok Shop, and saves through the finish step.
  const png = { type: 'image/png' };
  context.test.openEditor('gifts', null, null, true);
  assert.match(element('fields').innerHTML, /id="screenshot-entry"/);
  resetForm();
  form.elements.url.value = '';
  form.elements.name.value = '';
  ocrText = tiktokText;
  await context.test.readScreenshot(png);
  assert.equal(form.elements.name.value, 'Stanley Quencher H2.0 FlowState Tumbler 40 oz, Rose Quartz');
  assert.equal(form.elements.store.value, 'TikTok Shop');
  assert.equal(form.elements.target.value, 12.99);
  assert.equal(element('paid-question').textContent, 'Did you pay $12.99?');
  assert.match(element('lookup-progress').textContent, /can be wrong/);
  element('paid-none').checked = true;
  await element('quick-save').onclick();
  element('paid-none').checked = false;
  const shotGift = rows
    .slice(2)
    .map(r => JSON.parse(r[1]))
    .find(g => g.store === 'TikTok Shop');
  assert.ok(shotGift, 'screenshot gift saved');
  assert.equal(shotGift.target, 12.99);
  assert.equal(shotGift.paid, null);
  assert.equal(shotGift.imageUrl, '');
  assert.equal(ocrWorkers, 1);
  // A desktop screenshot names the store from its address bar instead of assuming TikTok Shop.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.url.value = '';
  ocrText = desktopText;
  await context.test.readScreenshot(png);
  assert.equal(form.elements.name.value, 'Emerald Glitz');
  assert.equal(form.elements.store.value, 'Frost Buddy');
  assert.equal(form.elements.target.value, 27.99);
  element('lookup-dismiss').onclick();
  ocrText = tiktokText;
  // Logs timing and what was found, never the screenshot's text.
  const readLog = infos.find(([msg]) => msg === 'Screenshot read');
  assert.ok(readLog, 'logged the read');
  assert.equal(readLog[1].foundName, true);
  assert.equal(readLog[1].foundPrice, true);
  assert.equal(JSON.stringify(infos).includes('Stanley'), false);
  assert.equal(JSON.stringify(infos).includes('Emerald'), false);

  // A non-TikTok link keeps the store blank; the worker is reused.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  await context.test.readScreenshot(png);
  assert.equal(form.elements.store.value, '');
  assert.equal(ocrWorkers, 1);

  // Not an image, no product text, or a failed load: say so and offer manual entry; the next try loads again.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  await context.test.readScreenshot({ type: 'application/pdf' });
  assert.equal(element('edit-status').textContent, 'Choose an image file.');
  ocrText = '12:00\n~~~';
  await context.test.readScreenshot(png);
  assert.match(element('lookup-progress').textContent, /Couldn’t find product text/);
  assert.equal(element('lookup-manual').hidden, false);
  assert.equal(form.elements.name.value, 'A private test gift');
  assert.equal(warnings.filter(w => !/^(Skipping|Workbook search|Remembered workbook)/.test(w[0])).length, 1);
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  context.test.forgetOcr();
  ocrLoadFails = true;
  ocrText = tiktokText;
  await context.test.readScreenshot(png);
  assert.match(element('lookup-progress').textContent, /Couldn’t load the text reader/);
  await context.test.readScreenshot(png);
  assert.equal(form.elements.target.value, 12.99);

  // Pasting an image runs the same read; text pastes and the recipient editor are left alone.
  const paste = files => {
    const event = {
      clipboardData: { files },
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    docListeners.paste(event);
    return event;
  };
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.name.value = '';
  assert.equal(paste([]).prevented, false);
  assert.equal(form.elements.name.value, '');
  assert.equal(paste([{ type: 'image/png' }]).prevented, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(form.elements.name.value, 'Stanley Quencher H2.0 FlowState Tumbler 40 oz, Rose Quartz');
  assert.equal(paste([{ type: 'image/png' }]).prevented, false, 'no restart over the finish step');
  context.test.openEditor('recipient');
  assert.equal(paste([{ type: 'image/png' }]).prevented, false);
  // Phones paste with a button: an image on the clipboard runs the same read.
  context.test.openEditor('gifts', null, null, true);
  assert.match(element('fields').innerHTML, /id="paste-screenshot"[^>]*>[^]*Paste screenshot<\/button>/);
  assert.equal(element('paste-screenshot').hidden, false, 'shown when the clipboard can be read');
  resetForm();
  form.elements.name.value = '';
  clipboardItems = [{ types: ['text/plain', 'image/png'], getType: async type => ({ type }) }];
  await element('paste-screenshot').onclick();
  assert.equal(form.elements.name.value, 'Stanley Quencher H2.0 FlowState Tumbler 40 oz, Rose Quartz');
  // No picture, or the phone said no: the read doesn't start, and the reason shows.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.name.value = '';
  clipboardItems = [{ types: ['text/plain'], getType: async type => ({ type }) }];
  await context.test.pasteScreenshot();
  assert.equal(form.elements.name.value, '');
  assert.match(element('edit-status').textContent, /no picture on your clipboard/);
  clipboardError = Object.assign(Error('denied'), { name: 'NotAllowedError' });
  await context.test.pasteScreenshot();
  assert.match(element('edit-status').textContent, /Pasting wasn’t allowed/);
  clipboardError = null;
  clipboardItems = [];
  // After a failed fetch, a paste replaces the failure panel.
  productOk = false;
  productResponse = { error: 'TikTok Shop blocked the automatic lookup.' };
  await addFromLink();
  productOk = true;
  assert.equal(paste([{ type: 'image/png' }]).prevented, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(form.elements.name.value, 'Stanley Quencher H2.0 FlowState Tumbler 40 oz, Rose Quartz');
  assert.equal(element('lookup-screenshot').hidden, true);

  // An order page: the item price is the target, and "Did you pay" offers the order total (not the subtotal).
  const orderText =
    'Delivered on Nov 17, 2026 11:22AM\nYour order arrived at its final destination.\nSHOPNAME\n» Plush Reindeer Slippers Size 9 Warm Indoor House Shoes With Memory Foam\na 9, Brown\n$6.00 x1\nGet help\nShop Subtotal $6.00\nSell Sales tax $113\nAbout Shipping $7.99\nLegal Total $15.12';
  // Chrome's 2× read still dropped the point: "Total $1512" next to amounts with cents is $15.12; "$1,299" and a lone "$1500" stay whole.
  assert.equal(context.test.parseScreenshotText(orderText.replace('$15.12', '$1512')).total, 15.12);
  assert.equal(context.test.parseScreenshotText('Big TV set\n$1500').price, 1500);
  assert.equal(
    JSON.stringify(context.test.parseScreenshotText(orderText)),
    JSON.stringify({
      name: 'Plush Reindeer Slippers Size 9 Warm Indoor House Shoes With Memory Foam',
      price: 6,
      total: 15.12,
    })
  );
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.url.value = '';
  form.elements.target.value = '';
  ocrText = orderText;
  await context.test.readScreenshot(png);
  assert.equal(form.elements.target.value, 6);
  assert.equal(element('paid-question').textContent, 'Did you pay $15.12?');
  assert.match(element('lookup-progress').textContent, /Order total \$15\.12 includes tax and shipping/);
  ocrText = tiktokText;

  // Photo finder: a colourful block among text, a flat button and a small icon.
  const W = 400,
    H = 300,
    pixels = new Uint8ClampedArray(W * H * 4).fill(255);
  const paint = (x0, y0, w, h, colour) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) pixels.set(colour(x, y), (y * W + x) * 4);
  };
  paint(40, 50, 80, 80, (x, y) => [(x * 37) % 256, (y * 53) % 256, ((x + y) * 29) % 256, 255]);
  for (let y = 60; y < 200; y += 14) paint(150, y, 220, 6, () => [0, 0, 0, 255]);
  paint(150, 240, 120, 30, () => [254, 44, 85, 255]);
  paint(10, 10, 20, 20, (x, y) => [(x * 90) % 256, (y * 70) % 256, 120, 255]);
  assert.equal(
    JSON.stringify(context.test.findPhotoBox({ data: pixels, width: W, height: H })),
    JSON.stringify({ x: 40, y: 50, w: 80, h: 80 })
  );
  paint(40, 50, 80, 80, () => [255, 255, 255, 255]);
  assert.equal(
    context.test.findPhotoBox({ data: pixels, width: W, height: H }),
    null,
    'text, a flat button and an icon are not photos'
  );

  // Order-page layout (TikTok order details): the photo sits in a bordered card with its title 4px away and a divider
  // below, and its top is a pale wall. Growing through every textured tile merged it all into one too-wide region.
  const orderPage = orderPagePixels();
  const box = context.test.findPhotoBox(orderPage);
  assert.ok(box, 'the product photo on an order page is found');
  assert.ok(box.x >= 38 && box.x + box.w <= 122, `stays out of the title text: ${JSON.stringify(box)}`);
  assert.ok(
    box.y >= 58 && box.y + box.h <= 142 && box.h >= 56 && box.w >= 76,
    `covers the colourful photo: ${JSON.stringify(box)}`
  );
  // A short title beside the photo merges into a box that's still photo-shaped (124×80). The tight photo-only box inside
  // it must survive (it used to be dropped as a duplicate) and come first.
  const shortTitle = orderPagePixels(40);
  const top = context.test.findPhotoBox(shortTitle);
  assert.ok(top && top.x >= 38 && top.x + top.w <= 122, `photo without its title comes first: ${JSON.stringify(top)}`);

  // A grey product on a light grey photo frame has no colour at all, but it's a photo. The browser's two-toned bubbles
  // (a purple circle with a white letter) and text OCR read are not.
  const plainPage = () => new Uint8ClampedArray(W * H * 4).fill(255);
  const greyShot = plainPage();
  const paintOn = (target, x0, y0, w, h, colour) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) target.set(colour(x, y), (y * W + x) * 4);
  };
  paintOn(greyShot, 20, 20, 200, 200, () => [242, 242, 242, 255]);
  paintOn(greyShot, 70, 60, 100, 120, (x, y) => {
    const v = 60 + ((x * 13 + y * 7) % 120);
    return [v, v, v, 255];
  });
  paintOn(greyShot, 280, 40, 80, 80, () => [120, 60, 200, 255]);
  paintOn(greyShot, 305, 60, 30, 40, () => [255, 255, 255, 255]);
  const greyBox = context.test.findPhotoBox({ data: greyShot, width: W, height: H });
  assert.ok(
    greyBox && greyBox.x >= 66 && greyBox.x + greyBox.w <= 174 && greyBox.y >= 56 && greyBox.y + greyBox.h <= 184,
    `a grey product is found: ${JSON.stringify(greyBox)}`
  );
  assert.equal(
    vm.runInContext('findPhotoBoxes', context)({ data: greyShot, width: W, height: H }).length,
    1,
    'the two-toned bubble is not a photo'
  );
  // Text OCR read keeps a photo's box off it: a photo-like logo block under a word is not offered.
  const logoShot = plainPage();
  paintOn(logoShot, 220, 150, 120, 100, (x, y) => [(x * 37) % 256, (y * 53) % 256, ((x + y) * 29) % 256, 255]);
  assert.ok(context.test.findPhotoBox({ data: logoShot, width: W, height: H }));
  assert.equal(
    vm.runInContext('findPhotoBoxes', context)({ data: logoShot, width: W, height: H }, [
      { x0: 215, y0: 145, x1: 345, y1: 255 },
    ]).length,
    0
  );

  // A box inside a bigger one goes first only while it's at least half the bigger one's size: a smaller one is a
  // piece of the photo (a banner on it), not the photo without its surroundings.
  const tightFirst = vm.runInContext('tightFirst', context);
  const bigBox = { x: 0, y: 0, w: 100, h: 100 };
  assert.equal(
    JSON.stringify(tightFirst([bigBox, { x: 10, y: 10, w: 80, h: 80 }]).map(b => b.w)),
    '[80,100]',
    'a tighter box over most of it goes first'
  );
  assert.equal(
    JSON.stringify(tightFirst([bigBox, { x: 10, y: 10, w: 60, h: 30 }]).map(b => b.w)),
    '[100,60]',
    'a banner on the photo stays behind it'
  );
  // A region that ran from the photo into the details beside it splits at a gutter two tiles wide with no photo
  // tiles; a one-tile gap is inside the photo.
  const splitAtGutter = vm.runInContext('splitAtGutter', context);
  const gutterKinds = gap => {
    const kinds = new Uint8Array(20);
    for (let x = 0; x < 10; x++) if (!gap.includes(x)) kinds[x] = kinds[10 + x] = 2;
    return kinds;
  };
  const gutterRegion = { x0: 0, y0: 0, x1: 9, y1: 1, seeds: 0 };
  assert.equal(JSON.stringify(splitAtGutter(gutterRegion, gutterKinds([4, 5]), 10).map(part => [part.x0, part.x1])), '[[0,3],[6,9]]');
  assert.equal(splitAtGutter(gutterRegion, gutterKinds([4]), 10).length, 0);

  // Raised cents ("$39⁹⁸"): tall dollar digits with two small digits top-aligned after them. Their boxes are found
  // from the pixels and read again with digits only; the misread word in the text becomes "$39.98".
  const priceW = 200;
  const priceH = 120;
  // Dark boxes for glyphs: [x, y, w, h] each, on white.
  const glyphImage = glyphs => {
    const data = new Uint8ClampedArray(priceW * priceH * 4).fill(255);
    for (const [x0, y0, w, h] of glyphs)
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([20, 20, 20, 255], (y * priceW + x) * 4);
    return { data, width: priceW, height: priceH };
  };
  const dollarGlyphs = [
    [40, 30, 22, 50],
    [66, 30, 22, 50],
  ];
  const priceImage = glyphImage([...dollarGlyphs, [94, 30, 10, 22], [107, 30, 10, 22]]);
  const anchorWord = { text: '39°', bbox: { x0: 40, y0: 30, x1: 117, y1: 80 }, line: '39° 0\n' };
  const raisedPriceBoxes = vm.runInContext('raisedPriceBoxes', context);
  const raised = raisedPriceBoxes(priceImage, [anchorWord], 30);
  assert.equal(raised.length, 1);
  assert.ok(raised[0].dollars.left <= 40 && raised[0].dollars.left + raised[0].dollars.width >= 88);
  assert.ok(raised[0].cents.left >= 88 && raised[0].cents.top <= 30 && raised[0].cents.height < 40);
  // Ordinary text of one height has no raised cents, nor do small digits that aren't top-aligned ("2nd").
  const flatWord = { ...anchorWord, bbox: { x0: 40, y0: 30, x1: 116, y1: 80 } };
  assert.equal(raisedPriceBoxes(glyphImage([...dollarGlyphs, [94, 30, 22, 50]]), [flatWord], 30).length, 0);
  assert.equal(raisedPriceBoxes(glyphImage([...dollarGlyphs, [94, 58, 10, 22], [107, 58, 10, 22]]), [flatWord], 30).length, 0);
  // Big raised prices OCR reads with ordinary cents and wrong dollars ("$474.00" for "$174⁰⁰") or a "$" read as a
  // mark ("*649*", "\"79%") are measured too; a tall word counts even on a line with no "$" ("*1 1 4°%° 4 payments").
  // A raised "$" read as a digit ("34999" for "$49⁹⁹") and cents after a dash ("39-00" for "$139⁰⁰") too.
  for (const text of ['$474.00', '*649*', '"79%', '4°%°', '$QQoo', '34999', '39-00'])
    assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text, line: `${text} O\n` }], 30).length, 1, text);
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '*1', line: '*1 1 4 payments starting at\n' }], 30).length, 1);
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '*1', line: '*1 1 4 payments starting at\n' }], 65).length, 0);
  // Dollars a bit shorter than a text line still count (Amazon's "$39⁹⁹" digits stand 41 px on 44 px lines).
  assert.equal(raisedPriceBoxes(priceImage, [anchorWord], 55).length, 1, 'dollars at 0.9 of a line');
  // A raised price's own word can be short among many taller number words (Lowe's "99" was eighth tallest).
  const tallDecoys = Array.from({ length: 8 }, (_, i) => ({
    text: '$1',
    bbox: { x0: 150, y0: 90 + i, x1: 160, y1: 119 },
    line: '$1 off\n',
  }));
  const shortAnchor = { ...anchorWord, text: '98', bbox: { x0: 94, y0: 30, x1: 117, y1: 52 }, line: '98 off\n' };
  assert.equal(raisedPriceBoxes(priceImage, [...tallDecoys, shortAnchor], 30).length, 1, 'ninth tallest anchor');
  // A big "$" standing over the digits, above and below, is kept with the dollars, even touching the first digit
  // (Lowe's bold "$39⁹⁸": "$3" is one glyph, taller than the "9"); the dollars read drops it.
  const signWord = { ...anchorWord, bbox: { x0: 64, y0: 28, x1: 125, y1: 82 } };
  const signed = raisedPriceBoxes(glyphImage([[14, 22, 48, 64], [66, 30, 30, 50], [100, 30, 10, 22], [113, 30, 10, 22]]), [signWord], 30);
  assert.equal(signed.length, 1);
  assert.ok(signed[0].dollars.left <= 14, 'the "$3" glyph is in the dollars box');
  // A taller glyph that doesn't stand below the digits (a capital letter before them) isn't a "$".
  const lettered = raisedPriceBoxes(glyphImage([[14, 5, 22, 75], [40, 30, 22, 50], [66, 30, 22, 50], [94, 30, 10, 22], [107, 30, 10, 22]]), [anchorWord], 30);
  assert.ok(lettered[0].dollars.left > 30, 'the letter is left out');
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: 'Size' }], 30).length, 0);
  // A number before a fraction is a size whose small numerator looks like raised cents ("Doll – 14 1/2\"").
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '14', line: 'Cinderella Plush Doll — 14 1/2"\n' }], 30).length, 0);
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '$14', line: '$14 1 week\n' }], 30).length, 1, 'no fraction');
  // A count before "Ratings" (Chewy's "8687 Ratings" beside the stars) isn't a price either.
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '8687', line: '4.6 8687 Ratings 38 Answered Questions\n' }], 30).length, 0);
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '47', line: 'Yk Kk kh 47 (13) SKU: 2004901\n' }], 30).length, 0, 'a rating');
  // A size with its inch mark after a title's dash ("Cinderella Singing Doll — 11\"") isn't a price; a price whose
  // raised cents read as a quote mark still is.
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '11"', line: 'Cinderella Singing Doll — 11"\n' }], 30).length, 0, 'a size');
  assert.equal(raisedPriceBoxes(priceImage, [{ ...anchorWord, text: '11"', line: 'Now 11"\n' }], 30).length, 1, 'no dash');
  // A small top-aligned glyph right after the cents is the next word ("$104⁹⁴/bundle"), not a third cents digit.
  const slashed = raisedPriceBoxes(glyphImage([...dollarGlyphs, [94, 30, 10, 22], [107, 30, 10, 22], [120, 30, 6, 20]]), [anchorWord], 30);
  assert.equal(slashed.length, 1);
  assert.ok(slashed[0].cents.left + slashed[0].cents.width <= 121, 'the slash is left out of the cents');
  // The worker reads each box with a digits-only whitelist and is set back to normal afterwards.
  const settings = [];
  const reads = [];
  const raisedWorker = {
    async setParameters(parameters) {
      settings.push(parameters);
    },
    async recognize(page, { rectangle }) {
      reads.push(rectangle);
      return { data: { text: rectangle.left < 90 ? '39\n' : '98\n' } };
    },
  };
  const pricePage = { width: priceW, height: priceH, getContext: () => ({ getImageData: () => priceImage }) };
  const ocrData = {
    text: 'Limit 2 per order\n39° 0\n',
    blocks: [{ paragraphs: [{ lines: [{ text: '39° 0\n', words: [anchorWord] }] }] }],
  };
  const withRaisedCents = vm.runInContext('withRaisedCents', context);
  assert.equal(await withRaisedCents(raisedWorker, pricePage, ocrData, 30), 'Limit 2 per order\n$39.98 0\n');
  assert.equal(reads.length, 2);
  assert.equal(settings[0].tessedit_char_whitelist, '$0123456789', 'dollars: a big "$" may be in the box');
  assert.equal(settings[1].tessedit_char_whitelist, '0123456789', 'cents: digits only');
  // The dollars' "$" is dropped; read as a digit it would have been "439".
  raisedWorker.recognize = async (page, { rectangle }) => ({ data: { text: rectangle.left < 90 ? '$39\n' : '98\n' } });
  assert.equal(await withRaisedCents(raisedWorker, pricePage, ocrData, 30), 'Limit 2 per order\n$39.98 0\n');
  // Tesseract.js's defaults: all characters, one block (PSM 6). Another mode changes every later read.
  assert.equal(
    JSON.stringify(settings.at(-1)),
    JSON.stringify({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' }),
    'the worker is set back to its defaults'
  );
  // A part that doesn't read as digits leaves the text alone, and a failing read still resets the worker.
  raisedWorker.recognize = async () => ({ data: { text: 'S8' } });
  assert.equal(await withRaisedCents(raisedWorker, pricePage, ocrData, 30), ocrData.text);
  raisedWorker.recognize = async () => {
    throw Error('read failed');
  };
  settings.length = 0;
  await assert.rejects(withRaisedCents(raisedWorker, pricePage, ocrData, 30), /read failed/);
  assert.equal(settings.at(-1).tessedit_char_whitelist, '');
  // Without a worker that takes settings (the test stand-in), the text is used as read.
  assert.equal(await withRaisedCents({}, pricePage, ocrData, 30), ocrData.text);

  // Big prices OCR read nothing for (Costco "$59⁹⁹", Dell "$19.99"): rows of tall glyphs no confident word covers
  // are read again; only a "$" read is kept, on its own line after the nearest word above it.
  const unreadPriceRows = vm.runInContext('unreadPriceRows', context);
  const titleWord = { text: 'Mouse', confidence: 95, bbox: { x0: 40, y0: 2, x1: 120, y1: 20 }, line: 'Dell Mouse\n' };
  const unreadImage = glyphImage([[40, 30, 20, 50], [64, 30, 22, 50], [90, 30, 22, 50], [116, 30, 10, 22], [129, 30, 10, 22]]);
  const unreadRows = unreadPriceRows(unreadImage, [titleWord], 30);
  assert.equal(unreadRows.length, 1);
  assert.ok(unreadRows[0].raised.dollars && unreadRows[0].raised.cents, 'raised rows keep their parts');
  assert.equal(unreadPriceRows(unreadImage, [titleWord], 40).length, 0, 'not tall enough');
  const readWord = { text: '$5999', confidence: 90, bbox: { x0: 38, y0: 28, x1: 140, y1: 82 }, line: '$5999\n' };
  assert.equal(unreadPriceRows(unreadImage, [readWord], 30).length, 0, 'OCR read it');
  const unreadPage = { width: priceW, height: priceH, getContext: () => ({ getImageData: () => unreadImage }) };
  const unreadData = { blocks: [{ paragraphs: [{ lines: [{ text: 'Dell Mouse\n', words: [titleWord] }] }] }] };
  const withUnreadPrices = vm.runInContext('withUnreadPrices', context);
  const unreadWorker = { async setParameters(parameters) { settings.push(parameters); }, recognize: async () => ({ data: { text: '$5999\n' } }) };
  settings.length = 0;
  assert.equal(await withUnreadPrices(unreadWorker, unreadPage, unreadData, 30, 'Dell Mouse\nCompare\n'), 'Dell Mouse\n$59.99\nCompare\n');
  assert.equal(settings.at(-1).tessedit_pageseg_mode, '6', 'the worker is set back to its defaults');
  unreadWorker.recognize = async () => ({ data: { text: '5999' } });
  assert.equal(await withUnreadPrices(unreadWorker, unreadPage, unreadData, 30, 'Dell Mouse\n'), 'Dell Mouse\n', 'no "$", no price');
  assert.equal(await withUnreadPrices({}, unreadPage, unreadData, 30, 'Dell Mouse\n'), 'Dell Mouse\n');
  // A raised row is read part by part: read as one line, Best Buy's "$948⁹⁹" came out "$9.48".
  unreadWorker.recognize = async (page, { rectangle }) => ({
    data: { text: rectangle.width > 100 ? '$9.48\n' : rectangle.left < 110 ? '$948\n' : '99\n' },
  });
  assert.equal(await withUnreadPrices(unreadWorker, unreadPage, unreadData, 30, 'Dell Mouse\n'), 'Dell Mouse\n$948.99\n');
  // A price OCR read as a low-confidence word the raised-cents pass measures isn't read a second time.
  unreadWorker.recognize = async () => ({ data: { text: '$17.40' } });
  const lowWord = { ...readWord, confidence: 20 };
  const lowData = { blocks: [{ paragraphs: [{ lines: [{ text: 'Dell Mouse\n', words: [titleWord] }, { text: '$5999\n', words: [lowWord] }] }] }] };
  assert.equal(await withUnreadPrices(unreadWorker, unreadPage, lowData, 30, 'Dell Mouse\n$59.99\n'), 'Dell Mouse\n$59.99\n');

  // A price OCR garbled with low confidence (Barnes & Noble's "$78.00" read "800" beside a phone title) is read again
  // in its box as a block; a whole price found there takes the word's place, so the line count stays.
  const withGarbledPrices = vm.runInContext('withGarbledPrices', context);
  const garbledWord = { text: '800', confidence: 16, bbox: { x0: 100, y0: 30, x1: 150, y1: 80 }, line: 'of the Rings Boxed Set: 800\n' };
  const garbledData = words => ({ blocks: [{ paragraphs: [{ lines: [{ text: garbledWord.line, words }] }] }] });
  const garbledWorker = {
    async setParameters(parameters) {
      settings.push(parameters);
    },
    recognize: async () => ({ data: { text: '(Paperback)\n$78.00\n' } }),
  };
  const garbledText = 'The Hobbit and The Lord\nof the Rings Boxed Set: 800\nThe Hobbit\n';
  settings.length = 0;
  assert.equal(
    await withGarbledPrices(garbledWorker, unreadPage, garbledData([garbledWord]), garbledText),
    'The Hobbit and The Lord\nof the Rings Boxed Set: $78.00\nThe Hobbit\n'
  );
  assert.equal(settings.at(-1).tessedit_char_whitelist, '', 'the worker is set back to its defaults');
  // A confident word, or a low-confidence word that isn't digit-like, isn't read again.
  assert.equal(await withGarbledPrices(garbledWorker, unreadPage, garbledData([{ ...garbledWord, confidence: 90 }]), garbledText), garbledText);
  assert.equal(await withGarbledPrices(garbledWorker, unreadPage, garbledData([{ ...garbledWord, text: 'Set:' }]), garbledText), garbledText);
  // A read with no whole price (no cents) changes nothing.
  garbledWorker.recognize = async () => ({ data: { text: '(Paperback)\n$78\n' } });
  assert.equal(await withGarbledPrices(garbledWorker, unreadPage, garbledData([garbledWord]), garbledText), garbledText);

  // A price on a light coloured badge with dark text (Kroger's and Publix's yellow, lost on the grey copy) is found
  // in colour and read on its own; a button with white text on a dark colour isn't a badge.
  const badgeImage = (fill, textColour) => {
    const width = 200;
    const height = 100;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const set = (x, y, [red, green, blue]) => data.set([red, green, blue, 255], (y * width + x) * 4);
    for (let y = 20; y <= 60; y++)
      for (let x = 20; x <= 120; x++) set(x, y, x >= 40 && x <= 100 && y >= 28 && y <= 52 && x % 4 < 2 ? textColour : fill);
    return { width, height, data };
  };
  const badgeBoxes = vm.runInContext('badgeBoxes', context);
  const yellowBadge = badgeImage([245, 215, 40], [30, 30, 30]);
  assert.equal(JSON.stringify(badgeBoxes(yellowBadge, 30)), JSON.stringify([{ x0: 20, y0: 20, x1: 120, y1: 60 }]));
  assert.equal(badgeBoxes(badgeImage([40, 90, 200], [255, 255, 255]), 30).length, 0, 'a blue button');
  assert.equal(badgeBoxes(yellowBadge, 60).length, 0, 'shorter than a text line');
  // Digits as tall as the badge cut its colour into pieces side by side: they are one badge.
  const cutBadge = badgeImage([245, 215, 40], [30, 30, 30]);
  for (let y = 20; y <= 60; y++) for (let x = 60; x <= 63; x++) cutBadge.data.set([30, 30, 30, 255], (y * 200 + x) * 4);
  assert.equal(JSON.stringify(badgeBoxes(cutBadge, 30)), JSON.stringify([{ x0: 20, y0: 20, x1: 120, y1: 60 }]));
  const withBadgePrices = vm.runInContext('withBadgePrices', context);
  const badgeCanvas = { width: 200, height: 100, getContext: () => ({ getImageData: () => yellowBadge }) };
  const createElement = context.document.createElement;
  context.document.createElement = () => ({ getContext: () => ({ drawImage() {} }) });
  const badgeTitle = { text: 'Breasts', confidence: 95, bbox: { x0: 20, y0: 2, x1: 120, y1: 16 }, line: 'Chicken Breasts\n' };
  const badgeData = { blocks: [{ paragraphs: [{ lines: [{ text: 'Chicken Breasts\n', words: [badgeTitle] }] }] }] };
  const badgeWorker = { ...garbledWorker, recognize: async () => ({ data: { text: '$9.99\n' } }) };
  settings.length = 0;
  assert.equal(await withBadgePrices(badgeWorker, badgeCanvas, badgeData, 30, 'Chicken Breasts\n$3.33/lb\n'), 'Chicken Breasts\n$9.99\n$3.33/lb\n');
  assert.equal(settings[0].tessedit_char_whitelist, '$.,0123456789');
  assert.equal(settings.at(-1).tessedit_char_whitelist, '', 'the worker is set back to its defaults');
  // On a page read at twice the size, word boxes are halved to match the colour image.
  const doubled = { ...badgeTitle, bbox: { x0: 40, y0: 50, x1: 240, y1: 70 } };
  const doubledData = { blocks: [{ paragraphs: [{ lines: [{ text: 'Chicken Breasts\n', words: [doubled] }] }] }] };
  assert.equal(await withBadgePrices(badgeWorker, badgeCanvas, doubledData, 60, 'Chicken Breasts\nCompare\n', 2), 'Chicken Breasts\n$9.99\nCompare\n');
  // A read that isn't a whole "$" price, or a badge OCR already read as a price, adds nothing.
  badgeWorker.recognize = async () => ({ data: { text: 'See eligible items\n' } });
  assert.equal(await withBadgePrices(badgeWorker, badgeCanvas, badgeData, 30, 'Chicken Breasts\n'), 'Chicken Breasts\n');
  badgeWorker.recognize = async () => ({ data: { text: '$9.99\n' } });
  const readBadge = { text: '$9.99', confidence: 90, bbox: { x0: 30, y0: 25, x1: 110, y1: 55 }, line: '$9.99\n' };
  const readData = { blocks: [{ paragraphs: [{ lines: [{ text: 'Chicken Breasts\n', words: [badgeTitle] }, { text: '$9.99\n', words: [readBadge] }] }] }] };
  assert.equal(await withBadgePrices(badgeWorker, badgeCanvas, readData, 30, 'Chicken Breasts\n$9.99\n'), 'Chicken Breasts\n$9.99\n');
  context.document.createElement = createElement;


  // Photos: http(s) links, or an inline JPEG that fits a cell; nothing else.
  const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  assert.equal(context.test.validImage(jpeg), jpeg);
  assert.equal(context.test.validImage('https://example.com/a.jpg'), 'https://example.com/a.jpg');
  for (const bad of [
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'javascript:alert(1)',
    'data:image/jpeg;base64,' + 'A'.repeat(40000),
    'data:image/jpeg;base64,AA"onerror=x',
  ])
    assert.equal(context.test.validImage(bad), '', bad.slice(0, 30));
  const withPhoto = JSON.parse(JSON.stringify(list));
  withPhoto.gifts.push({
    id: 'photo-gift',
    name: 'Photo gift',
    recipientIds: [],
    status: 'Searching',
    store: 'TikTok Shop',
    paid: null,
    target: 6,
    url: '',
    imageUrl: jpeg,
    notes: '',
    icon: '🎁',
  });
  assert.equal(context.test.validate(withPhoto).gifts.at(-1).imageUrl, jpeg);
  withPhoto.gifts.at(-1).imageUrl = 'data:text/html;base64,PHNjcmlwdD4=';
  assert.throws(() => context.test.validate(withPhoto), /Image links/);

  // In a browser: small text is read again at 2×, and the photo is cropped into the image field.
  const drawn = [];
  const fakeCanvas = () => ({
    width: 0,
    height: 0,
    getContext() {
      const canvas = this;
      return {
        set fillStyle(v) {},
        set imageSmoothingQuality(v) {},
        fillRect() {},
        drawImage(...args) {
          drawn.push({ canvas: canvas.width + 'x' + canvas.height, args: args.length });
        },
        getImageData: () => ({ data: pixels, width: W, height: H }),
        createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
        putImageData(image) {
          canvas.put = image;
        },
      };
    },
    toDataURL: (type, quality) => {
      assert.equal(type, 'image/jpeg');
      return jpeg;
    },
  });
  paint(40, 50, 80, 80, (x, y) => [(x * 37) % 256, (y * 53) % 256, ((x + y) * 29) % 256, 255]);
  context.Blob = class Blob {};
  context.createImageBitmap = async () => ({ width: W, height: H, close() {} });
  context.document.createElement = tag => {
    assert.equal(tag, 'canvas');
    return fakeCanvas();
  };
  const shotFile = Object.assign(new context.Blob(), { type: 'image/png', size: 1234 });
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.url.value = '';
  ocrCalls.length = 0;
  ocrSettings.length = 0;
  ocrLineHeight = 13;
  await context.test.readScreenshot(shotFile);
  assert.equal(ocrCalls.length, 3, 'small text is read twice, then a wide shot once more for its layout');
  // The layout read (psm 3) comes last, at full size, and the worker is set back to its defaults.
  assert.equal(JSON.stringify(ocrSettings[0]), JSON.stringify({ tessedit_pageseg_mode: '3', readsBefore: 2 }));
  assert.equal(
    JSON.stringify(ocrSettings[1]),
    JSON.stringify({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6', readsBefore: 3 })
  );
  assert.equal(ocrCalls[2], ocrCalls[0], 'the full-size grey page');
  // Text is read from a grey copy (each pixel's darkest channel); the photo still comes from the colour image.
  const greyPixel = [...ocrCalls[0].put.data.slice(4 * (60 * W + 60), 4 * (60 * W + 60) + 4)];
  const colourPixel = [...pixels.slice(4 * (60 * W + 60), 4 * (60 * W + 60) + 4)];
  const darkest = Math.min(...colourPixel.slice(0, 3));
  assert.equal(JSON.stringify(greyPixel), JSON.stringify([darkest, darkest, darkest, 255]));
  assert.notEqual(colourPixel[0], colourPixel[1], 'the colour image is untouched');
  assert.equal(ocrCalls[1].width, W * 2);
  assert.equal(form.elements.imageUrl.value, jpeg);
  assert.ok(
    drawn.some(d => d.canvas === '80x80' && d.args === 9),
    'crops the found box'
  );
  assert.equal(infos.at(-1)[1].scaled, true);
  assert.equal(infos.at(-1)[1].photoChars, jpeg.length);
  assert.match(element('pick-photo-list').innerHTML, /<img class="pick-photo" src="data:image\/jpeg;base64,/);
  assert.match(element('pick-photo-list').innerHTML, /value="1" >No photo/);
  assert.match(element('lookup-fields').innerHTML, /<img class="lookup-thumb" src="data:image\/jpeg;base64,/);
  assert.match(element('edit-photo').innerHTML, /src="data:image\/jpeg;base64,/);
  element('pick-photo-list').querySelector = () => ({ value: '1' });
  element('review-details').onclick();
  assert.equal(form.elements.imageUrl.value, '');
  assert.equal(element('edit-photo').hidden, true, 'no photo picked: no large photo');
  element('pick-photo-list').querySelector = () => ({});
  // Large text is read once; an existing image link is kept.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.imageUrl.value = 'https://example.com/kept.jpg';
  ocrCalls.length = 0;
  ocrSettings.length = 0;
  ocrLineHeight = 40;
  context.createImageBitmap = async () => ({ width: W, height: W + 1, close() {} });
  await context.test.readScreenshot(shotFile);
  assert.equal(ocrCalls.length, 1);
  assert.equal(ocrSettings.length, 0, 'a tall (phone) shot is read once, as one block, the default');
  // Names come from the layout read first (desktop columns kept apart), prices only from the single-block read.
  const readOptions = vm.runInContext('readOptions', context);
  const blockText = 'Home Toys Gifts Sale LEGO Classic Creative Suitcase Free pickup today\n$1189 reg $15.89\n';
  const layoutText = 'Home Toys Gifts Sale\nLEGO Classic Creative Suitcase 10713\n$1 1 89\n';
  const merged = readOptions(blockText, layoutText);
  assert.equal(merged.names[0].text, 'LEGO Classic Creative Suitcase 10713');
  assert.equal(JSON.stringify(merged.prices), JSON.stringify(context.test.screenshotOptions(blockText).prices));
  assert.ok(merged.names.length <= 3);
  assert.equal(JSON.stringify(readOptions(blockText, '')), JSON.stringify(context.test.screenshotOptions(blockText)));
  // When the single block found no price at all, the layout read's prices are used (Disney's red sale price).
  assert.equal(readOptions('Minnie Mouse Ear Headband\n4.3 (9)\n', 'Minnie Mouse Ear Headband\n$3899 $23.39\n').prices[0].value, 23.39);
  // A piece of the bookmarks bar that the layout read split off is no name.
  const barBlock = 'Item page\nshop.example.com/p/tech-helix-short-sleeve\nFamily Photos | Home Server Notes... Garden Planner Weekly Budget Recipes... Maps Music Travel All Bookmarks\nTech Helix Short Sleeve Shirt\n$35.00\n';
  const barLayout = 'Family Photos Home Server Garden Planner Weekly Budget\n\nSign in\n\nTech Helix Short Sleeve Shirt\n$35.00\n';
  assert.equal(readOptions(barBlock, barLayout).names[0].text, 'Tech Helix Short Sleeve Shirt');
  assert.ok(!readOptions(barBlock, barLayout).names.some(name => name.text.startsWith('Family Photos')));
  // A layout piece of a title the single block read whole gives way to the whole title.
  const wholeBlock = 'Beats Solo 4 — On-Ear Wireless Headphones — Slate Blue\n$129.99\n';
  const pieceLayout = 'Beats Solo 4 — On-Ear Wireless\n\n\nHeadphones — Slate Blue\n$129.99\n';
  assert.equal(readOptions(wholeBlock, pieceLayout).names[0].text, 'Beats Solo 4 — On-Ear Wireless Headphones — Slate Blue');
  assert.notEqual(context.test.screenshotOptions(blockText).names[0]?.text, merged.names[0].text, 'the layout read changes the name');

  // A side column beside a phone page's title (Barnes & Noble: format and price on the right) puts a word at the end
  // of each title line after a wide gap. Names come from the text without those tails; prices still from all of it.
  const withoutColumnTails = vm.runInContext('withoutColumnTails', context);
  const ocrLine = (...words) => ({
    text: words.map(([text]) => text).join(' ') + '\n',
    words: words.map(([text, x0, x1, height = 56]) => ({ text, bbox: { x0, y0: 0, x1, y1: height } })),
  });
  const columnData = {
    blocks: [{ paragraphs: [{ lines: [
      ocrLine(['Dlenzp', 100, 268], ['store,', 280, 407], ['B', 560, 600]),
      ocrLine(['The', 50, 167], ['Unlikely', 189, 459], ['Tale', 476, 609], ['of', 632, 699], ['BN', 1101, 1154]),
      ocrLine(['Exclusive', 940, 1150, 30]),
      ocrLine(['Chase', 52, 247], ['and', 270, 393], ['Finnegan', 412, 719], ['soo', 922, 1155, 106]),
      ocrLine(['By', 50, 100], ['Jane', 120, 230], ['Doe', 250, 340]),
    ] }] }],
  };
  const columnText = 'Dlenzp store, B\nThe Unlikely Tale of BN\nExclusive\nChase and Finnegan soo\nBy Jane Doe\n$9.99\n';
  assert.equal(
    withoutColumnTails(columnData, columnText),
    'Dlenzp store, B\n\nThe Unlikely Tale of\nChase and Finnegan\nBy Jane Doe\n$9.99\n',
    'tails cut, the column line gives its place to the title, a single stray tail stays'
  );
  const columnOptions = readOptions(columnText, '', withoutColumnTails(columnData, columnText));
  assert.equal(columnOptions.names[0].text, 'The Unlikely Tale of Chase and Finnegan');
  assert.equal(columnOptions.prices[0].value, 9.99);
  assert.equal(withoutColumnTails({}, columnText), columnText, 'no words, no change');
  // A names text with other lines than the text is ignored.
  assert.equal(JSON.stringify(context.test.screenshotOptions(columnText, 'x')), JSON.stringify(context.test.screenshotOptions(columnText)));

  // A box set's title goes on after its colon even when the subtitle repeats its words, and its " / " lines aren't
  // a breadcrumb once a title has started; a breadcrumb still never starts one.
  const boxSet = context.test.screenshotOptions(
    'Books / Science Fiction & Fantasy /\nBestseller\nThe Hobbit and The Lord\nof the Rings Boxed Set:\nThe Hobbit / The\nFellowship of the Ring\nBy J. R. R. Tolkien\n$78.00\n'
  );
  assert.equal(boxSet.names[0].text, 'The Hobbit and The Lord of the Rings Boxed Set The Hobbit / The Fellowship of the Ring');
  assert.ok(!boxSet.names.some(name => name.text.startsWith('Books')));
  // A title's parenthetical wrapped onto lines of its own continues it; a review count "(0)" doesn't.
  assert.equal(
    context.test.screenshotOptions("Chase and Finnegan\n(B&N Exclusive Edition)\n(2026 B&N Children's\nBook of the Year)\n$9.99\n").names[0].text,
    "Chase and Finnegan Exclusive Edition) 2026 B&N Children's Book of the Year)"
  );
  assert.equal(context.test.screenshotOptions('Floral Square Scarf\n(0) Write a \\\\piew\n$39.50\n').names[0].text, 'Floral Square Scarf');
  // A feature bullet ("+ Each image …") and a wrapped description line ("compartments to organize, …") start no
  // title; a short lower-case label ("days hours mins secs") still may.
  const bulleted = context.test.screenshotOptions(
    'Ceaco Multipack Disney Puzzle for Children\n$10.00\nKey item features\n\n+ Bonus Poster Included With Every Set\n\ncompartments to organize, store, and transport pieces\n'
  );
  assert.ok(!bulleted.names.some(name => /Bonus|^compartments/.test(name.text)), JSON.stringify(bulleted.names));
  assert.ok(isNameLine('days hours mins secs'));
  // A line after one that leaves its sentence open ("… Stream content from") goes on with it: no title starts.
  const openSentence = context.test.screenshotOptions('VIZIO Quantum Smart TV\n$187.00\nUniversal Smart Integration: Stream content from\n\nApple Android devices via AirPlay Google Cast\n');
  assert.ok(!openSentence.names.some(name => name.text.startsWith('Apple Android')), JSON.stringify(openSentence.names));
  // A title may repeat its words with a comma or "for" between; a bar of names may not.
  assert.ok(!vm.runInContext('isMenuLine', context)('Sound Bar for TV, 2-in-1 Detachable Sound Bar with'));
  // A page read with a blank line between its lines: a line left open goes on past the blank one, also in a title
  // joined across one ("Belkin BoostCharge Slim" / "Magnetic Power Bank 5K with" / "Stand").
  assert.equal(
    context.test.screenshotOptions(
      'Amazon Echo Dot (5th gen), Vibrant sounding speaker,\n\nGreat for bedrooms, dining rooms and offices, Designed for\n\nAlexa+, Charcoal\nVisit the Amazon Echo Store\n4.7 (203,722)\n$39.99\n'
    ).names[0].text,
    'Amazon Echo Dot (5th gen), Vibrant sounding speaker Great for bedrooms, dining rooms and offices, Designed for Alexa+, Charcoal'
  );
  assert.equal(
    context.test.screenshotOptions('Only at Apple\n\nBelkin BoostCharge Slim\n\nMagnetic Power Bank 5K with\n\nStand\n\n$49.95\n').names[0].text,
    'Belkin BoostCharge Slim Magnetic Power Bank 5K with Stand'
  );
  // A store's urgent call before a title on its line ("Better Hurry!") is dropped; the title is a name.
  assert.equal(vm.runInContext('cleanOcrLine', context)("Better Hurry! Women's Petite Max 600 Down Long Maxi"), "Women's Petite Max 600 Down Long Maxi");
  assert.ok(isNameLine(vm.runInContext('cleanOcrLine', context)("Better Hurry! Women's Petite Max 600 Down Long Maxi")));
  // A menu bar with dropdown carets as read ("… ~ Computers & Accessories ~~ Services v Support ~") is no title.
  assert.equal(
    context.test.screenshotOptions(
      'Artificial Intelligence IT Infrastructure ~ Computers & Accessories ~~ Services v Support ~\n\nDell Pro 7 EcoLoop Slim Backpack 16 - CP7625S\n4.4 (153)\n'
    ).names[0].text,
    'Dell Pro 7 EcoLoop Slim Backpack 16 - CP7625S'
  );
  // A was price with what's saved under it, when the price itself wasn't read: the difference is offered first;
  // a price on the page that equals it isn't offered twice, and a price that was read still leads.
  assert.equal(context.test.screenshotOptions('Dell Pro 7 Backpack\nEstimated Value $84.99\nSave $5.00\n').prices[0].value, 79.99);
  assert.equal(
    context.test.screenshotOptions('Dell Pro 7 Backpack\nEstimated Value $84.99\n$79.99\nSave $5.00\n').prices.filter(price => price.value === 79.99).length,
    1
  );
  // A question is page talk, unless it's a title-case first part with more after it ("Is This a Plum? A Peek-…").
  assert.ok(isNameLine('Is This a Plum? A Peek-Through Picture Book'));
  for (const line of ['Need a gift sooner? Send an Amazon Gift Card', 'This isn’t your usual address. Is this right?', 'Does it have a headphone jack?'])
    assert.ok(!isNameLine(line), line);
  // A word hyphenated at a line's end goes on past the price alone in the column beside it, and an icon read as a
  // short line with no letters (". [1] .") doesn't end the title.
  assert.equal(
    context.test.screenshotOptions(
      "Is This a Plum? A Peek-\n$19.99\nThrough Picture Book\n. [1] .\n(2026 B&N Children's Gift\nBook of the Year)\nBy Dan Ojari\n"
    ).names[0].text,
    "Is This a Plum? A Peek-Through Picture Book 2026 B&N Children's Gift Book of the Year)"
  );
  // A checkout step ("Step 2 of 3") is page furniture.
  assert.ok(!isNameLine('Customize your accessory Step2of3'));
  // A failed layout read gives no text, and the worker is still set back.
  const layoutSettings = [];
  const failingWorker = {
    async setParameters(parameters) {
      layoutSettings.push(parameters);
    },
    async recognize() {
      throw Error('layout failed');
    },
  };
  assert.equal(await vm.runInContext('readLayout', context)(failingWorker, {}), '');
  assert.equal(layoutSettings.at(-1).tessedit_pageseg_mode, '6');
  assert.equal(form.elements.imageUrl.value, 'https://example.com/kept.jpg');
  delete context.createImageBitmap;

  // Options: each plausible name and price is offered, best first; the finish step lists them.
  const opts = context.test.screenshotOptions(orderText);
  assert.equal(opts.names[0].text, 'Plush Reindeer Slippers Size 9 Warm Indoor House Shoes With Memory Foam');
  assert.ok(opts.names.length > 1 && opts.names.length <= 3);
  assert.equal(JSON.stringify(opts.prices.map(p => p.value)), '[6,15.12,1.13,7.99]');
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.url.value = '';
  ocrText = orderText;
  await context.test.readScreenshot(png);
  assert.equal(element('shot-choices').hidden, false);
  assert.match(
    element('pick-name-list').innerHTML,
    /value="0" checked><span title="Plush Reindeer[^"]*">Plush Reindeer/
  );
  assert.match(element('pick-price-list').innerHTML, /value="1" >\$15\.12/);

  // Picking another option fills it in, and the ranker learns from it (weights only, in this browser).
  const choose = (id, value) => {
    element(id).querySelector = () => ({ value: String(value) });
  };
  const runnerUp = opts.names[1].text;
  let rounds = 0;
  while (context.test.screenshotOptions(orderText).names[0].text !== runnerUp && rounds < 8) {
    context.test.openEditor('gifts', null, null, true);
    resetForm();
    form.elements.url.value = '';
    await context.test.readScreenshot(png);
    const now = context.test.screenshotOptions(orderText).names.findIndex(n => n.text === runnerUp);
    choose('pick-name-list', now);
    choose('pick-price-list', 0);
    element('paid-none').checked = true;
    element('review-details').onclick();
    element('paid-none').checked = false;
    assert.equal(form.elements.name.value, runnerUp);
    rounds++;
  }
  assert.ok(rounds >= 1 && rounds < 8, `learned within ${rounds} picks`);
  const learned = JSON.parse(storage.get('santas-workshop-ocr-weights-v1'));
  assert.equal(learned.name.length, 8);
  assert.equal(JSON.stringify(learned).includes('Plush'), false, 'no screenshot text is stored');
  assert.ok(infos.some(([msg, info]) => msg === 'Screenshot choice learned' && info.kind === 'name'));
  // Picking the item price option sets the target.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  form.elements.url.value = '';
  await context.test.readScreenshot(png);
  choose('pick-name-list', 0);
  choose(
    'pick-price-list',
    context.test.screenshotOptions(orderText).prices.findIndex(p => p.value === 7.99)
  );
  element('review-details').onclick();
  assert.equal(form.elements.target.value, 7.99);
  element('pick-name-list').querySelector = element('pick-price-list').querySelector = () => ({});
  // Bad saved weights are ignored; a link fetch never shows the screenshot options.
  storage.set('santas-workshop-ocr-weights-v1', '{"name":[1,"x"]}');
  ocrText = tiktokText;
  // Weights saved before newer features (right above the price, a rating beside it) keep what was learned and gain
  // their defaults.
  storage.set('santas-workshop-ocr-weights-v1', '{"name":[9,0.5,-0.3,-2,-2,0.5],"price":[1,"x"]}');
  vm.runInContext('rankWeights = null', context);
  assert.equal(JSON.stringify(vm.runInContext('rankWeightsFor("name")', context)), '[9,0.5,-0.3,-2,-2,0.5,2,3]');
  assert.equal(
    JSON.stringify(vm.runInContext('rankWeightsFor("price")', context)),
    '[2,-1.5,-0.5,-3,-1.5,0,-3,-3,-3,4]'
  );
  storage.set('santas-workshop-ocr-weights-v1', '{"name":[1,2,3,4,5,6,7,8,9]}');
  vm.runInContext('rankWeights = null', context);
  assert.equal(JSON.stringify(vm.runInContext('rankWeightsFor("name")', context)), '[3,0.5,-0.3,-2,-2,0.5,2,3]');

  // Cancelling while the image is read drops the late result.
  context.test.openEditor('gifts', null, null, true);
  resetForm();
  let release;
  ocrGate = new Promise(resolve => {
    release = resolve;
  });
  const reading = context.test.readScreenshot(png);
  await new Promise(resolve => setImmediate(resolve));
  element('lookup-dismiss').onclick();
  release();
  await reading;
  ocrGate = null;
  assert.equal(form.elements.name.value, 'A private test gift');
  assert.equal(element('lookup-tracker').hidden, true);
  // People only you see: hidden people and their gifts go to a private workbook that's never shared.
  element('editor').open = false;
  element('disconnect').onclick();
  await signIn('alice', 'old-workbook-for-alice');
  assert.equal(context.test.currentSession().private.ready, true);
  assert.equal(context.test.currentSession().private.id, '');
  const hiddenGift = (id, name, recipientIds) => ({
    id,
    name,
    recipientIds,
    status: 'Searching',
    store: '',
    paid: null,
    target: 20,
    url: '',
    imageUrl: '',
    notes: '',
    icon: '🎁',
  });
  const family = {
    version: 1,
    recipients: [
      { id: 'kid', name: 'Kid', budget: 50 },
      { id: 'wife', name: 'Wife', budget: 200, hidden: true },
    ],
    gifts: [
      hiddenGift('g-kid', 'Kid bike', ['kid']),
      hiddenGift('g-wife', 'Secret necklace', ['wife']),
      hiddenGift('g-both', 'Secret trip', ['wife', 'kid']),
    ],
    watchlist: [],
  };
  assert.equal(await saveToSheet(family, 'Saved'), true);
  const sharedText = JSON.stringify(rows);
  assert.doesNotMatch(sharedText, /wife|Wife|Secret/, 'nothing hidden reaches the shared workbook');
  assert.match(sharedText, /Kid bike/);
  const privateId = privateLinks['alice:old-workbook-for-alice'];
  assert.ok(privateId, 'a private workbook was created, tagged with the shared workbook');
  const privateCreate = driveCalls.find(call => call.method === 'POST' && call.path === '/drive/v3/files');
  assert.equal(privateCreate.body.mimeType, 'application/vnd.google-apps.spreadsheet');
  assert.match(privateCreate.body.name, /private/);
  const secretText = JSON.stringify(privateBooks[privateId]);
  assert.match(secretText, /Secret necklace/);
  assert.match(secretText, /Secret trip/, 'a gift that includes a hidden person is hidden too');
  assert.doesNotMatch(secretText, /Kid bike/);
  assert.match(element('cards').innerHTML, /<h3>Wife<\/h3><small>🔒 Only You · /);
  assert.match(element('cards').innerHTML, /Secret necklace/);
  assert.match(element('spending-summary').innerHTML, /<h4>🔒 Wife<\/h4>/, 'a hidden person is marked on their Spending card');
  assert.match(element('spending-summary').innerHTML, /only you can see Wife/);
  assert.match(element('spending-summary').innerHTML, /<h4>Kid<\/h4>/, 'others are not');
  // An unchanged private half isn't rewritten on the next save.
  const privateWrites = JSON.stringify(privateBooks[privateId]);
  privateBooks[privateId] = JSON.parse(privateWrites);
  const unchanged = JSON.parse(JSON.stringify(context.test.currentState()));
  unchanged.gifts[0].name = 'Kid scooter';
  assert.equal(await saveToSheet(unchanged, 'Saved'), true);
  assert.equal(JSON.stringify(privateBooks[privateId]), privateWrites);

  // Someone else signed in to the shared workbook never sees the hidden person or their gifts.
  element('disconnect').onclick();
  await signIn('wifey', 'old-workbook-for-alice');
  assert.doesNotMatch(element('cards').innerHTML, /Wife|Secret/);
  assert.match(element('cards').innerHTML, /Kid scooter/);
  assert.deepEqual([...context.test.currentState().recipients.map(person => person.id)], ['kid']);

  // Back as the owner on any device: the private workbook is found through Drive and merged in.
  element('disconnect').onclick();
  await signIn('alice', 'old-workbook-for-alice');
  assert.equal(context.test.currentSession().private.id, privateId);
  assert.match(element('cards').innerHTML, /Secret trip/);
  assert.equal(context.test.currentState().recipients.find(person => person.id === 'wife').hidden, true);

  // The person editor offers the switch, and the gift picker marks hidden people.
  context.test.openEditor('recipient', 'wife');
  assert.match(element('fields').innerHTML, /name="hidden" value="yes" aria-describedby="hint-hidden" checked>/);
  assert.match(element('fields').innerHTML, /version history/);
  element('editor').open = false;
  context.test.openEditor('gifts', 'g-kid');
  assert.match(element('fields').innerHTML, /<span>🔒 Wife<\/span>/);
  element('editor').open = false;

  // Unhiding from the editor moves them back to the shared workbook (written first, so nothing is lost).
  context.test.openEditor('recipient', 'wife');
  form.elements = { name: field('Wife'), budget: field('200') };
  assert.equal(await context.test.saveEditor(), true);
  assert.match(JSON.stringify(rows), /Secret necklace/);
  assert.doesNotMatch(JSON.stringify(privateBooks[privateId]), /Secret/);
  assert.equal('hidden' in context.test.currentState().recipients.find(person => person.id === 'wife'), false);
  // …and hiding again from the editor moves them out.
  context.test.openEditor('recipient', 'wife');
  form.elements = { name: field('Wife'), budget: field('200'), hidden: field('yes') };
  assert.equal(await context.test.saveEditor(), true);
  assert.doesNotMatch(JSON.stringify(rows), /Secret|"wife"/);
  assert.match(JSON.stringify(privateBooks[privateId]), /Secret necklace/);

  // A save cut off between the two writes leaves a record in both; it counts as private.
  const inBoth = context.test.mergeLists(
    {
      version: 1,
      recipients: [{ id: 'wife', name: 'Wife', budget: null }],
      gifts: [hiddenGift('g', 'Dup', ['wife'])],
      watchlist: [],
    },
    {
      version: 1,
      recipients: [{ id: 'wife', name: 'Wife', budget: null }],
      gifts: [hiddenGift('g', 'Dup', ['wife', 'gone'])],
      watchlist: [],
    }
  );
  assert.equal(inBoth.recipients.length, 1);
  assert.equal(inBoth.recipients[0].hidden, true);
  assert.deepEqual([...inBoth.gifts[0].recipientIds], ['wife'], 'a link to a deleted shared person is dropped');

  // The private workbook can't be read: the shared list still opens, with a warning, hiding is off, and a
  // hidden person is never written to the shared workbook instead.
  privateSearchFailure = true;
  element('disconnect').onclick();
  await signIn('alice', 'old-workbook-for-alice');
  assert.equal(element('workspace').hidden, false);
  assert.match(element('notice').textContent, /couldn’t open your private workbook.*hiding is off/);
  assert.doesNotMatch(element('cards').innerHTML, /Secret/);
  context.test.openEditor('recipient', 'kid');
  assert.match(element('fields').innerHTML, /name="hidden"[^>]* disabled>/);
  element('editor').open = false;
  const sharedBefore = JSON.stringify(rows);
  const leaky = JSON.parse(JSON.stringify(context.test.currentState()));
  leaky.recipients[0].hidden = true;
  assert.equal(await saveToSheet(leaky, 'Saved'), false);
  assert.equal(JSON.stringify(rows), sharedBefore);
  assert.match(element('notice').textContent, /Hidden people can’t be saved/);
  privateSearchFailure = null;

  // Remembered sign-in (as in Disney Planning): a successful sign-in keeps the account and its token for its hour.
  element('editor').open = false;
  element('disconnect').onclick();
  assert.equal(storage.has('santas-workshop-sign-in-v1'), false, 'Sign out forgets the remembered sign-in');
  await signIn('alice', 'old-workbook-for-alice');
  const keptEntry = JSON.parse(storage.get('santas-workshop-sign-in-v1'));
  assert.equal(keptEntry.sub, 'alice');
  assert.equal(keptEntry.token, 'account-token');
  assert.equal(keptEntry.scope, SIGN_IN_SCOPES);
  // Leaving the page signs out of this page but keeps the remembered sign-in; reopening uses the kept token, with no Google request.
  vm.runInContext('lock()', context);
  const requestsBefore = tokenRequests.length;
  await context.test.autoSignIn();
  assert.equal(element('workspace').hidden, false);
  assert.equal(tokenRequests.length, requestsBefore);
  assert.match(element('cards').innerHTML, /Secret necklace/, 'Drive scope from the kept token still loads hidden people');
  // A kept token about to run out isn't reused: Google is asked silently for the same account.
  vm.runInContext('lock()', context);
  storage.set('santas-workshop-sign-in-v1', JSON.stringify({ ...keptEntry, expiresAt: Date.now() + 60000 }));
  context.test.autoSignIn();
  assert.deepEqual({ ...tokenRequests.at(-1) }, { prompt: 'none', login_hint: 'alice' });
  // While Google is asked, the page says so and the sign-in button can't start a second sign-in.
  assert.equal(element('connect').disabled, true);
  assert.equal(element('connect').textContent, 'Signing in…');
  assert.equal(element('sign-in-message').textContent, 'Signing you in with Google…');
  assert.equal(element('sign-in-message').classList.contains('busy'), true);
  await callback({ access_token: 'account-token', expires_in: 3600, scope: SIGN_IN_SCOPES });
  assert.equal(element('workspace').hidden, false);
  assert.equal(element('connect').disabled, false, 'signed in: the busy state is cleared');
  // A silent request Google refuses (no Google session) leaves the app signed out, quietly.
  vm.runInContext('lock()', context);
  storage.set('santas-workshop-sign-in-v1', JSON.stringify({ sub: 'alice' }));
  context.test.autoSignIn();
  await callback({ error: 'interaction_required' });
  assert.equal(element('workspace').hidden, true);
  // …and the button and message come back.
  assert.equal(element('connect').disabled, false);
  assert.equal(element('connect').textContent, 'Sign in with Google');
  assert.equal(element('sign-in-message').textContent, 'Sign in with Google to open your Christmas list.');
  assert.equal(element('sign-in-message').classList.contains('busy'), false);
  assert.equal(element('sign-in-status').textContent, '');
  // No automatic sign-in for an account with no remembered workbook, or after Sign out.
  storage.set('santas-workshop-sign-in-v1', JSON.stringify({ sub: 'nobody' }));
  const requestsNow = tokenRequests.length;
  context.test.autoSignIn();
  assert.equal(tokenRequests.length, requestsNow);
  storage.delete('santas-workshop-sign-in-v1');
  context.test.autoSignIn();
  assert.equal(tokenRequests.length, requestsNow);
  console.log(
    'Passed sign-in gating, workbook search at sign-in, Sheets saves, sign-out, account isolation, fetch while editing, link-first add with quick save, link cleanup, invites, add editor, shared gifts and Up for grabs, add from screenshot (file and paste), people only you see, remembered sign-in.'
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
