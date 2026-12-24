// Signing in to the shared food list. Firebase is only loaded when this is used, so the rest of the
// app never waits for it. These settings are meant to be public: the database rules in the
// Firebase console decide who gets in.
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
  return session.currentUser?.email ?? null;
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

// Whether the signed-in account is allowed to use the shared list.
export async function hasAccess() {
  const { store, database } = await load();
  try {
    await store.getDocs(store.query(store.collection(database, 'foods'), store.limit(1)));
    return true;
  } catch (error) {
    if (error.code === 'permission-denied') return false;
    throw error;
  }
}
