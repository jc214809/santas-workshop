'use strict';
// Google API requests and reading/writing the SantaWorkshop tab.

async function googleRequest(current, url, options = {}) {
  if (current !== session || Date.now() >= current.expiresAt) throw Error('Sign in again to open your list.');
  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${current.token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (current !== session) throw Error('Your Google session ended.');
  if (response.status === 401 || Date.now() >= current.expiresAt) {
    lock();
    throw Error('Your Google session expired. Sign in again to open your list.');
  }
  const body = await response.json();
  if (current !== session) throw Error('Your Google session ended.');
  if (!response.ok)
    throw Object.assign(Error(body.error?.message || 'Google could not access this workbook.'), {
      status: response.status,
    });
  return body;
}
function sheets(current, path, options) {
  const id = current.sheetId ? '/' + encodeURIComponent(current.sheetId) : '';
  return googleRequest(current, 'https://sheets.googleapis.com/v4/spreadsheets' + id + path, options);
}
async function readRemote(current) {
  const meta = await sheets(current, '?fields=sheets.properties(title,sheetId,gridProperties(rowCount))');
  const tab = meta.sheets?.find(sheet => sheet.properties.title === 'SantaWorkshop')?.properties;
  if (!tab) return { tab: null, rows: [], signature: '' };
  const data = await sheets(current, '/values/' + encodeURIComponent("'SantaWorkshop'!A:B"));
  const rows = data.values || [];
  return { tab, rows, signature: JSON.stringify(rows) };
}
function decodeRows(rows) {
  if (rows[0]?.[0] !== 'SantaWorkshop-v1')
    throw Error('The SantaWorkshop tab contains another format. Choose a different workbook.');
  const result = emptyList();
  for (const row of rows.slice(2)) {
    if (!row[0]) continue;
    if (!['recipients', 'gifts', 'watchlist'].includes(row[0])) throw Error('Unknown spreadsheet record type.');
    result[row[0]].push(JSON.parse(row[1]));
  }
  return validate(result);
}
async function syncTask(task) {
  if (!isConnected() || busy) return false;
  const current = session;
  const controls = [...$('edit-form').querySelectorAll('button,input,select,textarea')];
  controls.forEach(control => {
    control.disabled = true;
  });
  busy = true;
  render();
  try {
    await task(current);
    return current === session;
  } catch (error) {
    if ($('editor').open) $('edit-status').textContent = error.message;
    else notice(error.message);
    return false;
  } finally {
    controls.forEach(control => {
      control.disabled = false;
    });
    busy = false;
    render();
  }
}
async function saveToSheet(next, message) {
  return syncTask(async current => {
    if ($('editor').open) $('edit-status').textContent = 'Saving to Google Sheets…';
    else notice('Saving to Google Sheets…');
    const snapshot = validate(next);
    const remote = await readRemote(current);
    if (remote.signature !== current.signature)
      throw Error('The workbook changed elsewhere. Refresh from Sheets, then reapply your changes.');
    const rows = [
      ['SantaWorkshop-v1', crypto.randomUUID()],
      ['recordType', 'json'],
    ];
    for (const key of ['recipients', 'gifts', 'watchlist']) {
      for (const record of snapshot[key]) rows.push([key, JSON.stringify(record)]);
    }
    const count = Math.max(rows.length, remote.rows.length);
    const requests = [];
    const sheetId = remote.tab?.sheetId ?? 0;
    if (!remote.tab) {
      // Give the new tab an ID distinct from the default first tab.
      const added = await sheets(current, ':batchUpdate', {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: 'SantaWorkshop',
                  gridProperties: { rowCount: Math.max(1000, count), columnCount: 2 },
                },
              },
            },
          ],
        }),
      });
      current.signature = '[]';
      const createdTab = added.replies[0].addSheet.properties;
      requests.push(writeRows(createdTab.sheetId, rows, count));
    } else {
      if (count > remote.tab.gridProperties.rowCount)
        requests.push({
          appendDimension: { sheetId, dimension: 'ROWS', length: count - remote.tab.gridProperties.rowCount },
        });
      requests.push(writeRows(sheetId, rows, count));
    }
    await sheets(current, ':batchUpdate', { method: 'POST', body: JSON.stringify({ requests }) });
    if (current !== session) return;
    current.signature = JSON.stringify(rows);
    state = snapshot;
    notice(message);
  });
}
function writeRows(sheetId, rows, count) {
  return {
    updateCells: {
      range: { sheetId, startRowIndex: 0, endRowIndex: count, startColumnIndex: 0, endColumnIndex: 2 },
      rows: rows.map(row => ({ values: row.map(stringValue => ({ userEnteredValue: { stringValue } })) })),
      fields: 'userEnteredValue',
    },
  };
}
