// The shared food list. Only saved foods are ever sent: this file can't see the log or weights.
// Firebase is loaded only when this is used, so the rest of the app never waits for it. These settings are meant to be public: the database rules in the
// Firebase console decide who gets in.
import { getSyncPosition, getUnsentFoods, markSent, mergeFoods } from './db.js';
import { NUTRIENTS } from './nutrition.js';

const FIREBASE = 'https://www.gstatic.com/firebasejs/13.5.1';
const CONFIG = {
  apiKey: 'AIzaSyA3L-GAqJib8hqo6Wrvz0KYHZqNWFsfGsw',
  authDomain: 'nutrition-1f79b.firebaseapp.com',
  projectId: 'nutrition-1f79b',
  storageBucket: 'nutrition-1f79b.firebasestorage.app',
  messagingSenderId: '269335944944',
  appId: '1:269335944944:web:b4b969eba55722d07fec35',
};

let loading;
function load() {
  loading ??= (async () => {
    const [{ initializeApp }, auth, store] = await Promise.all(
      ['app', 'auth', 'firestore-lite'].map((name) => import(`${FIREBASE}/firebase-${name}.js`)));
    const app = initializeApp(CONFIG);
    return { auth, store, session: auth.getAuth(app), database: store.getFirestore(app) };
  })().catch((error) => {
    loading = null; // Try again next time.
    throw error;
  });
  return loading;
}

// The signed-in email, or null.
export async function currentAccount() {
  const { session } = await load();
  await session.authStateReady();
  const email = session.currentUser?.email ?? null;
  // Remembered so the app only loads Firebase at startup on phones that use the shared list.
  if (email) localStorage.setItem('shared-foods', 'on');
  else localStorage.removeItem('shared-foods');
  return email;
}

// Must be called straight from a tap, after currentAccount() has finished, or the pop-up is blocked.
export async function signIn() {
  const { auth, session } = await load();
  const provider = new auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  await auth.signInWithPopup(session, provider);
}

export async function signOut() {
  const { auth, session } = await load();
  await auth.signOut(session);
}

export const isTurnedOn = () => localStorage.getItem('shared-foods') === 'on';

// Exactly what is shared about a food. Returns null for anything that isn't a usable food.
function sharedFields(food) {
  const isNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const isText = (t) => typeof t === 'string' && t !== '';
  const { id, name, servingSize, servingUnit, barcode, updatedAt } = food;
  if (![id, name, servingUnit].every(isText) || !isNumber(updatedAt)) return null;
  if (!isNumber(servingSize) || servingSize === 0 || !NUTRIENTS.every((n) => isNumber(food[n]))) return null;
  const nutrients = Object.fromEntries(NUTRIENTS.map((n) => [n, food[n]]));
  return { id, name, servingSize, servingUnit, ...nutrients, barcode: isText(barcode) ? barcode : null, updatedAt };
}

// Gets everything added or changed since last time. `syncedAt` is set by the server, so it doesn't
// depend on either phone's clock. The newest one is read again each time in case it had a twin.
async function receive({ store, database }) {
  const position = await getSyncPosition();
  const since = position ? [store.where('syncedAt', '>=', new store.Timestamp(position.seconds, position.nanoseconds))] : [];
  const { docs } = await store.getDocs(
    store.query(store.collection(database, 'foods'), ...since, store.orderBy('syncedAt')));
  if (!docs.length) return false;
  const { seconds, nanoseconds } = docs.at(-1).get('syncedAt');
  const foods = docs.map((d) => sharedFields({ ...d.data(), id: d.id })).filter(Boolean);
  return mergeFoods(foods, { seconds, nanoseconds });
}

// Sends one food, unless the shared list already has a newer version of it.
async function send({ store, database }, food) {
  const shared = sharedFields(food);
  if (shared) {
    const place = store.doc(database, 'foods', food.id);
    await store.runTransaction(database, async (tx) => {
      const theirs = await tx.get(place);
      if (theirs.exists() && theirs.get('updatedAt') >= food.updatedAt) return;
      tx.set(place, { ...shared, syncedAt: store.serverTimestamp() });
    });
  }
  await markSent(food);
}

async function syncOnce() {
  const firebase = await load();
  let changed = await receive(firebase);
  const unsent = await getUnsentFoods();
  for (let i = 0; i < unsent.length; i += 10) {
    await Promise.all(unsent.slice(i, i + 10).map((food) => send(firebase, food)));
  }
  if (unsent.length) changed = (await receive(firebase)) || changed;
  return changed;
}

// Resolves to true if any foods on this phone changed. Calls made while one is running share a
// single extra run afterwards, so nothing saved in the meantime is missed.
let running = null;
let next = null;
export function sync() {
  if (!running) {
    running = syncOnce().finally(() => (running = null));
    return running;
  }
  next ??= running.catch(() => {}).then(() => {
    next = null;
    return sync();
  });
  return next;
}
