# Nutrition

A small food log that installs on a phone from the browser. Plain HTML, CSS and JavaScript, no build step.

## Changing the app
1. Edit the files.
2. Raise the number in `version.js`.
3. Push to `main`. Phones pick it up the next time the app is opened with a connection.

If you add a new file, also add it to the list at the top of `sw.js` so it works offline.

## Changing the database
Logs live only on the phone, so an update must never drop them. In `db.js`, never edit an existing
migration. Add a new function to the end of the list; each phone runs only the ones it hasn't had yet.
