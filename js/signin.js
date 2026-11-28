'use strict';
// Google sign-in, finding or creating the workbook, and invite links.
const WORKBOOK_KEY = 'santas-workshop-workbook-v2:';
const DEFAULT_CLIENT = '1441743723-j1711lu8dbh4uc3a1o4th255shes9geh.apps.googleusercontent.com';
// Invite links (?sheet=<workbook id>) pre-fill sign-in with a shared workbook.
let invitedSheet = '';
function readInvite(search) {
  const id = new URLSearchParams(search).get('sheet') || '';
  invitedSheet = /^[\w-]{15,}$/.test(id) ? id : '';
  if (invitedSheet)
    $('sign-in-message').textContent =
      'You’ve been invited to a shared Christmas list. Sign in with Google to open it.';
}
readInvite(location.search);
function inviteLink(sheetId) {
  return `${location.origin}${location.pathname}?sheet=${encodeURIComponent(sheetId)}`;
}
$('invite').onclick = async () => {
  if (!isConnected()) return;
  const link = inviteLink(session.sheetId);
  const reminder =
    'They also need edit access: Open workbook → Share in Google Sheets. They’ll see every gift on this list.';
  // Phones get the share sheet; computers get the clipboard.
  if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: 'Santa’s Workshop', text: 'Join our Christmas list', url: link });
      notice(`Invite sent. ${reminder}`);
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    notice(`Invite link copied. ${reminder}`);
  } catch {
    notice(`Send them this link: ${link} — ${reminder}`);
  }
};
$('connect').onclick = () => {
  $('sheet-id').value = invitedSheet;
  signInStatus(invitedSheet ? 'This is the shared workbook from your invite.' : '');
  $('settings').showModal();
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
$('settings-form').onsubmit = event => {
  event.preventDefault();
  if (signingIn) return;
  if (!window.google?.accounts?.oauth2) {
    signInStatus('Google sign-in is unavailable. Check your connection or browser content blocker.');
    return;
  }
  const raw = $('sheet-id').value.trim();
  const requested = raw.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:[/?#]|$)/)?.[1] || raw;
  if (requested && !/^[\w-]{15,}$/.test(requested)) {
    signInStatus('Enter a Google Sheets link, or leave the field blank.');
    return;
  }
  signingIn = true;
  signInStatus('Waiting for Google…');
  const fail = message => {
    signingIn = false;
    signInStatus(message);
  };
  try {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: DEFAULT_CLIENT,
      scope: 'openid https://www.googleapis.com/auth/spreadsheets ' + DRIVE_SCOPE,
      include_granted_scopes: false,
      error_callback: () => fail('Google sign-in was cancelled or blocked.'),
      callback: async result => {
        if (!signingIn) return;
        if (result.error || !result.access_token) {
          fail('Google sign-in did not finish. Please try again.');
          return;
        }
        const current = {
          token: result.access_token,
          expiresAt: Date.now() + Number(result.expires_in || 3600) * 1000,
          sheetId: '',
          signature: null,
        };
        session = current;
        try {
          const profile = await googleRequest(current, 'https://openidconnect.googleapis.com/v1/userinfo');
          if (typeof profile.sub !== 'string' || !profile.sub)
            throw Error('Google could not identify the signed-in account.');
          current.sub = profile.sub;
          const key = WORKBOOK_KEY + profile.sub;
          let remembered = '';
          try {
            remembered = localStorage.getItem(key) || '';
          } catch {}
          current.sheetId = requested || (/^[\w-]{15,}$/.test(remembered) ? remembered : '');
          // drive.file covers the workbook search below and Add editor, so neither needs a second consent.
          const driveGranted = google.accounts.oauth2.hasGrantedAllScopes(result, DRIVE_SCOPE);
          if (driveGranted) current.drive = { token: current.token, expiresAt: current.expiresAt };
          const fromMemory = !requested && Boolean(current.sheetId);
          let remote = null;
          if (current.sheetId)
            try {
              remote = await readRemote(current);
            } catch (error) {
              // A remembered workbook that was deleted or unshared: forget it and look in Drive instead of failing every sign-in.
              if (!fromMemory || ![403, 404].includes(error.status) || session !== current) throw error;
              console.warn(`Remembered workbook unavailable (${error.status}); searching Drive.`);
              try {
                localStorage.removeItem(key);
              } catch {}
              current.sheetId = '';
            }
          if (!current.sheetId) {
            const pick = await findWorkbook(current, driveGranted);
            if (pick === null) {
              if (session === current) lock();
              signingIn = false;
              signInStatus('');
              $('settings').close();
              return;
            }
            current.sheetId = pick;
            signInStatus('Opening your workbook…');
          }
          if (!current.sheetId) {
            const created = await sheets(current, '', {
              method: 'POST',
              body: JSON.stringify({
                properties: { title: 'Santa’s Workshop' },
                sheets: [{ properties: { title: 'SantaWorkshop' } }],
              }),
            });
            current.sheetId = created.spreadsheetId;
          }
          if (!remote) remote = await readRemote(current);
          state = remote.rows.length ? decodeRows(remote.rows) : emptyList();
          current.signature = remote.signature;
          try {
            localStorage.setItem(key, current.sheetId);
          } catch {}
          current.timer = setTimeout(
            () => {
              if (session === current) {
                lock();
                notice('Your Google session expired. Sign in again to open your list.');
              }
            },
            Math.max(0, current.expiresAt - Date.now())
          );
          signingIn = false;
          signInStatus('');
          $('settings').close();
          if (invitedSheet && current.sheetId === invitedSheet) {
            invitedSheet = '';
            try {
              history.replaceState(null, '', location.pathname);
            } catch {}
          }
          render();
          notice('');
        } catch (error) {
          if (session === current) lock();
          fail(error.message);
        }
      },
    });
    client.requestAccessToken({ prompt: 'select_account' });
  } catch (error) {
    fail(error.message);
  }
};

