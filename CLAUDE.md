# CLAUDE.md — awLIB

School library program (Electron, TypeScript, Vite, SQLite). Speak Turkish with the user; `*.md` documents are Turkish. Decisions and open questions: `docs/yol-haritasi.md` — read it first. Nothing in it that waits for approval (importing the old programs' records, the web catalogue) is coded without the user's clear word.

## Rules

- The school's records are real student data. Never put a database, backup or list in the repository (`.gitignore` covers the usual ones); real sample files go to `~/Belgeler/DENEME-DOSYALARI/awLIB/`.
- A backup of the user's own library goes to `~/Belgeler/YEDEKLER/awLIB_YYMMDD_HHMM.awlib`; the last two stay (user decision, 2027-01-01). The program's own `yedekler/` folder looks after itself.
- No Turkish ID numbers are stored (user decision).
- Warnings (overdue, loan limit) never block a loan (user decision).
- The window is maximised, never real full screen: the task bar stays visible (user decision).
- `.github/workflows/release.yml`, `scripts/release-assets.mjs` and `scripts/after-pack-linux.cjs` are the same file in the sibling projects; change them everywhere or not at all.

## Structure

- `shared/`: pure helpers used on both sides (text folding, barcode keys, ISBN, dates, Code 128, label sheets).
- `electron/`: the main process holds all data and rules. `store.ts` (schema, migrations), `books.ts` (books, copies, origins, shelves, count, reports), `members.ts` (members, Excel plan/apply), `loans.ts`, `users.ts`, `intake.ts` (toplu kayıt: scanned books wait in the `intake` table until saved), `booklist.ts` (books from Excel: plan/view/apply), `lookup.ts` (Open Library), `waiting.ts` (ayırtma), `catalog.ts` (web catalogue), `covers.ts` (cover pictures: table `covers`, Open Library), `settings.ts`, `backup.ts`, `library.ts` (open/close/restore, session), `excel.ts` (SheetJS, blank templates), `updater.ts`, `api.ts`, `main.ts`.
- `src/`: the page, plain TypeScript and DOM (`ui/dom.ts` has `h`, dialogs, tables). It reaches data only through `api.<group>.<name>()` (`src/api.ts`), one IPC channel. A new call goes into `createApi` in `electron/api.ts`; rights are set there: `OPEN` (before login), `ADMIN`, the whole `settings` group (admin), everything else needs a login unless the setting is off.

## Good to know

- SQLite is Node's own `node:sqlite` (no native module to rebuild). `synchronous = FULL`, WAL.
- Schema changes: add an entry to `MIGRATIONS`, never edit one that was released. `user_version` and `application_id` guard restores. Foreign keys are off during a migration, so a table can be rebuilt.
- Dates are local strings (`shared/dates.ts`); a loan is late only after its due day.
- The reader types like a keyboard; `ui/scan.ts` accepts it with or without Enter, and tells it from a hand by speed. `barcodeKey` equates `ı/i` and `*/-` (Turkish layout). Numbers the program gives are 8 digits for the same reason.
- One library, one school (user decision, 2026-12-31): a book from elsewhere only has free text in `copies.origin`; empty means ours. `withdrawn` with an origin reads "Geri gönderildi" and stays out of the default list.
- A barcode may repeat only between different origins. Lookups return a list; the page asks when there is more than one.
- `UserError` messages are shown as they are; other errors are logged and shown as a general message.
- Pages with long lists use `listPage` (`src/app.ts`): only `.list` scrolls, the top of the page and the column names stay (user request, 2027-01-01).
- Member barcodes are 60000000 + member id (`memberCode`); book numbers start at 70000001. A scan is looked up as a book first.
- A reservation is for a book, not a copy; lending to the waiting member closes it, undoing that loan reopens it.
- Web catalogue: `web/katalog/` is live at www.madematik.com/kutuphane/ (`npm run katalog` uploads the page, never the list; ask before uploading). `catalogFile` is public data: nothing about members, loans, barcodes, notes or origins may go in. Covers go after the list, only those the server lacks (`missing`), named by the hash of their content; `COLORS` in `katalog.js` matches `shared/cover.ts`. The address and key live in the `settings` table (so in backups too); which computer updates the catalogue, in `katalog.json` beside the database (never in a backup). An administrator can renew the key from the program, so `npm run katalog` leaves the server's `ayar.php` alone; `-- --yeni-anahtar` replaces it. Never print the key (`.local/katalog-anahtar.txt` holds a copy).
- `fillSelect` sets the value after the choices are in place: moving `<option>`s between selects changes the selection.
- Dewey: `shared/dewey.ts` follows the Turkish National Bibliography (410 Turkish, 810 Turkish literature), not the American original (user decision, 2026-12-31).
- Book information comes only from Open Library, by ISBN, up to 10 at once (single parallel requests time out). No shop sites; the ministry's catalogue refuses automatic queries. Tests never ask the real service.
- A label is needed only for a number the program gave when the ISBN is missing or shared by two copies (`#needLabel`).
- xlsx comes from SheetJS's own server (`cdn.sheetjs.com`); the npm registry copy is old and has known holes.
- The updater asks GitHub's latest release and checks `SHA256SUMS.txt`; it works only while the repository is public (public since 2026-12-31).
- Tests: `npm test` (services, on compiled code), `npm run test:electron` (needs a display; own profile through `AWLIB_USER_DATA`; `AWLIB_HEADLESS=1` shows no window, use it so the user's typing does not land in the test; `AWLIB_SHOTS=<folder>` keeps screenshots and the label PDF).
