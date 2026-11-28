'use strict';
// Invite links (?sheet=<workbook id>) pre-fill sign-in with a shared workbook. The link grants nothing by itself:
// access comes from Google Sheets sharing.

let invitedSheet = '';

function readInvite(search) {
  const id = new URLSearchParams(search).get('sheet') || '';
  invitedSheet = WORKBOOK_ID.test(id) ? id : '';
  if (invitedSheet)
    $('sign-in-message').textContent =
      'You’ve been invited to a shared Christmas list. Sign in with Google to open it.';
}
readInvite(location.search);

function inviteLink(sheetId) {
  return `${location.origin}${location.pathname}?sheet=${encodeURIComponent(sheetId)}`;
}

// The Share list dialog's "Copy invite link" button.
$('copy-invite').onclick = async () => {
  if (!isConnected()) return;
  const link = inviteLink(session.sheetId);
  const reminder =
    'They also need edit access: Open Google Sheet → Share in Google Sheets. They’ll see every gift on this list.';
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
