# CLAUDE.md — awLIB

School library program (Electron, TypeScript, Vite, SQLite). Speak Turkish with the user; `*.md` documents are Turkish. Decisions and open questions: `docs/yol-haritasi.md` — read it first. Nothing in it that waits for approval (importing the old programs' records, the web catalogue) is coded without the user's clear word.

## Rules

- The school's records are real student data. Never put a database, backup or list in the repository (`.gitignore` covers the usual ones); real sample files go to `~/Belgeler/DENEME-DOSYALARI/awLIB/`.
- No Turkish ID numbers are stored (user decision).
- Warnings (overdue, loan limit) never block a loan (user decision).
- The window is maximised, never real full screen: the task bar stays visible (user decision).
- `.github/workflows/release.yml`, `scripts/release-assets.mjs` and `scripts/after-pack-linux.cjs` are the same file in the sibling projects; change them everywhere or not at all.

## Structure

- `shared/`: pure helpers used on both sides (text folding, barcode keys, ISBN, dates, Code 128, label sheets).
- `electron/`: the main process holds all data and rules. `store.ts` (schema, migrations), `books.ts` (books, copies, origins, shelves, count, reports), `members.ts` (members, Excel plan/apply), `loans.ts`, `users.ts`, `settings.ts`, `backup.ts`, `library.ts` (open/close/restore, session), `excel.ts` (SheetJS), `updater.ts`, `api.ts`, `main.ts`.
- `src/`: the page, plain TypeScript and DOM (`ui/dom.ts` has `h`, dialogs, tables). It reaches data only through `api.<group>.<name>()` (`src/api.ts`), one IPC channel. A new call goes into `createApi` in `electron/api.ts`; rights are set there: `OPEN` (before login), `ADMIN`, the whole `settings` group (admin), everything else needs a login unless the setting is off.

## Good to know

- SQLite is Node's own `node:sqlite` (no native module to rebuild). `synchronous = FULL`, WAL.
- Schema changes: add an entry to `MIGRATIONS`, never edit one that was released. `user_version` and `application_id` guard restores. Foreign keys are off during a migration, so a table can be rebuilt.
- Dates are local strings (`shared/dates.ts`); a loan is late only after its due day.
- The reader types like a keyboard; `ui/scan.ts` accepts it with or without Enter, and tells it from a hand by speed. `barcodeKey` equates `ı/i` and `*/-` (Turkish layout). Numbers the program gives are 8 digits for the same reason.
- One library, one school (user decision, 2026-12-31): a book from elsewhere only has free text in `copies.origin`; empty means ours. `withdrawn` with an origin reads "Geri gönderildi" and stays out of the default list.
- A barcode may repeat only between different origins. Lookups return a list; the page asks when there is more than one.
- `UserError` messages are shown as they are; other errors are logged and shown as a general message.
- `fillSelect` sets the value after the choices are in place: moving `<option>`s between selects changes the selection.
- xlsx comes from SheetJS's own server (`cdn.sheetjs.com`); the npm registry copy is old and has known holes.
- The updater asks GitHub's latest release and checks `SHA256SUMS.txt`; it works only while the repository is public (public since 2026-12-31).
- Tests: `npm test` (services, on compiled code), `npm run test:electron` (needs a display; own profile through `AWLIB_USER_DATA`; `AWLIB_SHOTS=<folder>` keeps screenshots and the label PDF).
