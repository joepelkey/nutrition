# Nutrition

A small food log that installs on a phone from the browser. Plain HTML, CSS and JavaScript, no build step.

Scanned barcodes are looked up in [Open Food Facts](https://world.openfoodfacts.org), a free database
whose data is under the Open Database License. Only the barcode number is sent.

## Shared foods
Saved foods sync between phones through Firebase (`sync.js`). Logs, weight and goals are never shared this way.
Who can sign in to the list is set in the Firestore rules in the Firebase console, not here.

## Google Sheet
Each phone can copy its days to its owner's own Google Sheet (`sheet.js`). It is off until a link is pasted in
Settings. Days are sent when they're finished, and anything changed or missed is sent the next time the app opens.

To set up a sheet:
1. Make a Google Sheet with a tab called `Nutrition Daily`.
2. In the sheet, open Extensions > Apps Script, replace what's there with `google-sheet-script.gs`, and save.
3. Choose Deploy > New deployment > Web app. Set "Execute as" to yourself and "Who has access" to Anyone.
4. Paste the web app link into the app under Settings > Google Sheet.

Treat the link like a password. Anyone who has it can write to the sheet, though not read it, so never commit it.

## Changing the app
1. Edit the files.
2. Raise the number in `version.js`.
3. Push to `main`. Phones pick it up the next time the app is opened with a connection.

If you add a new file, also add it to the list at the top of `sw.js` so it works offline.

## Changing the database
Logs live only on the phone, so an update must never drop them. In `db.js`, never edit an existing
migration. Add a new function to the end of the list; each phone runs only the ones it hasn't had yet.
