// Turning everything on the phone into a backup file, and reading one back safely.
import { NUTRIENTS, cleanFood, dayNumber } from './nutrition.js';

// Raise this only if the layout changes, and keep readBackup able to read every older one.
const FORMAT = 1;

export function makeBackup({ days, goalHistory, foods }) {
  return JSON.stringify({ app: 'nutrition', format: FORMAT, savedAt: new Date().toISOString(), days, goalHistory, foods });
}

// Whether to show the reminder. Before the first backup, the wait counts from the first day logged.
export function backupDue({ on, days, snoozed }, lastBackup, firstDay, today) {
  const since = lastBackup ?? firstDay;
  return on && snoozed !== today && since !== null && dayNumber(today) - dayNumber(since) >= days;
}

const isNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const isText = (t) => typeof t === 'string' && t !== '';
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d));
const isGoal = (g) => g !== null && typeof g === 'object' && [...NUTRIENTS, 'wiggle'].every((n) => isNumber(g[n]));

const isEntry = (e) => e !== null && typeof e === 'object' && isText(e.id) && isText(e.name) && isText(e.servingUnit)
  && isNumber(e.servingSize) && e.servingSize > 0 && isNumber(e.amount)
  && (e.amountUnit === 'serving' || (['g', 'oz'].includes(e.amountUnit) && ['g', 'oz'].includes(e.servingUnit)))
  && NUTRIENTS.every((n) => isNumber(e[n]));

const isSection = (s) => s !== null && typeof s === 'object' && isText(s.id)
  && ['breakfast', 'lunch', 'dinner', 'snack'].includes(s.type) && Array.isArray(s.entries) && s.entries.every(isEntry);

const isDay = (d) => d !== null && typeof d === 'object' && isDate(d.date) && typeof d.finished === 'boolean'
  && (d.weight === null || (isNumber(d.weight) && d.weight > 0)) && (d.goal === null || isGoal(d.goal))
  && Array.isArray(d.sections) && d.sections.every(isSection);

// Fails with a message for the person if the file can't be used. Anything inside it that would
// break the app is left out and counted in `skipped`.
export function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (data?.app !== 'nutrition' || ![data.days, data.goalHistory, data.foods].every(Array.isArray)) {
    throw new Error('That isn’t a complete Nutrition backup file. Nothing was changed.');
  }
  if (!(data.format <= FORMAT)) {
    throw new Error('That backup came from a newer version of the app. Update this one first. Nothing was changed.');
  }
  const days = data.days.filter(isDay);
  const goalHistory = data.goalHistory.filter((g) => isGoal(g) && isDate(g.from));
  const foods = data.foods.map((f) => (f && typeof f === 'object' ? cleanFood(f) : null)).filter(Boolean);
  const skipped = data.days.length + data.goalHistory.length + data.foods.length
    - days.length - goalHistory.length - foods.length;
  return { days, goalHistory, foods, skipped };
}

// Offers the phone's share menu, so the file can go somewhere other than this phone. Without one,
// it goes to Downloads. Returns 'shared', 'downloaded' or 'cancelled'.
// It is a .txt file because Chrome refuses to share .json files.
export async function handOver(text, date) {
  const file = new File([text], `nutrition-backup-${date}.txt`, { type: 'text/plain' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
      console.error(error);
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return 'downloaded';
}
