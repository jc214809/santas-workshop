'use strict';
// Add editor: sharing the workbook through Google Drive.

// Add editor: Google Drive's narrowest scope (files this app created). Reuses the sign-in token; asks again only if Drive was unticked there or the token was rejected.
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const ROLE_LABELS = {
  owner: 'Owner',
  organizer: 'Owner',
  fileOrganizer: 'Editor',
  writer: 'Editor',
  commenter: 'Commenter',
  reader: 'Viewer',
};
function driveToken(current) {
  if (current.drive && Date.now() < current.drive.expiresAt - 60000) return Promise.resolve(current.drive.token);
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
              'Google Drive access wasn’t granted, so the app can’t add editors. Use Open workbook → Share instead.'
            )
          );
        resolve(result);
      },
    });
    client.requestAccessToken({ prompt: '', login_hint: current.sub });
  }).then(async result => {
    // Only share as the account that's signed in to this list.
    const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${result.access_token}` },
    });
    const profile = await response.json().catch(() => ({}));
    if (!response.ok || profile.sub !== current.sub)
      throw Error('Choose the same Google account you signed in with, then try again.');
    current.drive = { token: result.access_token, expiresAt: Date.now() + Number(result.expires_in || 3600) * 1000 };
    return current.drive.token;
  });
}
async function driveRequest(current, path, options = {}) {
  if (current !== session) throw Error('Sign in again to open your list.');
  const token = await driveToken(current);
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(current.sheetId)}/permissions${path}`,
    {
      ...options,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    }
  );
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  const message = body.error?.message || '';
  const reasons = JSON.stringify(body.error?.errors || body.error?.details || []);
  if (response.status === 401) {
    current.drive = null;
    throw Error('Google Drive access expired. Try again.');
  }
  if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(message + reasons))
    throw Error('The Google Drive API isn’t turned on for this app yet. Use Open workbook → Share for now.');
  if (
    response.status === 404 ||
    /appNotAuthorizedToFile|insufficientFilePermissions|insufficientPermissions/i.test(reasons + message)
  )
    throw Error('The app can only share workbooks it created. Use Open workbook → Share instead.');
  throw Error(message || 'Google Drive couldn’t share this workbook.');
}
function showPeople(people) {
  const order = { owner: 0, organizer: 0, fileOrganizer: 1, writer: 1, commenter: 2, reader: 3 };
  const list = (people || [])
    .filter(p => p && typeof p === 'object')
    .sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9));
  $('share-heading').hidden = !list.length;
  $('share-people').innerHTML = list
    .map(p => {
      const who =
        p.type === 'anyone'
          ? 'Anyone with the link'
          : p.type === 'domain'
            ? `Anyone at ${p.domain || 'your organization'}`
            : p.displayName && p.emailAddress
              ? `${p.displayName} (${p.emailAddress})`
              : p.emailAddress || p.displayName || 'Someone';
      return `<li><span>${esc(who)}</span><small>${esc(ROLE_LABELS[p.role] || p.role || '')}</small></li>`;
    })
    .join('');
}
let sharing = false;
$('add-editor').onclick = () => {
  if (!isConnected() || busy) return;
  $('share-email').value = '';
  $('share-status').textContent = '';
  showPeople([]);
  $('share-dialog').showModal();
};
for (const id of ['close-share', 'cancel-share'])
  $(id).onclick = () => {
    if (!sharing) $('share-dialog').close();
  };
$('share-dialog').addEventListener('cancel', event => {
  if (sharing) event.preventDefault();
});
async function addEditor() {
  const current = session,
    email = $('share-email').value.trim(),
    status = $('share-status');
  if (!isConnected() || sharing) return;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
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
    const people = await driveRequest(
      current,
      '?' +
        new URLSearchParams({
          supportsAllDrives: 'true',
          fields: 'permissions(id,type,role,emailAddress,displayName,domain)',
        })
    );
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
