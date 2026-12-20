# Google sign-in and Sheets storage

## Sign-in

- Code: `src/google/signin.js` (Connect dialog, `onSignInToken`), `src/google/workbook-search.js` (`findWorkbook`, `chooseWorkbook`), `src/google/invite.js`, `src/google/sharing.js` (Add editor), `src/google/sheets.js` (`googleRequest`, `readRemote`, `saveToSheet`).
- Google Identity Services token client (`google.accounts.oauth2.initTokenClient`) with scope `openid https://www.googleapis.com/auth/spreadsheets` plus `DRIVE_SCOPE` (`drive.file`). Granular consent lets the user untick Drive, so the callback checks `hasGrantedAllScopes(result,DRIVE_SCOPE)`. If Drive was granted, the sign-in token is also stored as `current.drive`, so Add editor needs no second consent. There's no client secret, and the client ID is `DEFAULT_CLIENT` in `src/google/signin.js`.
- After sign-in, `openidconnect.googleapis.com/v1/userinfo` gives `sub`. The workbook ID is remembered in `localStorage` under `santas-workshop-workbook-v2:<sub>`, so each Google account on a browser gets its own workbook.
- Workbook choice:
  1. A pasted Sheets link or ID.
  2. Otherwise, the remembered ID. If reading it fails with 403/404 (deleted, trashed or unshared), the key is removed and step 3 runs. A pasted link that fails is reported, not searched.
  3. Otherwise, **search Drive** (`findWorkbook` → `searchWorkbooks`): `files.list` for non-trashed spreadsheets named `Santa’s Workshop` (or with a straight apostrophe), newest first, at most 10. Each candidate's `'SantaWorkshop'!A:A` is read. A 400 (no `SantaWorkshop` tab) or an A1 other than `SantaWorkshop-v1` drops it. Any other error (rate limit, outage) marks the search `incomplete`, and nothing opens without asking. `googleRequest` errors carry `status`. An empty tab counts, with 0 items.
     - Exactly one, and the search was complete → open it.
     - Several → `chooseWorkbook` lists them in `#workbook-choices` (owner, modified date, people/gift counts). The user picks one. The app never guesses.
     - None, Drive not granted, or the search failed → the same panel offers only **Create a new workbook**, with the reason.
     - `chooseWorkbook` resolves to an ID, `''` (create), or `null`. Close/Esc, the dialog's `close` event (Chrome closes a modal on a repeated Esc without `cancel`) and `pagehide` call `choosing(null)`, which signs out without creating anything. If the dialog closed during the search, `chooseWorkbook` resolves `null` straight away.
     - `drive.file` only sees files this OAuth client created (shared with Disney Planning). A workbook another account created and shared won't appear, so editors still need the invite link or a pasted link.
  4. Create a new spreadsheet with a `SantaWorkshop` tab only when the user chooses to.
- **Invites:** `?sheet=<id>` in the page URL (checked against `^[\w-]{15,}$`) sets `invitedSheet` (`readInvite`). Clicking **Sign in** pre-fills `#sheet-id` with it. After signing in to that workbook, the parameter is removed with `history.replaceState`.
  - The **Invite** button builds the link with `inviteLink(session.sheetId)`. It uses `navigator.share` on touch devices and the clipboard otherwise, and shows the link in the notice if both fail.
  - The link grants nothing: Google Sheets sharing controls access. Because the sheet ID comes from a URL, the pre-filled field stays visible in the sign-in dialog before anything is opened.
- **Add editor (`addEditor`, `driveRequest`):** uses `current.drive` from sign-in. If Drive wasn't granted at sign-in, or its token got a 401, it asks for `drive.file` through a second token client, only when the button is used (`include_granted_scopes`, `login_hint` = the signed-in `sub`). It checks that the token's `userinfo.sub` matches the signed-in account, then POSTs a `writer` permission for a `user` with `sendNotificationEmail=true` and an email message containing the invite link, then lists permissions.
  - The Drive token lives on `session.drive` and goes away with the session.
  - Errors are mapped:
    - Drive API disabled → "isn't turned on for this app yet"
    - 404 or `appNotAuthorizedToFile`/`insufficientFilePermissions` → "can only share workbooks it created". `drive.file` only covers files this OAuth client created.
    - 401 → the token is cleared, retry.
  - Needs the Drive API enabled and the `drive.file` scope added in the shared Google Cloud project (README step 8).