// Blank field and nothing remembered (e.g. a new browser or origin): look for the workbook in Drive instead of
// silently creating another. drive.file only sees files this OAuth client created, so a workbook someone else
// created and shared still needs its link or an invite.
const WORKBOOK_TITLE = 'Santa’s Workshop';
let choosing = null;
async function searchWorkbooks(current) {
  const q = `mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and (name='${WORKBOOK_TITLE}' or name='Santa\\'s Workshop')`;
  const params = new URLSearchParams({
    q,
    orderBy: 'modifiedTime desc',
    pageSize: '10',
    fields: 'files(id,name,modifiedTime,owners(displayName,emailAddress,me))',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const list = await googleRequest(current, 'https://www.googleapis.com/drive/v3/files?' + params);
  const files = (Array.isArray(list.files) ? list.files : []).filter(file => /^[\w-]{15,}$/.test(file?.id || ''));
  const checked = await Promise.all(
    files.map(async file => {
      try {
        const data = await googleRequest(
          current,
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(file.id)}/values/${encodeURIComponent("'SantaWorkshop'!A:A")}`
        );
        const column = (data.values || []).map(row => row?.[0]);
        if (column.length && column[0] !== 'SantaWorkshop-v1') return null;
        const count = type => column.slice(2).filter(value => value === type).length;
        return { ...file, people: count('recipients'), items: count('gifts') + count('watchlist') };
      } catch (error) {
        if (current !== session) throw error;
        console.warn(`Skipping ${file.id}: ${error.message}`);
        // 400 = no SantaWorkshop tab, so not one of ours. Anything else (rate limit, outage) leaves the result unknown.
        return error.status === 400 ? null : { failed: true };
      }
    })
  );
  return { found: checked.filter(file => file && !file.failed), incomplete: checked.some(file => file?.failed) };
}
async function findWorkbook(current, canSearch) {
  let found = [],
    incomplete = false,
    problem = 'No Santa’s Workshop workbook was found in your Google Drive.';
  if (!canSearch) problem = 'Google Drive access wasn’t granted, so the app couldn’t look for your workbook.';
  else {
    signInStatus('Looking for your workbook…');
    try {
      ({ found, incomplete } = await searchWorkbooks(current));
    } catch (error) {
      if (current !== session) throw error;
      console.warn(`Workbook search failed: ${error.message}`);
      problem = 'The app couldn’t search your Google Drive.';
    }
  }
  // Never guess: open without asking only when the search was complete and found exactly one.
  if (found.length === 1 && !incomplete) return found[0].id;
  const partly = incomplete
    ? 'The app couldn’t check every Santa’s Workshop workbook in your Google Drive. Try again in a minute, or '
    : '';
  if (found.length)
    return chooseWorkbook(
      found,
      partly
        ? `${partly}choose one below.`
        : `You have ${found.length} Santa’s Workshop workbooks. Choose the one to open.`
    );
  return chooseWorkbook(
    found,
    partly
      ? `${partly}cancel and paste a link to your workbook.`
      : `${problem} Create a new one, or cancel and paste a link to your existing workbook.`
  );
}
// Resolves with a workbook ID, '' to create one, or null when sign-in is cancelled.
function chooseWorkbook(found, message) {
  const day = value => {
    const date = new Date(value);
    return isNaN(date) ? '' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };
  $('workbook-list').innerHTML = found
    .map(file => {
      const owner = file.owners?.[0],
        who = owner?.me ? 'You' : owner?.displayName || owner?.emailAddress || '';
      const size =
        file.people || file.items
          ? `${file.people} ${file.people === 1 ? 'person' : 'people'}, ${file.items} ${file.items === 1 ? 'item' : 'items'}`
          : 'Empty';
      const details = [who && `Owner: ${who}`, day(file.modifiedTime) && `Changed ${day(file.modifiedTime)}`, size]
        .filter(Boolean)
        .join(' · ');
      return `<li><button type="button" data-workbook="${esc(file.id)}"><strong>${esc(file.name || WORKBOOK_TITLE)}</strong><small>${esc(details)}</small></button></li>`;
    })
    .join('');
  // The dialog may have closed while searching (a repeated Esc); treat that as cancelling.
  if ($('settings').open === false) return Promise.resolve(null);
  $('workbook-list').hidden = !found.length;
  $('workbook-choices').hidden = false;
  signInStatus(message);
  return new Promise(resolve => {
    choosing = id => {
      choosing = null;
      $('workbook-choices').hidden = true;
      $('workbook-list').innerHTML = '';
      resolve(id);
    };
  });
}
$('workbook-list').onclick = event => {
  const button = event.target.closest('button[data-workbook]');
  if (button) choosing?.(button.dataset.workbook);
};
$('create-workbook').onclick = () => choosing?.('');
