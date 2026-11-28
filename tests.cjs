const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const elements = new Map();
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      value: id === 'filter' ? 'all' : '',
      innerHTML: '',
      classList: { toggle() {} },
      addEventListener() {},
      setAttribute() {},
      removeAttribute() {},
      replaceChildren() { this.innerHTML = ''; },
      querySelector() { return {}; },
      querySelectorAll() { return []; },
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
const context = vm.createContext({
  URL, Intl, Date, AbortController, setTimeout() {}, clearTimeout() {},
  crypto: require('node:crypto').webcrypto,
  document: { getElementById: element, querySelectorAll() { return []; } },
  localStorage: {
    getItem(key) { readKeys.push(key); return storage.get(key); },
    setItem(key, value) { storage.set(key, value); },
  },
  window: { addEventListener() {} },
  fetch: async (url, options) => {
    if (url.startsWith('https://santas-workshop-product-api.')) {
      assert.equal(new URL(url).searchParams.get('url'), 'https://www.target.com/p/toy/-/A-123?ref=share');
      return { ok: true, json: async () => ({
        name: 'Fetched toy', store: 'Target', price: 19.99, currency: 'USD',
        imageUrl: 'https://target.scene7.com/toy.jpg', url: 'https://www.target.com/p/toy/-/A-123',
      }) };
    }
    assert.equal(options.headers.Authorization, 'Bearer account-token');
    const parsed = new URL(url);
    let data;
    if (parsed.hostname === 'openidconnect.googleapis.com') data = { sub: account };
    else if (parsed.pathname === '/v4/spreadsheets') {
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
context.window.google = context.google = { accounts: { oauth2: {
  initTokenClient(config) { callback = config.callback; return { requestAccessToken() {} }; },
}}};
vm.runInContext(fs.readFileSync(__dirname + '/app.js', 'utf8') +
  '\n globalThis.test={validate,emptyList,totals,validURL,esc,saveToSheet,openEditor,fetchProductDetails};', context);

async function signIn(id, sheet = '') {
  account = id;
  element('sheet-id').value = sheet;
  element('settings-form').onsubmit({ preventDefault() {} });
  await callback({ access_token: 'account-token', expires_in: 3600 });
}

(async () => {
  assert.equal(element('workspace').hidden, true);
  const { validate, emptyList, totals, validURL, esc, saveToSheet } = context.test;
  const list = emptyList();
  list.gifts.push({
    id: 'gift', name: 'A private test gift', recipientId: null, status: 'Purchased',
    store: '', paid: null, target: null, url: '', notes: '', icon: '🎁',
  });
  assert.equal(totals(validate(list).gifts).unknown, 1);
  list.gifts[0].paid = 0;
  assert.equal(totals(validate(list).gifts).unknown, 0);
  assert.equal(validURL('javascript:alert(1)'), '');
  assert.equal(esc('<script>'), '&lt;script&gt;');
  assert.throws(() => validate({ version: 2 }));

  await signIn('alice', 'old-workbook-for-alice');
  assert.equal(element('workspace').hidden, false);
  assert.equal(await saveToSheet(list, 'Saved'), true);
  assert.match(element('cards').innerHTML, /A private test gift/);
  assert.match(rows[2][1], /A private test gift/);
  // Store logo comes from the product link's site and is skipped without a link.
  assert.doesNotMatch(element('cards').innerHTML, /store-logo/);
  const withLink = JSON.parse(JSON.stringify(list));
  withLink.gifts.push({ id: 'linked', name: 'Linked gift', recipientId: null, status: 'Searching', store: 'Target',
    paid: null, target: null, url: 'https://www.target.com/p/toy/-/A-1?x=1', notes: '', icon: '🎁' });
  assert.equal(await saveToSheet(withLink, 'Saved'), true);
  const logos = element('cards').innerHTML.match(/class="store-logo" src="[^"]+"/g);
  assert.deepEqual(logos, ['class="store-logo" src="https://www.target.com/favicon.ico"']);
  assert.equal(await saveToSheet(list, 'Saved'), true);

  element('disconnect').onclick();
  assert.equal(element('workspace').hidden, true);
  assert.equal(element('cards').innerHTML, '');
  await signIn('bob');
  assert.equal(created, 1);
  assert.equal(element('workspace').hidden, false);
  assert.doesNotMatch(element('cards').innerHTML, /A private test gift/);
  element('disconnect').onclick();
  await signIn('alice');
  assert.equal(created, 1);
  assert.match(element('cards').innerHTML, /A private test gift/);
  assert.equal(readKeys.includes('santas-workshop-v1'), false);

  // Fetch works while editing an existing gift and fills the store's product link.
  const field = value => ({ value });
  const form = element('edit-form');
  form.elements = { url: field('https://www.target.com/p/toy/-/A-123?ref=share'), name: field('A private test gift'),
    store: field(''), imageUrl: field(''), target: field(''), notes: field('') };
  element('editor').showModal = function () { this.open = true; };
  element('lookup-title').focus = () => {};
  context.test.openEditor('gifts', 'gift');
  assert.match(element('fields').innerHTML, /Product link \(optional\)/);
  assert.match(element('fields').innerHTML, /id="fetch-product"/);
  await context.test.fetchProductDetails();
  assert.equal(form.elements.url.value, 'https://www.target.com/p/toy/-/A-123');
  assert.equal(form.elements.name.value, 'Fetched toy');
  assert.equal(form.elements.target.value, 19.99);
  console.log('Passed sign-in gating, Sheets saves, sign-out, account isolation and fetch while editing.');
})().catch(error => { console.error(error); process.exitCode = 1; });