- The list lives only in memory (`state`). `lock()` clears it and `session` on sign-out, on a 401, when the token expires (a timer set from `expires_in`), and on `pagehide`.
- **Remembered sign-in (`autoSignIn`, as in Disney Planning):** a successful sign-in keeps `{ sub, token, expiresAt, scope }` in `localStorage` under `santas-workshop-sign-in-v1`. On page load (`whenGoogleReady` waits for the async GIS script), if that account has a remembered workbook and there's no invite link, the app signs in without a click:
  - The kept token, while more than `TOKEN_REUSE_MARGIN_MS` (5 min) is left. No request goes to Google, so there's no pop-up on iPhone Safari. The kept `scope` decides whether Drive was granted.
  - Otherwise a token request with `prompt: 'none'` and `login_hint` = the sub, which uses the browser's Google session.
  - Failures are quiet: the app just stays signed out. A kept token that fails is dropped, then the silent request is tried once.
  - A 401 drops the token but keeps the account (`forgetToken`). **Sign out** forgets both (`forgetSignIn`), so automatic sign-in stops until the next manual one. `pagehide` keeps them.
  - Trade-off: the token sits in `localStorage` for up to an hour, readable by any script on the page, so `esc()`/`validURL()` matter even more. Anyone using the same browser profile is signed in as you, hidden people included, until you Sign out.
  - **While it runs (`showAutoSignIn`):** `#connect` is disabled and reads "Signing in…" (`aria-busy`). `#sign-in-message` (`role="status"`) reads "Signing you in with Google…" with a CSS spinner (`.busy`). Every end clears this: `failSignIn`, `finishSignIn`, `cancelSignIn`. If Google never answers (a silent request can hang when cookies are blocked), it gives up after `AUTO_SIGN_IN_MS` (15 s). A later answer is then ignored, because `signingIn` is off.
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
  - It re-reads the tab's rows and compares them with `current.signature` (the JSON of the last rows read or written). A mismatch aborts with "The workbook changed elsewhere…".
  - One read per save: the tab's properties (sheet ID, row count) are kept on `current.tab` (and `current.private.tab`) from sign-in, Sync and the last write, so only the rows are fetched (`readRemote(current, id, knownTab)`). If that rows read gets a 400 (tab deleted or renamed elsewhere), it falls back to reading the properties too. The kept tab is cleared before each write, so a failed write re-reads it next time.
  - It rewrites every row and clears any leftover rows from a longer previous list. It appends grid rows if needed.
- `state` updates only after the write succeeds, except for status pills (below).
- **Status pills (`advanceStatus`, `saveStatuses` in `src/list/gift-row.js`):** a click changes `state` and re-renders at once, and queues the change (`pendingStatuses`, keyed by list and gift, remembering the saved status `from`). `STATUS_SAVE_MS` (700 ms) after the last click, one `saveToSheet` sends them all: "Marked delivered." for one gift, "Updated the status of N gifts." for several. The header reads "Saving…" while any are queued.
  - A save already in flight (`busy`) makes it wait and try again. Clicks made during a save stay queued and are put back on the list the save sets.
  - If the save fails, every queued and in-flight status goes back to `from`.
  - Hiding the tab (`visibilitychange` → hidden) sends the queue at once. A queue from a session that has ended is dropped, never saved to the next one.
  - Closing the tab within the wait, before the hide fires, can still lose a click.
- Two saves at the same moment can still overlap, because Sheets has no compare-and-set.

## People only you see (`src/google/private.js`)

