// Copies each day to the owner's own Google Sheet, through the script in google-sheet-script.gs.
// Off until a script link is pasted in Settings. The link is kept only on the phone. It must never
// go in this code, because anyone who has it can write to the sheet.
import { getAllDays, getSheet, updateSheet } from './db.js';
import { NUTRIENTS, entryTotals, sumEntries } from './nutrition.js';

// The script finds each column by its name and adds any it hasn't seen, so a new one can be added here
// without touching the script.
const COLUMNS = [
  'Date', 'Finished', 'Calories', 'Protein (g)', 'Carbs (g)', 'Fat (g)',
  'Goal calories', 'Goal protein (g)', 'Goal carbs (g)', 'Goal fat (g)', 'Morning weight (lb)',
  'Breakfast', 'Lunch', 'Dinner', 'Snacks',
];
const MOST_ROWS = 100; // In one request.

const round = (n, places) => Number(n.toFixed(places));

function describe(entry) {
  const { name, amount, amountUnit, servingSize, servingUnit } = entry;
  const howMuch = amountUnit === 'serving'
    ? `${round(amount, 2)} × ${round(servingSize, 2)} ${servingUnit}` : `${round(amount, 2)} ${amountUnit}`;
  return `${howMuch} ${name} (${Math.round(entryTotals(entry).calories)} cal)`;
}

export function rowFor(day) {
  const entries = day.sections.flatMap((s) => s.entries);
  const totals = sumEntries(entries);
  const eaten = (type) => day.sections.filter((s) => s.type === type).flatMap((s) => s.entries).map(describe).join('; ');
  return [
    day.date,
    day.finished ? 'Yes' : 'No',
    // Left blank when nothing was logged, so an empty day doesn't count as zero in an average.
    ...NUTRIENTS.map((n) => (entries.length ? round(totals[n], n === 'calories' ? 0 : 1) : '')),
    ...NUTRIENTS.map((n) => day.goal?.[n] ?? ''),
    day.weight ?? '',
    ...['breakfast', 'lunch', 'dinner', 'snack'].map(eaten),
  ];
}

// The rows that differ from what the sheet was last sent. Today waits until it's finished. A day with
// nothing in it is skipped, unless the sheet still has what used to be there.
export function rowsToSend(days, sent, today) {
  return days
    .filter((d) => d.date < today || (d.date === today && d.finished))
    .filter((d) => d.date in sent || d.weight !== null || d.sections.some((s) => s.entries.length))
    .map(rowFor)
    .filter((row) => sent[row[0]] !== JSON.stringify(row));
}

// Accepts only the address of a deployed script, so the log can't be sent anywhere else by mistake.
export const isScriptLink = (text) => /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(text);

// Sent as plain text because Google's scripts can't answer the check a browser makes before sending JSON.
async function post(link, rows) {
  const response = await fetch(link, {
    method: 'POST', body: JSON.stringify({ columns: COLUMNS, rows }), signal: AbortSignal.timeout(60000),
  });
  const answer = await response.json();
  if (!answer.ok) throw new Error(answer.error);
}

async function sendOnce(today) {
  const { link, sent } = await getSheet();
  if (!link) return 0;
  const rows = rowsToSend(await getAllDays(), sent, today);
  for (let i = 0; i < rows.length; i += MOST_ROWS) {
    const batch = rows.slice(i, i + MOST_ROWS);
    await post(link, batch);
    await updateSheet((sheet) => {
      // Disconnected or changed to another sheet in the meantime.
      if (sheet.link !== link) return;
      for (const row of batch) sheet.sent[row[0]] = JSON.stringify(row);
    });
  }
  return rows.length;
}

// Resolves to how many days were sent. One at a time, so two runs can't send the same day.
let last = Promise.resolve();
export function sendToSheet(today) {
  last = last.catch(() => {}).then(() => sendOnce(today));
  return last;
}

// A new link starts again with every day.
export const connect = (link) => updateSheet((sheet) => Object.assign(sheet, { link, sent: {} }));
export const disconnect = () => connect(null);
export const isConnected = async () => Boolean((await getSheet()).link);
