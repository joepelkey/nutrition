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
  const tx = foodDb.transaction('foods', 'readwrite');
  const done = finished(tx);
  tx.objectStore('foods').put(food);
  await done;
}