- A shared workbook can't hide rows from its editors: they can open the Sheet itself. So a recipient with `hidden: true`, and **every gift whose `recipientIds` includes one**, is saved to a second spreadsheet, "Santa’s Workshop – private (only you)", in the signed-in user's Drive. It is never shared. `state` in memory is the merge of both workbooks.
- **Finding it:** after the shared workbook is read, `loadPrivate` runs a Drive `files.list` for spreadsheets the user owns (`'me' in owners`) with `appProperties` `santasWorkshopPrivateFor` = the shared workbook's ID. This works on any device, because `drive.file` sees files this client created. The name doesn't match the workbook search, so the private file is never offered as a list to open.
- `current.private` is `{ ready: true, id, signature, ids, body }`, where `id` is `''` until the first hide, or `{ ready: false, reason }` when Drive wasn't granted or the read failed. When it isn't ready, hidden people aren't shown, the editor's "Only I can see this person" box is disabled with the reason, and `savePrivate` **refuses** to save a hidden record. It never writes one to the shared workbook instead. A failed read (Drive granted) shows a sticky warning after sign-in or Sync (`privateWarning`).
- **Format:** the same as the shared tab, but only `recipients` and `gifts` rows. The private gifts may point at shared people, so `readPrivateRows` doesn't validate them; `mergeLists` validates the merged list. A private gift's link to a shared person who has since been deleted is dropped.
- **Saving (`saveToSheet`):** `splitList` splits the merged list. The shared half is always written, the private half only when its rows changed (`body`), and the private workbook is created (Drive `files.create`, then the tab is added) on the first hide. Each workbook checks its own signature. Whichever side gains records is written first, so a save cut off between the two leaves a duplicate. `mergeLists` treats a record found in both as private, so nothing is lost and nothing hidden is shown.
- Every person does this for themselves: a co-editor can hide people in their own private workbook too.
- **Limits:** gifts saved to the shared workbook before someone was hidden stay in that Sheet's version history, which editors can open (the help text says so). A gift for a hidden person and a shared person shows only in the owner's view, so the shared person's totals differ between views. The JSON export includes hidden people. The watchlist is never private. `checkForRemoteChanges` only watches the shared workbook.

## Validation (`validate`)

- Recipients keep `hidden: true` only when it's set (see above).
- `version: 1`, at most 500 recipients, and at most 5,000 gifts + watchlist items. IDs must be unique.
- Prices are `null` or a finite number from 0 to 1e9. `null` means unknown, and `0` is a real zero.
- Gifts store `recipientIds`, a de-duplicated list of recipient IDs. An empty list means **Up for grabs**. Every ID must reference a recipient. Rows from before shared gifts have a single `recipientId` (`null` or an ID). `validate()` converts them on load, and the next save writes `recipientIds`. Watchlist items have neither.
- Budgets: `totals(gifts, personId)` counts each shared gift at `paid / recipientIds.length` toward a person. The overall stats count it once. On each person's card, `priceText` shows the same share (`$60.00 share`) with the full paid/target price under it; Up for grabs and the watchlist show the full price. `spendingSummary` ("Spending") shows three totals (spent so far, left across the budgets, how many are over and how many people have nothing bought yet), then a card per recipient with a ring for the share of their budget used, using the same share-based spend. Cards sort by % used (over budget first) and people without a budget come last with "· no budget". Over budget turns the ring `--red`, gives the card a red edge and always adds "⚠ $X over" text, so colour is never the only signal. On screens wider than 600 px it sits above the Christmas list (hidden on the watchlist and when there are no recipients). On phones (`isPhone()`) it moves to a third **📊 Spending** tab (`view==='spending'`), which hides the cards, search/filter row and add buttons. Tab labels shorten to Gifts / Watchlist there. Widening past 600 px while on that tab falls back to the Christmas list (a `matchMedia` change listener re-renders). Over budget turns the fill `--red` and always adds "⚠ Over by $X" text, so colour is never the only signal. It's hidden on the watchlist and when there are no recipients. Deleting a recipient removes them from every gift's list, so a gift left with no one moves to Up for grabs. Statuses, in order: `Searching`, `Purchased`, `Delivered`, `Wrapped` (the pill steps through them; Wrapped is last). Anything but `Searching` counts as bought.

## Share, sign-in and delete (phase 4)

- **Share list:** one dialog (`#share-dialog`) opened by both the Invite and Add editor header buttons: **Copy invite link** (`#copy-invite`, in `invite.js`), the email field, and who has access.
- **Sign-in:** the submit button reads **Sign in with Google**; the existing-sheet link field sits behind **Open a different list…** (`#other-list`), which opens automatically for an invite link.
- **Delete:** asks inline in the dialog footer (`#delete-confirm`: Yes, delete / Cancel) rather than `confirm()`; deleting a person says that shared gifts stay with the others.
