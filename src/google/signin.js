'use strict';
// Google sign-in: the Connect dialog, the token flow, and opening (or creating) the workbook.

// The public OAuth web client ID (shared with Disney Planning). There is no client secret.
const DEFAULT_CLIENT = '1441743723-j1711lu8dbh4uc3a1o4th255shes9geh.apps.googleusercontent.com';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
// Drive's narrowest scope (files this app created): finds the workbook at sign-in and powers Add editor.
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
// Workbook ID remembered per Google account (WORKBOOK_KEY + the account's sub) on this browser.
const WORKBOOK_KEY = 'santas-workshop-workbook-v2:';
const WORKBOOK_ID = /^[\w-]{15,}$/;
const DEFAULT_TOKEN_SECONDS = 3600;
// Remembered sign-in (as in Disney Planning): the account's sub and, for its ~1 hour life, the access token and its scopes, so reopening
// the app signs in without a click. Sign out forgets it all; a token Google rejects is forgotten but the account kept.
const SIGN_IN_KEY = 'santas-workshop-sign-in-v1';
// A kept token with less left than this isn't reused: it would run out moments after the list opens.
const TOKEN_REUSE_MARGIN_MS = 5 * 60 * 1000;

$('connect').onclick = () => {
  $('sheet-id').value = invitedSheet;
  $('other-list').open = Boolean(invitedSheet);
  signInStatus(invitedSheet ? 'This is the shared workbook from your invite.' : '');
  openDialog($('settings'));
};
for (const id of ['close-settings', 'cancel-settings'])
  $(id).onclick = () => {
    if (choosing) choosing(null);
    else if (!signingIn) $('settings').close();
  };
$('settings').addEventListener('cancel', event => {
  if (signingIn) event.preventDefault();
  if (choosing) choosing(null);
});
// Chrome closes a modal on a repeated Esc without a cancel event; never leave a choice waiting in a closed dialog.
$('settings').addEventListener('close', () => {
  if (choosing) choosing(null);
});

function signInStatus(message) {
  $('sign-in-status').textContent = message;
  $('settings-form').querySelector('[type=submit]').disabled = signingIn;
}

function failSignIn(message) {
  signingIn = false;
  showAutoSignIn(false);
  signInStatus(message);
}

// The workbook ID from a pasted Sheets link or ID, '' when blank, or null when it isn't one.
function requestedWorkbook(raw) {
  const id = raw.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:[/?#]|$)/)?.[1] || raw;
  return !id || WORKBOOK_ID.test(id) ? id : null;
}

$('settings-form').onsubmit = event => {
  event.preventDefault();
  if (signingIn) return;
  if (!window.google?.accounts?.oauth2) {
    signInStatus('Google sign-in is unavailable. Check your connection or browser content blocker.');
    return;
  }
  const requested = requestedWorkbook($('sheet-id').value.trim());
  if (requested === null) {
    signInStatus('Enter a Google Sheets link, or leave the field blank.');
    return;
  }
  signingIn = true;
  signInStatus('Waiting for Google…');
  try {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: DEFAULT_CLIENT,
      scope: `openid ${SHEETS_SCOPE} ${DRIVE_SCOPE}`,
      include_granted_scopes: false,
      error_callback: () => failSignIn('Google sign-in was cancelled or blocked.'),
      callback: result => onSignInToken(result, requested),
    });
    client.requestAccessToken({ prompt: 'select_account' });
  } catch (error) {
    failSignIn(error.message);
  }
};

