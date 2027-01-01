/**
 * Receives days from the Nutrition app and writes them to this spreadsheet, one row per day.
 * It can only add or update days. It never sends anything back from the sheet.
 *
 * This is a copy for safekeeping. The one that runs is in the sheet, under Extensions > Apps Script.
 * Don't put the deployed link in this repository: anyone who has it can write to the sheet.
 *
 * @OnlyCurrentDoc
 */
const TAB = 'Nutrition Daily';

function doPost(event) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const { columns, rows } = JSON.parse(event.postData.contents);
    check(columns, rows);
    saveRows(columns, rows);
    SpreadsheetApp.flush();
    return reply({ ok: true });
  } catch (error) {
    return reply({ ok: false, error: String(error.message) });
  } finally {
    lock.releaseLock();
  }
}

function reply(answer) {
  return ContentService.createTextOutput(JSON.stringify(answer)).setMimeType(ContentService.MimeType.JSON);
}

function check(columns, rows) {
  const ok = Array.isArray(columns) && columns[0] === 'Date' && columns.length <= 40
    && columns.every((name) => typeof name === 'string' && name !== '' && name.length <= 60)
    && Array.isArray(rows) && rows.length <= 500
    && rows.every((row) => Array.isArray(row) && row.length === columns.length
      && /^\d{4}-\d\d-\d\d$/.test(row[0])
      && row.every((cell) => typeof cell === 'number' || (typeof cell === 'string' && cell.length <= 5000)));
  if (!ok) throw new Error('The sheet script didn’t understand what the app sent.');
}

// Text that starts like a formula is kept as text.
const asText = (cell) => (typeof cell === 'string' && /^[=+\-@']/.test(cell) ? `'${cell}` : cell);

function saveRows(columns, rows) {
  const book = SpreadsheetApp.getActive();
  const sheet = book.getSheetByName(TAB);
  if (!sheet) throw new Error(`The sheet has no tab called ${TAB}.`);

  // Columns are found by name, so they can be moved, and other columns can be added beside them.
  const headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getDisplayValues()[0];
  while (headers.length && headers[headers.length - 1] === '') headers.pop();
  for (const name of columns) {
    if (headers.includes(name)) continue;
    headers.push(name);
    if (headers.length > sheet.getMaxColumns()) sheet.insertColumnAfter(sheet.getMaxColumns());
    sheet.getRange(1, headers.length).setValue(asText(name));
  }

  // Which row each day is on. New days go at the bottom.
  const dateColumn = headers.indexOf('Date') + 1;
  const zone = book.getSpreadsheetTimeZone();
  const filled = sheet.getLastRow() - 1;
  const dates = filled > 0
    ? sheet.getRange(2, dateColumn, filled, 1).getValues().map(([date]) =>
        (date instanceof Date ? Utilities.formatDate(date, zone, 'yyyy-MM-dd') : String(date)))
    : [];
  const places = rows.map(([date]) => {
    if (!dates.includes(date)) dates.push(date);
    return dates.indexOf(date);
  });
  if (!dates.length) return;
  const missing = dates.length + 1 - sheet.getMaxRows();
  if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);

  columns.forEach((name, i) => {
    const range = sheet.getRange(2, headers.indexOf(name) + 1, dates.length, 1);
    const values = range.getValues();
    places.forEach((place, r) => { values[place][0] = rows[r][i]; });
    range.setValues(values.map(([cell]) => [asText(cell)]));
  });

  sheet.getRange(2, dateColumn, dates.length, 1).setNumberFormat('yyyy-mm-dd');
  if (dates.some((date, i) => i > 0 && date < dates[i - 1])) {
    sheet.getRange(2, 1, dates.length, headers.length).sort(dateColumn);
  }
}
