// Storage on the phone. Private data and foods are kept in two separate databases.
import { goalFor, newDay } from './nutrition.js';

// Each function moves the database up one version. Never edit or remove one that has
// been pushed: add a new one to the end instead.
const PRIVATE_MIGRATIONS = [
  (db) => {
    db.createObjectStore('days', { keyPath: 'date' });
    db.createObjectStore('settings');
  },
];

const FOOD_MIGRATIONS = [
  (db) => {
    db.createObjectStore('foods', { keyPath: 'id' });
  },
  // For the shared list: 'outbox' notes which foods still have to be sent, starting with every food
  // already saved, and 'sync' remembers how far this phone has read.
  (db, tx) => {
    const outbox = db.createObjectStore('outbox', { keyPath: 'id' });
    db.createObjectStore('sync');
    tx.objectStore('foods').openCursor().onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) return;
      outbox.put({ id: cursor.value.id, updatedAt: cursor.value.updatedAt });
      cursor.continue();
    };
  },
];

function open(name, migrations) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, migrations.length);
    request.onupgradeneeded = (event) => {
      for (let v = event.oldVersion; v < migrations.length; v++) {
        migrations[v](request.result, request.transaction);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another window has a newer version of the app: let go so it can upgrade.
      db.onversionchange = () => {
        db.close();
        location.reload();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

let privateDb;
let foodDb;

export async function openDatabases() {
  privateDb = await open('nutrition-private', PRIVATE_MIGRATIONS);
  foodDb = await open('nutrition-foods', FOOD_MIGRATIONS);
}

const result = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });

const goalHistory = async (tx) => (await result(tx.objectStore('settings').get('goalHistory'))) ?? [];

export async function getDay(date) {
  const tx = privateDb.transaction(['days', 'settings']);
  const day = (await result(tx.objectStore('days').get(date))) ?? newDay(date);
  day.goal ??= goalFor(await goalHistory(tx), date);
  return day;
}

// The saved days from one date to another, oldest first. Days never opened for logging aren't included.
export async function getDays(from, to) {
  return result(privateDb.transaction('days').objectStore('days').getAll(IDBKeyRange.bound(from, to)));
}

export async function getAllDays() {
  return result(privateDb.transaction('days').objectStore('days').getAll());
}

// Reads the day, lets `change` modify it, and saves it, all in one step so edits can't overwrite
// each other. The first save fixes the goal that day keeps.
export async function updateDay(date, change) {
  const tx = privateDb.transaction(['days', 'settings'], 'readwrite');
  const done = finished(tx);
  const day = (await result(tx.objectStore('days').get(date))) ?? newDay(date);
  day.goal ??= goalFor(await goalHistory(tx), date);
  change(day);
  tx.objectStore('days').put(day);
  await done;
  return day;
}

export async function getGoal(date) {
  return goalFor(await goalHistory(privateDb.transaction('settings')), date);
}

// Applies from `today` on. Earlier days keep the goal they had.
export async function saveGoal(goal, today) {
  const tx = privateDb.transaction(['days', 'settings'], 'readwrite');
  const done = finished(tx);
  const history = (await goalHistory(tx)).filter((g) => g.from !== today);
  history.push({ from: today, ...goal });
  tx.objectStore('settings').put(history, 'goalHistory');
  const day = await result(tx.objectStore('days').get(today));
  if (day) tx.objectStore('days').put({ ...day, goal });
  await done;
}

export async function getFoods() {
  const foods = await result(foodDb.transaction('foods').objectStore('foods').getAll());
  return foods.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveFood(food) {
  const tx = foodDb.transaction(['foods', 'outbox'], 'readwrite');
  const done = finished(tx);
  tx.objectStore('foods').put(food);
  tx.objectStore('outbox').put({ id: food.id, updatedAt: food.updatedAt });
  await done;
}

// ---------- Shared list ----------

// The foods still waiting to be sent.
export async function getUnsentFoods() {
  const tx = foodDb.transaction(['foods', 'outbox']);
  const [foods, waiting] = await Promise.all(
    [result(tx.objectStore('foods').getAll()), result(tx.objectStore('outbox').getAllKeys())]);
  const ids = new Set(waiting);
  return foods.filter((food) => ids.has(food.id));
}

// Call once a food has been sent. If it was changed again meanwhile, it stays waiting.
export async function markSent({ id, updatedAt }) {
  const tx = foodDb.transaction('outbox', 'readwrite');
  const done = finished(tx);
  const waiting = await result(tx.objectStore('outbox').get(id));
  if (waiting?.updatedAt === updatedAt) tx.objectStore('outbox').delete(id);
  await done;
}

export async function getSyncPosition() {
  return (await result(foodDb.transaction('sync').objectStore('sync').get('position'))) ?? null;
}

// Saves foods from the shared list, keeping this phone's version of any it changed more recently.
// The position is saved in the same step, so an interruption can't skip any.
export async function mergeFoods(incoming, position) {
  const tx = foodDb.transaction(['foods', 'outbox', 'sync'], 'readwrite');
  const done = finished(tx);
  let changed = false;
  for (const food of incoming) {
    const mine = await result(tx.objectStore('foods').get(food.id));
    if (mine && mine.updatedAt >= food.updatedAt) continue;
    tx.objectStore('foods').put(food);
    tx.objectStore('outbox').delete(food.id);
    changed = true;
  }
  tx.objectStore('sync').put(position, 'position');
  await done;
  return changed;
}

// ---------- Backup ----------

export async function readEverything() {
  const tx = privateDb.transaction(['days', 'settings']);
  const [days, history] = await Promise.all([result(tx.objectStore('days').getAll()), goalHistory(tx)]);
  return { days, goalHistory: history, foods: await getFoods() };
}

const isBlank = (day) => day.weight === null && day.sections.every((s) => !s.entries.length);

// Fills in what this phone is missing. Days and goals already here are never replaced, and a food
// is only replaced by a newer version of it. Returns how many of each were added or kept.
export async function restoreEverything({ days, goalHistory: goals, foods }) {
  const count = { days: 0, kept: 0, foods: 0 };
  const tx = privateDb.transaction(['days', 'settings'], 'readwrite');
  const done = finished(tx);
  for (const day of days) {
    if (isBlank(day)) continue;
    const mine = await result(tx.objectStore('days').get(day.date));
    if (mine && !isBlank(mine)) {
      count.kept++;
      continue;
    }
    tx.objectStore('days').put(day);
    count.days++;
  }
  const history = await goalHistory(tx);
  const added = goals.filter((g) => !history.some((mine) => mine.from === g.from));
  tx.objectStore('settings').put([...history, ...added], 'goalHistory');
  await done;

  const foodTx = foodDb.transaction(['foods', 'outbox'], 'readwrite');
  const foodDone = finished(foodTx);
  for (const food of foods) {
    const mine = await result(foodTx.objectStore('foods').get(food.id));
    if (mine && mine.updatedAt >= food.updatedAt) continue;
    foodTx.objectStore('foods').put(food);
    foodTx.objectStore('outbox').put({ id: food.id, updatedAt: food.updatedAt });
    count.foods++;
  }
  await foodDone;
  return count;
}

export async function getLastBackup() {
  return (await result(privateDb.transaction('settings').objectStore('settings').get('lastBackup'))) ?? null;
}

export async function setLastBackup(date) {
  const tx = privateDb.transaction('settings', 'readwrite');
  const done = finished(tx);
  tx.objectStore('settings').put(date, 'lastBackup');
  await done;
}

// `days` is how often to remind, and `snoozed` the date the reminder was last put off.
export async function getReminder() {
  const saved = await result(privateDb.transaction('settings').objectStore('settings').get('backupReminder'));
  return { on: true, days: 7, snoozed: null, ...saved };
}

export async function updateReminder(changes) {
  const tx = privateDb.transaction('settings', 'readwrite');
  const done = finished(tx);
  const settings = tx.objectStore('settings');
  settings.put({ ...(await result(settings.get('backupReminder'))), ...changes }, 'backupReminder');
  await done;
}

export async function getFirstDay() {
  const [first] = await result(privateDb.transaction('days').objectStore('days').getAllKeys(null, 1));
  return first ?? null;
}

// ---------- Google Sheet ----------

// `link` is where days are sent, or null. `sent` holds each day's row as the sheet last got it, by date.
const sheetFrom = (saved) => ({ link: null, sent: {}, ...saved });

export async function getSheet() {
  return sheetFrom(await result(privateDb.transaction('settings').objectStore('settings').get('sheet')));
}

export async function updateSheet(change) {
  const tx = privateDb.transaction('settings', 'readwrite');
  const done = finished(tx);
  const settings = tx.objectStore('settings');
  const sheet = sheetFrom(await result(settings.get('sheet')));
  change(sheet);
  settings.put(sheet, 'sheet');
  await done;
}