// Which workbook opens: a pasted link, else the one remembered for this account, else a Drive search
// (findWorkbook), else a new one, created only when the user chooses to. auto is a page-load sign-in (autoSignIn):
// it fails quietly, and a kept token that fails falls back once to Google's silent request.
async function onSignInToken(result, requested, auto = null) {
  if (!signingIn) return;
  if (result.error || !result.access_token) {
    if (auto) failSignIn('');
    else failSignIn('Google sign-in did not finish. Please try again.');
    return;
  }
  const current = {
    token: result.access_token,
    expiresAt: Date.now() + Number(result.expires_in || DEFAULT_TOKEN_SECONDS) * 1000,
    sheetId: '',
    signature: null,
  };
  session = current;
  try {
    await identifyAccount(current);
    const key = WORKBOOK_KEY + current.sub;
    current.sheetId = requested || storedWorkbook(key);
    // drive.file covers the workbook search below and Add editor, so neither needs a second consent.
    const driveGranted = google.accounts.oauth2.hasGrantedAllScopes(result, DRIVE_SCOPE);
    if (driveGranted) current.drive = { token: current.token, expiresAt: current.expiresAt };
    const fromMemory = !requested && Boolean(current.sheetId);
    let remote = current.sheetId ? await readChosenWorkbook(current, key, fromMemory) : null;
    if (!current.sheetId) {
      const pick = await findWorkbook(current, driveGranted);
      if (pick === null) {
        cancelSignIn(current);
        return;
      }
      current.sheetId = pick;
      signInStatus('Opening your workbook…');
    }
    if (!current.sheetId) current.sheetId = await createWorkbook(current);
    if (!remote) remote = await readRemote(current);
    current.signature = remote.signature;
    current.tab = remote.tab;
    state = await loadLists(current, remote);
    rememberWorkbook(key, current.sheetId);
    keepSignIn(current, result.scope);
    scheduleExpiry(current);
    finishSignIn(current);
  } catch (error) {
    if (session === current) lock();
    if (!auto) failSignIn(error.message);
    else if (auto === 'kept') {
      console.warn(`Kept Google token not accepted (${error.message}); asking Google again.`);
      forgetToken();
      failSignIn('');
      autoSignIn();
    } else {
      console.warn(`Automatic sign-in failed: ${error.message}`);
      failSignIn('');
    }
  }
}

function keptSignIn() {
  try {
    const kept = JSON.parse(localStorage.getItem(SIGN_IN_KEY) || 'null');
    return kept && typeof kept.sub === 'string' && kept.sub ? kept : null;
  } catch {
    return null; // storage blocked or bad JSON: nothing kept
  }
}
function keepSignIn(current, scope) {
  try {
    const entry = { sub: current.sub, token: current.token, expiresAt: current.expiresAt, scope: scope || '' };
    localStorage.setItem(SIGN_IN_KEY, JSON.stringify(entry));
  } catch {
    // Storage unavailable: the next visit needs a click.
  }
}
// Google rejected the token (or it was revoked): drop it, keep the account for a silent request next time.
function forgetToken() {
  const kept = keptSignIn();
  try {
    if (kept) localStorage.setItem(SIGN_IN_KEY, JSON.stringify({ sub: kept.sub }));
  } catch {
    // Storage unavailable: nothing kept.
  }
}
// Sign out: no automatic sign-in until the next manual one.
function forgetSignIn() {
  try {
    localStorage.removeItem(SIGN_IN_KEY);
  } catch {
    // Storage unavailable: nothing kept.
  }
}

// On page load: reopen the remembered account's list without a click. The kept token is used while it has a while to run (no
// request to Google, so no pop-up on iPhone Safari); otherwise Google is asked silently (prompt none) using the browser's Google
// session. Skipped for an invite link, or when this account has no remembered workbook, since those need the sign-in dialog.
function autoSignIn() {
  const kept = keptSignIn();
  if (!kept || session || signingIn || invitedSheet || !storedWorkbook(WORKBOOK_KEY + kept.sub)) return;
  if (!window.google?.accounts?.oauth2) return;
  signingIn = true;
  showAutoSignIn(true);
  const left = (kept.expiresAt || 0) - Date.now();
  if (kept.token && left >= TOKEN_REUSE_MARGIN_MS) {
    return onSignInToken({ access_token: kept.token, expires_in: left / 1000, scope: kept.scope }, '', 'kept');
  }
  try {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: DEFAULT_CLIENT,
      scope: `openid ${SHEETS_SCOPE} ${DRIVE_SCOPE}`,
      include_granted_scopes: false,
      error_callback: () => failSignIn(''),
      callback: result => onSignInToken(result, '', 'silent'),
    });
    client.requestAccessToken({ prompt: 'none', login_hint: kept.sub });
  } catch (error) {
    console.warn(`Automatic sign-in unavailable: ${error.message}`);
    failSignIn('');
  }
}

