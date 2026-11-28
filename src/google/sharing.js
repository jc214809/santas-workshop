'use strict';
// Add editor: sharing the workbook through Google Drive (drive.file only covers workbooks this app created).
// Reuses the sign-in token; asks for Drive again only if it was unticked at sign-in or the token was rejected.

const ROLE_LABELS = {
  owner: 'Owner',
  organizer: 'Owner',
  fileOrganizer: 'Editor',
  writer: 'Editor',
  commenter: 'Commenter',
  reader: 'Viewer',
};
const ROLE_ORDER = { owner: 0, organizer: 0, fileOrganizer: 1, writer: 1, commenter: 2, reader: 3 };
const TOKEN_MARGIN_MS = 60000; // treat a token as expired a minute early
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

function driveToken(current) {
  if (current.drive && Date.now() < current.drive.expiresAt - TOKEN_MARGIN_MS)
    return Promise.resolve(current.drive.token);
  return requestDriveConsent(current).then(result => confirmDriveAccount(current, result));
}

// A second token client for drive.file, hinted to the signed-in account.
function requestDriveConsent(current) {
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2)
      return reject(Error('Google sign-in is unavailable. Check your connection or browser content blocker.'));
    const client = google.accounts.oauth2.initTokenClient({
      client_id: DEFAULT_CLIENT,
      scope: DRIVE_SCOPE,
      include_granted_scopes: true,
      error_callback: () => reject(Error('Google sign-in was cancelled or blocked.')),
      callback: result => {
        if (result.error || !result.access_token || !google.accounts.oauth2.hasGrantedAllScopes(result, DRIVE_SCOPE))
          return reject(
            Error(
              'Google Drive access wasn’t granted, so the app can’t add editors. Use Open Google Sheet → Share instead.'
            )
          );
        resolve(result);
      },
    });
    client.requestAccessToken({ prompt: '', login_hint: current.sub });
  });
}

// Only share as the account that's signed in to this list: the consent popup lets the user pick any account.
async function confirmDriveAccount(current, result) {
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    cache: 'no-store',
    headers: authHeaders(result.access_token, false),
  });
  const profile = await response.json().catch(() => ({}));
  if (!response.ok || profile.sub !== current.sub)
    throw Error('Choose the same Google account you signed in with, then try again.');
  current.drive = {
    token: result.access_token,
    expiresAt: Date.now() + Number(result.expires_in || DEFAULT_TOKEN_SECONDS) * 1000,
  };
  return current.drive.token;
}

// A call on the workbook's permissions (path is "" or "?query").
async function driveRequest(current, path, options = {}) {
  if (current !== session) throw Error('Sign in again to open your list.');
  const token = await driveToken(current);
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(current.sheetId)}/permissions${path}`,
    { ...options, cache: 'no-store', headers: authHeaders(token, options.body) }
  );
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  if (response.status === 401) current.drive = null; // ask again next time
  throw driveError(response.status, body.error);
}

// Google's sharing errors as plain next steps.
function driveError(status, error = {}) {
  const message = error.message || '';
  const reasons = JSON.stringify(error.errors || error.details || []);
  if (status === 401) return Error('Google Drive access expired. Try again.');
  if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(message + reasons))
    return Error('The Google Drive API isn’t turned on for this app yet. Use Open Google Sheet → Share for now.');
  if (
    status === 404 ||
    /appNotAuthorizedToFile|insufficientFilePermissions|insufficientPermissions/i.test(reasons + message)
  )
    return Error('The app can only share workbooks it created. Use Open Google Sheet → Share instead.');
  return Error(message || 'Google Drive couldn’t share this workbook.');
}

function permissionLabel(permission) {
  if (permission.type === 'anyone') return 'Anyone with the link';
  if (permission.type === 'domain') return `Anyone at ${permission.domain || 'your organization'}`;
  if (permission.displayName && permission.emailAddress)
    return `${permission.displayName} (${permission.emailAddress})`;
  return permission.emailAddress || permission.displayName || 'Someone';
}

// Who has access, owners first.
function showPeople(people) {
  const list = (people || [])
    .filter(permission => permission && typeof permission === 'object')
    .sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9));
  $('share-heading').hidden = !list.length;
  $('share-people').innerHTML = list
    .map(
      permission =>
        `<li><span>${esc(permissionLabel(permission))}</span><small>${esc(ROLE_LABELS[permission.role] || permission.role || '')}</small></li>`
    )
    .join('');
}

let sharing = false;
// Invite and Add editor are one dialog: copy the invite link, add an editor by email, see who has access.
const openShareDialog = () => {
  if (!isConnected() || busy) return;
  $('share-email').value = '';
  $('share-status').textContent = '';
  showPeople([]);
  openDialog($('share-dialog'));
};
$('invite').onclick = $('add-editor').onclick = openShareDialog;
for (const id of ['close-share', 'cancel-share'])
  $(id).onclick = () => {
    if (!sharing) $('share-dialog').close();
  };
$('share-dialog').addEventListener('cancel', event => {
  if (sharing) event.preventDefault();
});

// Adds the email as a writer; Google emails them a message with the invite link. Then lists who has access.
async function addEditor() {
  const current = session;
  const email = $('share-email').value.trim();
  const status = $('share-status');
  if (!isConnected() || sharing) return;
  if (!EMAIL.test(email) || email.length > MAX_EMAIL_LENGTH) {
    status.textContent = 'Enter their Google email address.';
    return;
  }
  sharing = true;
  $('share-submit').disabled = true;
  status.textContent = 'Adding them as an editor…';
  try {
    const message = `I added you to our Christmas list in Santa’s Workshop. Open it here: ${inviteLink(current.sheetId)}`;
    const params = new URLSearchParams({
      sendNotificationEmail: 'true',
      emailMessage: message,
      supportsAllDrives: 'true',
      fields: 'id,emailAddress,role',
    });
    await driveRequest(current, `?${params}`, {
      method: 'POST',
      body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }),
    });
    if (current !== session) return;
    status.textContent = `${email} is now an editor. Google emailed them the link.`;
    $('share-email').value = '';
    const listParams = new URLSearchParams({
      supportsAllDrives: 'true',
      fields: 'permissions(id,type,role,emailAddress,displayName,domain)',
    });
    const people = await driveRequest(current, `?${listParams}`);
    if (current === session) showPeople(people.permissions);
  } catch (error) {
    if (current === session) status.textContent = error.message;
  } finally {
    sharing = false;
    $('share-submit').disabled = false;
  }
}
$('share-form').addEventListener('submit', event => {
  event.preventDefault();
  addEditor();
});
