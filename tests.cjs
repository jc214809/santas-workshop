const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const elements = new Map();
function element(id) {
  if (!elements.has(id)) {
    elements.set(id, {
      value: id === 'filter' ? 'all' : '',
      innerHTML: '',
      dataset: {},
      focus() {},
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
let productResponse = {
  name: 'Fetched toy', store: 'Target', price: 19.99, currency: 'USD',
  imageUrl: 'https://target.scene7.com/toy.jpg', url: 'https://www.target.com/p/toy/-/A-123',
};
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
      return { ok: true, json: async () => productResponse };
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

  // Old rows with a single recipientId load as a recipientIds list; unknown or duplicate recipients are handled.
  const legacy = emptyList();
  legacy.recipients.push({ id: 'mom', name: 'Mom', budget: 100 }, { id: 'dad', name: 'Dad', budget: null });
  legacy.gifts.push({ id: 'g1', name: 'Scarf', recipientId: 'mom', status: 'Searching', store: '', paid: null, target: null, url: '', notes: '', icon: '🎁' },
    { id: 'g2', name: 'Idea', recipientId: null, status: 'Searching', store: '', paid: null, target: null, url: '', notes: '', icon: '🎁' },
    { id: 'g3', name: 'Puzzle', recipientIds: ['mom', 'dad', 'mom'], status: 'Searching', store: '', paid: null, target: null, url: '', notes: '', icon: '🎁' });
  const migrated = validate(legacy);
  assert.equal(JSON.stringify(migrated.gifts.map(g => [g.recipientIds, 'recipientId' in g])), JSON.stringify([[['mom'], false], [[], false], [['mom', 'dad'], false]]));
  legacy.gifts[2].recipientIds = ['mom', 'grandpa'];
  assert.throws(() => validate(legacy), /unknown recipient/);

  await signIn('alice', 'old-workbook-for-alice');
  assert.equal(element('workspace').hidden, false);
  assert.equal(await saveToSheet(list, 'Saved'), true);
  assert.match(element('cards').innerHTML, /A private test gift/);
  assert.match(element('cards').innerHTML, /<h3>Up for grabs<\/h3>/);
  assert.doesNotMatch(element('cards').innerHTML, /Unassigned ideas/);

  // A shared gift shows under each person, splits its price across their budgets, and counts once overall.
  const shared = JSON.parse(JSON.stringify(list));
  shared.recipients.push({ id: 'mom', name: 'Mom', budget: 100 }, { id: 'dad', name: 'Dad', budget: 80 });
  shared.gifts.push({ id: 'tv', name: 'Shared TV', recipientIds: ['mom', 'dad'], status: 'Purchased', store: '',
    paid: 120, target: null, url: '', notes: '', icon: '🎁' });
  assert.equal(await saveToSheet(shared, 'Saved'), true);
  const cards = element('cards').innerHTML;
  const section = name => cards.split('<section').find(part => part.includes(`<h3>${name}</h3>`));
  assert.match(section('Mom'), /Shared TV/);
  assert.match(section('Mom'), /Shared with Dad · split 2 ways/);
  assert.match(section('Mom'), /\$60\.00 known spend/);
  assert.match(section('Mom'), /\$40\.00 remaining/);
  assert.match(section('Dad'), /Shared with Mom · split 2 ways/);
  assert.match(section('Dad'), /\$20\.00 remaining/);
  assert.doesNotMatch(section('Up for grabs'), /Shared TV/);
  assert.match(element('stats').innerHTML, /\$120\.00/);

  // The editor offers a checkbox per person, with the gift's recipients checked.
  element('editor').showModal = function () { this.open = true; };
  context.test.openEditor('gifts', 'tv');
  assert.match(element('fields').innerHTML, /name="recipientIds" value="mom" checked/);
  assert.match(element('fields').innerHTML, /name="recipientIds" value="dad" checked/);
  context.test.openEditor('gifts', null, 'dad');
  assert.match(element('fields').innerHTML, /value="mom" >Mom/);
  assert.match(element('fields').innerHTML, /value="dad" checked>Dad/);
  assert.equal(await saveToSheet(list, 'Saved'), true);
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
  const field = value => ({ value, focus() {} });
  const form = element('edit-form');
  const resetForm = () => form.elements = { url: field('https://www.target.com/p/toy/-/A-123?ref=share'), name: field('A private test gift'),
    store: field(''), imageUrl: field(''), target: field(''), notes: field(''), paid: field(''), status: field('Searching') };
  resetForm();
  element('editor').showModal = function () { this.open = true; };
  element('lookup-title').focus = () => {};
  context.test.openEditor('gifts', 'gift');
  assert.match(element('fields').innerHTML, /Product link \(optional\)/);
  assert.match(element('fields').innerHTML, /id="fetch-product"/);
  await context.test.fetchProductDetails();
  assert.equal(form.elements.url.value, 'https://www.target.com/p/toy/-/A-123');
  assert.equal(form.elements.name.value, 'Fetched toy');
  assert.equal(form.elements.target.value, 19.99);

  // After the fetch it asks what was paid, offering the found price.
  assert.equal(element('lookup-paid').hidden, false);
  assert.equal(element('lookup-dismiss').hidden, true);
  assert.equal(element('paid-question').textContent, 'Did you pay $19.99?');
  assert.equal(element('paid-found').hidden, false);
  assert.equal(element('paid-found').textContent, 'I paid $19.99');
  element('paid-found').onclick();
  assert.equal(form.elements.paid.value, 19.99);
  assert.equal(form.elements.status.value, 'Purchased');
  assert.equal(element('lookup-tracker').hidden, true);
  assert.equal(element('lookup-paid').hidden, true);
  assert.match(element('edit-status').textContent, /Paid price set to \$19\.99/);

  // A different amount: rejects bad input, accepts a valid one, keeps a non-Searching status.
  resetForm();
  form.elements.status.value = 'Wrapped';
  await context.test.fetchProductDetails();
  element('paid-other').value = '-5';
  element('paid-other-save').onclick();
  assert.match(element('paid-error').textContent, /\$0 or more/);
  assert.equal(form.elements.paid.value, '');
  element('paid-other').value = '17.499';
  element('paid-other-save').onclick();
  assert.equal(form.elements.paid.value, 17.5);
  assert.equal(form.elements.status.value, 'Wrapped');

  // Skipping leaves paid and status alone.
  resetForm();
  await context.test.fetchProductDetails();
  element('paid-skip').onclick();
  assert.equal(form.elements.paid.value, '');
  assert.equal(form.elements.status.value, 'Searching');
  assert.equal(element('lookup-tracker').hidden, true);

  // No price found: asks what was paid without offering an amount.
  productResponse = { name: 'Fetched toy', store: 'Target', price: null, currency: 'USD', url: 'https://www.target.com/p/toy/-/A-123' };
  resetForm();
  await context.test.fetchProductDetails();
  assert.equal(element('paid-question').textContent, 'What did you pay?');
  assert.equal(element('paid-found').hidden, true);
  console.log('Passed sign-in gating, Sheets saves, sign-out, account isolation, fetch while editing, the paid-price question, shared gifts and Up for grabs.');
})().catch(error => { console.error(error); process.exitCode = 1; });
