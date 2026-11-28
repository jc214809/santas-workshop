# Google sign-in and Sheets storage

## Sign-in

- Google Identity Services token client (`google.accounts.oauth2.initTokenClient`) with scope `openid https://www.googleapis.com/auth/spreadsheets`. There's no client secret, and the client ID is `DEFAULT_CLIENT` in `app.js`.
- After sign-in, `openidconnect.googleapis.com/v1/userinfo` gives `sub`. The workbook ID is remembered in `localStorage` under `santas-workshop-workbook-v2:<sub>`, so each Google account on a browser gets its own workbook.
- Workbook choice:
  1. A pasted Sheets link or ID.
  2. Otherwise, the remembered ID.
  3. Otherwise, a new spreadsheet with a `SantaWorkshop` tab.
- **Invites:** `?sheet=<id>` in the page URL (checked against `^[\w-]{15,}$`) sets `invitedSheet` (`readInvite`). Clicking **Sign in** pre-fills `#sheet-id` with it. After signing in to that workbook, the parameter is removed with `history.replaceState`.
  - The **Invite** button builds the link with `inviteLink(session.sheetId)`. It uses `navigator.share` on touch devices and the clipboard otherwise, and shows the link in the notice if both fail.
  - The link grants nothing: Google Sheets sharing controls access. Because the sheet ID comes from a URL, the pre-filled field stays visible in the sign-in dialog before anything is opened.
- **Add editor (`addEditor`, `driveRequest`):** asks for `drive.file` through a second token client, only when the button is used (`include_granted_scopes`, `login_hint` = the signed-in `sub`). It checks that the token's `userinfo.sub` matches the signed-in account, then POSTs a `writer` permission for a `user` with `sendNotificationEmail=true` and an email message containing the invite link, then lists permissions.
  - The Drive token lives on `session.drive` and goes away with the session.
  - Errors are mapped:
    - Drive API disabled → "isn't turned on for this app yet"
    - 404 or `appNotAuthorizedToFile`/`insufficientFilePermissions` → "can only share workbooks it created". `drive.file` only covers files this OAuth client created.
    - 401 → the token is cleared, retry.
  - Needs the Drive API enabled and the `drive.file` scope added in the shared Google Cloud project (README step 8).
- The token and the list live only in memory (`session`, `state`). `lock()` clears both on sign-out, on a 401, or when the token expires (a timer set from `expires_in`).
- The old browser-only key `santas-workshop-v1` must never be read. `tests.cjs` asserts this.

## Workbook format (`SantaWorkshop!A:B`)

| Row | A | B |
| --- | --- | --- |
| 1 | `SantaWorkshop-v1` | random revision UUID |
| 2 | `recordType` | `json` |
| 3+ | `recipients` / `gifts` / `watchlist` | one record as JSON |

- `decodeRows()` rejects a tab whose A1 isn't `SantaWorkshop-v1`, and any unknown record type. Then `validate()` runs.
- Writes use `updateCells` with `stringValue`, so user text is never evaluated as a formula.

## Saving

- Every change goes through `saveToSheet(next, message)` → `syncTask`:
  - It sets `busy`, disables the editor's controls, and re-renders.
  - It re-reads the tab and compares it with `current.signature` (the JSON of the last rows read or written). A mismatch aborts with "The workbook changed elsewhere…".
  - It rewrites every row and clears any leftover rows from a longer previous list. It appends grid rows if needed.
- `state` updates only after the write succeeds.
- Two saves at the same moment can still overlap, because Sheets has no compare-and-set.

## Validation (`validate`)

- `version: 1`, at most 500 recipients, and at most 5,000 gifts + watchlist items. IDs must be unique.
- Prices are `null` or a finite number from 0 to 1e9. `null` means unknown, and `0` is a real zero.
- Gifts store `recipientIds`, a de-duplicated list of recipient IDs. An empty list means **Up for grabs**. Every ID must reference a recipient. Rows from before shared gifts have a single `recipientId` (`null` or an ID). `validate()` converts them on load, and the next save writes `recipientIds`. Watchlist items have neither.
- Budgets: `totals(gifts, personId)` counts each shared gift at `paid / recipientIds.length` toward a person. The overall stats count it once. Deleting a recipient removes them from every gift's list, so a gift left with no one moves to Up for grabs. Statuses: `Searching`, `Purchased`, `Wrapped`, `Delivered`. Anything but `Searching` counts as bought.