// While the page signs in by itself, say so where the sign-in button and message are, and stop the button starting a
// second sign-in. If Google never answers (blocked cookies can leave a silent request hanging), the page goes back
// to normal after AUTO_SIGN_IN_MS; a late answer is then ignored, because signingIn is off.
const AUTO_SIGN_IN_MS = 15000;
const SIGN_IN_MESSAGE = 'Sign in with Google to open your Christmas list.';
let autoSignInTimer = null;
function showAutoSignIn(on) {
  clearTimeout(autoSignInTimer);
  const button = $('connect');
  button.disabled = on;
  button.setAttribute('aria-busy', String(on));
  button.textContent = on ? 'Signing in…' : 'Sign in with Google';
  const message = $('sign-in-message');
  message.classList.toggle('busy', on);
  if (on) message.textContent = 'Signing you in with Google…';
  else if (message.textContent === 'Signing you in with Google…') message.textContent = SIGN_IN_MESSAGE;
  if (on)
    autoSignInTimer = setTimeout(() => {
      if (session) return;
      console.warn('Automatic sign-in got no answer from Google; showing the sign-in button again.');
      failSignIn('');
    }, AUTO_SIGN_IN_MS);
}

// The Google sign-in script loads async, possibly after this app's scripts: wait for it (up to GOOGLE_WAIT_MS) before autoSignIn.
const GOOGLE_WAIT_MS = 10000;
function whenGoogleReady(run, waited = 0) {
  if (window.google?.accounts?.oauth2) run();
  else if (waited < GOOGLE_WAIT_MS) setTimeout(() => whenGoogleReady(run, waited + 100), 100);
}

// Each Google account on a browser gets its own remembered workbook, keyed by its stable "sub".
async function identifyAccount(current) {
  const profile = await googleRequest(current, 'https://openidconnect.googleapis.com/v1/userinfo');
  if (typeof profile.sub !== 'string' || !profile.sub) throw Error('Google could not identify the signed-in account.');
  current.sub = profile.sub;
}

// localStorage can be blocked (private windows, site-data settings); the app then just doesn't remember.
function storedWorkbook(key) {
  let remembered = '';
  try {
    remembered = localStorage.getItem(key) || '';
  } catch {
    // Storage unavailable: nothing remembered.
  }
  return WORKBOOK_ID.test(remembered) ? remembered : '';
}
function rememberWorkbook(key, sheetId) {
  try {
    localStorage.setItem(key, sheetId);
  } catch {
    // Storage unavailable: the next sign-in searches Drive again.
  }
}
function forgetWorkbook(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing to forget.
  }
}

// A remembered workbook that was deleted or unshared (403/404) is forgotten so the Drive search runs, instead of
// failing every sign-in on this browser. A pasted link that fails is reported, not searched.
async function readChosenWorkbook(current, key, fromMemory) {
  try {
    return await readRemote(current);
  } catch (error) {
    if (!fromMemory || ![403, 404].includes(error.status) || session !== current) throw error;
    console.warn(`Remembered workbook unavailable (${error.status}); searching Drive.`);
    forgetWorkbook(key);
    current.sheetId = '';
    return null;
  }
}

async function createWorkbook(current) {
  const created = await sheets(current, '', {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: WORKBOOK_TITLE },
      sheets: [{ properties: { title: 'SantaWorkshop' } }],
    }),
  });
  return created.spreadsheetId;
}

// Signs out when the token expires; the list is never shown with a dead token.
function scheduleExpiry(current) {
  current.timer = setTimeout(
    () => {
      if (session === current) {
        lock();
        errorNotice('Your Google session expired. Sign in again to open your list.');
      }
    },
    Math.max(0, current.expiresAt - Date.now())
  );
}

function cancelSignIn(current) {
  if (session === current) lock();
  signingIn = false;
  showAutoSignIn(false);
  signInStatus('');
  $('settings').close();
}

function finishSignIn(current) {
  signingIn = false;
  showAutoSignIn(false);
  signInStatus('');
  $('settings').close();
  // The invite has done its job: tidy ?sheet= out of the address bar.
  if (invitedSheet && current.sheetId === invitedSheet) {
    invitedSheet = '';
    try {
      history.replaceState(null, '', location.pathname);
    } catch {
      // Some embedded browsers refuse replaceState; the link just stays visible.
    }
  }
  render();
  const warning = privateWarning(current);
  if (warning) errorNotice(warning);
  else notice('');
}
