import { APP_VERSION } from './version.js';
import { backupDue, handOver, makeBackup, readBackup } from './backup.js';
import { lookUp, normaliseBarcode } from './barcode.js';
import * as db from './db.js';
import { $, el, swipeToDelete, upTo, whole } from './dom.js';
import { feedbackFor } from './feedback.js';
import {
  NUTRIENTS, addDays, dayNumber, entryTotals, fromDateKey, isWeightUnit, mealsToCopy, normaliseUnit, parseNumber, sumEntries,
  toDateKey, whatFits,
} from './nutrition.js';
import { startScanning, stopScanning } from './scanner.js';
import * as sheet from './sheet.js';
import * as sync from './sync.js';
import { showTrends } from './trends.js';

const plain = (n) => String(Number(n.toFixed(2)));
const SECTION_NAMES = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

let today = toDateKey(new Date());
let shownDate = today;
let day;

// ---------- Messages ----------

let toastTimer;
function toast(text, undo) {
  const hide = () => $('#toast').replaceChildren();
  const button = undo && el('button', { onclick: () => { hide(); undo(); } }, 'Undo');
  $('#toast').replaceChildren(text, ...(button ? [button] : []));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, undo ? 6000 : 3000);
}

function reportError(error) {
  console.error(error);
  toast('That didn’t save. Please try again.');
}

// Runs one save at a time, so a double tap can't add something twice.
let saving = false;
async function save(action) {
  if (saving) return;
  saving = true;
  try {
    await action();
  } catch (error) {
    reportError(error);
  } finally {
    saving = false;
  }
}

function confirmDelete(text, action) {
  $('#confirm-text').textContent = text;
  $('#confirm-yes').onclick = () => {
    $('#confirm-dialog').close();
    save(action);
  };
  $('#confirm-dialog').showModal();
}

// ---------- Today ----------

function dateLabel(key) {
  if (key === today) return 'Today';
  if (key === addDays(today, -1)) return 'Yesterday';
  const date = fromDateKey(key);
  const year = date.getFullYear() === fromDateKey(today).getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year });
}

async function showDate(key) {
  if (!key || key > today) return;
  shownDate = key;
  const loaded = await db.getDay(key);
  if (shownDate !== key) return; // Moved on to another day while this one was loading.
  day = loaded;
  $('#weight').value = day.weight ?? '';
  $('#weight').removeAttribute('aria-invalid');
  renderDay();
  showReminder().catch(console.error);
}

async function changeDay(change, date = shownDate) {
  const saved = await db.updateDay(date, change);
  if (saved.date === shownDate) {
    day = saved;
    renderDay();
  }
}

function bar(value, goal) {
  const fill = el('i');
  fill.style.width = `${goal ? Math.min(100, (value / goal) * 100) : 0}%`;
  return el('div', { className: value > goal ? 'bar over' : 'bar' }, fill);
}

function renderDay() {
  $('#date-label').textContent = dateLabel(shownDate);
  $('#date-input').max = today;
  $('#date-input').value = shownDate;
  $('#next-day').disabled = shownDate >= today;

  const totals = sumEntries(day.sections.flatMap((s) => s.entries));
  const { goal } = day;
  const ofGoal = (n, unit) => el('span', { className: 'of-goal' }, goal ? ` / ${whole(goal[n])}${unit}` : unit);
  $('#totals').replaceChildren(
    el('div', { className: 'calories' }, el('strong', {}, whole(totals.calories)), ofGoal('calories', ' cal')),
    ...(goal ? [bar(totals.calories, goal.calories)] : []),
    el('div', { className: 'macros' }, ...['protein', 'carbs', 'fat'].map((n) =>
      el('div', {},
        el('span', { className: 'name' }, n[0].toUpperCase() + n.slice(1)),
        el('b', {}, whole(totals[n])), ofGoal(n, ' g'),
        goal && bar(totals[n], goal[n])))),
    ...(goal ? [] : [el('p', { className: 'hint' }, 'Set your daily goals in Settings.')]),
  );

  const parts = [snackButton(0)];
  day.sections.forEach((section, i) => parts.push(sectionCard(section), snackButton(i + 1)));
  $('#sections').replaceChildren(...parts);

  $('#finish').replaceChildren(day.finished
    ? el('div', { className: 'card finished' },
        ...feedbackFor(day).map((line) => el('p', {}, line)),
        el('footer', {}, 'Day finished',
          el('button', { className: 'text-button', onclick: () => setFinished(false) }, 'Undo')))
    : el('button', { className: 'primary', onclick: () => setFinished(true) }, 'Finish Day'));
}

const setFinished = (finished) => save(async () => {
  await changeDay((d) => { d.finished = finished; });
  if (finished) $('#finish').scrollIntoView({ block: 'end' });
  sendInBackground();
});

function snackButton(position) {
  const button = el('button', {
    onclick: () => save(() => changeDay((d) => {
      d.sections.splice(position, 0, { id: crypto.randomUUID(), type: 'snack', entries: [] });
    })),
  }, '+');
  const before = day.sections[position];
  button.ariaLabel = before ? `Add snack before ${SECTION_NAMES[before.type]}` : 'Add snack at the end';
  return el('div', { className: 'gap' }, button);
}

function sectionCard(section) {
  const name = SECTION_NAMES[section.type];
  const header = el('header', {}, el('h2', {}, name));
  if (section.entries.length) header.append(el('span', {}, `${whole(sumEntries(section.entries).calories)} cal`));
  if (section.type === 'snack') {
    const remove = () => changeDay((d) => { d.sections = d.sections.filter((s) => s.id !== section.id); });
    header.append(el('button', {
      className: 'text-button danger',
      onclick: () => (section.entries.length
        ? confirmDelete('Delete this snack and everything in it?', remove)
        : save(remove)),
    }, 'Delete'));
  }
  const list = el('ul', { className: 'list' }, ...section.entries.map((entry) => {
    const row = el('li', {}, foodRow(entry.name, amountText(entry), entryTotals(entry).calories,
      () => openAmount({ item: entry, sectionId: section.id, entryId: entry.id })));
    swipeToDelete(row, () => removeEntry(section.id, entry));
    return row;
  }));
  return el('section', { className: 'card meal' }, header, list,
    el('div', { className: 'actions' },
      el('button', { onclick: () => openPicker(section) }, 'Add food'),
      el('button', { onclick: () => openCopy(section) }, 'Copy a meal')));
}

const removeEntry = (sectionId, entry) => save(async () => {
  const date = shownDate;
  let position;
  await changeDay((d) => {
    const { entries } = d.sections.find((s) => s.id === sectionId);
    position = entries.findIndex((e) => e.id === entry.id);
    if (position >= 0) entries.splice(position, 1);
  }, date);
  if (position < 0) return;
  toast('Food deleted', () => save(() => changeDay((d) => {
    d.sections.find((s) => s.id === sectionId)?.entries.splice(position, 0, entry);
  }, date)));
});

function foodRow(name, detail, calories, onclick) {
  return el('button', { onclick },
    el('span', { className: 'what' }, name, el('small', {}, detail)),
    el('span', {}, whole(calories)));
}

const servingText = (food) => `${upTo(food.servingSize, 2)} ${food.servingUnit}`;

function amountText(entry) {
  if (entry.amountUnit !== 'serving') return `${upTo(entry.amount, 2)} ${entry.amountUnit}`;
  return `${upTo(entry.amount, 2)} × ${servingText(entry)}`;
}

$('#prev-day').onclick = () => showDate(addDays(shownDate, -1));
$('#next-day').onclick = () => showDate(addDays(shownDate, 1));
$('#pick-date').onclick = () => $('#date-input').showPicker();
$('#date-input').onclick = (event) => event.stopPropagation();
$('#date-input').onchange = (event) => showDate(event.target.value);

// Saved on every keystroke, so closing the app straight away loses nothing.
$('#weight').oninput = async (event) => {
  const weight = parseNumber(event.target.value);
  const valid = weight === null || weight > 0;
  event.target.ariaInvalid = String(!valid);
  if (!valid) return;
  try {
    const saved = await db.updateDay(shownDate, (d) => { d.weight = weight; });
    if (saved.date === shownDate) day = saved;
  } catch (error) {
    reportError(error);
  }
};

// ---------- Forms ----------

// Reads the named number fields. Marks any that are blank or invalid and returns null if there are some.
function readNumbers(form, names, mustBePositive = []) {
  const values = {};
  const bad = [];
  for (const name of names) {
    const value = parseNumber(form.elements[name].value);
    const ok = value !== null && !Number.isNaN(value) && !(mustBePositive.includes(name) && value === 0);
    form.elements[name].ariaInvalid = String(!ok);
    if (ok) values[name] = value;
    else bad.push(name);
  }
  if (bad.length) form.elements[bad[0]].focus();
  return bad.length ? null : values;
}

function clearErrors(form) {
  $('.error', form).textContent = '';
  form.querySelectorAll('[aria-invalid]').forEach((input) => input.removeAttribute('aria-invalid'));
}

for (const form of document.querySelectorAll('form')) {
  form.addEventListener('input', (event) => event.target.removeAttribute('aria-invalid'));
}

// ---------- Add food: choose ----------

let foods = [];
let targetSectionId;

async function openPicker(section) {
  targetSectionId = section.id;
  $('#pick-title').textContent = `Add to ${SECTION_NAMES[section.type].toLowerCase()}`;
  $('#search').value = '';
  $('#fits-only').checked = false;
  $('#fits-row').hidden = !day.goal;
  foods = await db.getFoods();
  renderResults();
  $('#pick-dialog').showModal();
  $('#pick-dialog').scrollTop = 0;
}

function renderResults() {
  const words = $('#search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = foods.filter((f) => words.every((w) => f.name.toLowerCase().includes(w)));
  if ($('#fits-only').checked) {
    renderFits(matches);
    return;
  }
  $('#fits-left').textContent = '';
  const empty = foods.length ? 'No saved food matches.' : 'Foods you save will show up here.';
  $('#results').replaceChildren(...(matches.length
    ? matches.map((food) => el('li', {}, foodRow(food.name, servingText(food), food.calories,
        () => openAmount({ item: food, sectionId: targetSectionId }))))
    : [el('li', { className: 'empty' }, empty)]));
}

// Shows only foods that fit in what's left of the day's goal, with how much of each would.
function renderFits(matches) {
  const totals = sumEntries(day.sections.flatMap((s) => s.entries));
  const left = Object.fromEntries(NUTRIENTS.map((n) => [n, day.goal[n] - totals[n]]));
  const amount = (n) => whole(Math.max(0, left[n]));
  $('#fits-left').textContent =
    `Left: ${amount('calories')} cal, ${amount('protein')} g protein, ${amount('carbs')} g carbs, ${amount('fat')} g fat`;
  const found = whatFits(matches, left);
  $('#results').replaceChildren(...(found.length
    ? found.map(({ food, servings }) => {
        const macros = ['protein', 'carbs', 'fat'].map((n) => `${whole(food[n] * servings)} g ${n}`).join(', ');
        return el('li', {}, foodRow(food.name, `${upTo(servings, 1)} × ${servingText(food)}\n${macros}`,
          food.calories * servings, () => openAmount({ item: food, sectionId: targetSectionId, amount: servings })));
      })
    : [el('li', { className: 'empty' }, 'None of these foods fit in what’s left.')]));
}

$('#search').oninput = renderResults;
$('#fits-only').onchange = renderResults;
$('#new-food').onclick = () => openFoodForm(null, { food: { name: $('#search').value.trim() } });

// ---------- Copy a meal ----------

const COPY_DAYS = 14; // How far back to offer meals from.

async function openCopy({ id, type }) {
  const date = shownDate;
  const meals = mealsToCopy(await db.getDays(addDays(date, -COPY_DAYS), date), { date, id, type });
  $('#copy-title').textContent = `Copy to ${SECTION_NAMES[type].toLowerCase()}`;
  $('#copy-results').replaceChildren(...(meals.length
    ? meals.map((meal) => el('li', {}, foodRow(`${dateLabel(meal.date)}, ${SECTION_NAMES[meal.type].toLowerCase()}`,
        meal.entries.map((e) => e.name).join(', '), sumEntries(meal.entries).calories, () => copyMeal(meal, id))))
    : [el('li', { className: 'empty' }, 'Meals you log will show up here.')]));
  $('#copy-dialog').showModal();
  $('#copy-dialog').scrollTop = 0;
}

// Adds to whatever is already there. The copies get their own ids, so changing one leaves the original alone.
const copyMeal = (meal, sectionId) => save(async () => {
  await changeDay((d) => {
    d.sections.find((s) => s.id === sectionId).entries
      .push(...meal.entries.map((e) => ({ ...e, id: crypto.randomUUID() })));
  });
  $('#copy-dialog').close();
  toast(`Copied ${several(meal.entries.length, 'food')}`);
});

// ---------- Add food: scan ----------

const SCAN_MESSAGES = {
  scanning: 'Hold the barcode inside the box.',
  unsupported: 'This browser can’t scan barcodes. Use Chrome on Android, or type the number below.',
  blocked: 'The camera is blocked. Allow it for this app in your phone’s settings, or type the number below.',
  'no-camera': 'The camera couldn’t be started. Type the number below.',
};

let scanId = 0; // Changes whenever a scan ends, so a slow lookup can't open a form after Cancel.

async function runCamera() {
  $('#viewfinder').hidden = false;
  $('#scan-status').textContent = 'Starting the camera…';
  const state = await startScanning($('#camera'), useBarcode);
  if (state === 'stopped') return;
  $('#viewfinder').hidden = state !== 'scanning';
  $('#scan-status').textContent = SCAN_MESSAGES[state];
}

$('#scan-food').onclick = () => {
  $('#code-form').reset();
  clearErrors($('#code-form'));
  $('#scan-dialog').showModal();
  runCamera();
};

$('#scan-dialog').addEventListener('close', () => {
  scanId++;
  stopScanning();
});

$('#code-form').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  const code = normaliseBarcode(form.elements.code.value);
  clearErrors(form);
  if (code) {
    useBarcode(code);
    return;
  }
  form.elements.code.ariaInvalid = 'true';
  $('.error', form).textContent = 'That isn’t a full barcode number. Check the digits, including the small ones at each end.';
};

// Your own saved foods come first: they've been checked, and they work offline.
async function useBarcode(barcode) {
  stopScanning();
  const id = ++scanId;
  $('#viewfinder').hidden = true;
  const [saved] = foods.filter((f) => f.barcode === barcode).sort((a, b) => b.updatedAt - a.updatedAt);
  if (saved) {
    $('#scan-dialog').close();
    openAmount({ item: saved, sectionId: targetSectionId });
    return;
  }
  $('#scan-status').textContent = 'Looking it up…';
  let found = null;
  let note = 'This barcode isn’t in the food database. Fill it in from the label once, and it will be here next time you scan it.';
  try {
    found = await lookUp(barcode);
    if (found) {
      note = 'From Open Food Facts, which anyone can edit. Check it against the label before saving.';
      if (found.servingText) note += ` Serving listed as ${found.servingText}.`;
    }
  } catch (error) {
    console.error(error);
    note = 'The food database couldn’t be reached. Fill it in from the label, or cancel and scan again later.';
  }
  if (id !== scanId) return;
  $('#scan-dialog').close();
  openFoodForm(null, { food: { ...found?.food, barcode }, note });
}

// ---------- Add food: new or fix ----------

let fixing; // The saved food being fixed, or null for a new one.
let newBarcode; // The barcode a new food was scanned from, if any.

// `start` fills in a new food: what is known about it so far, and a note to show above the form.
function openFoodForm(food, start = {}) {
  const form = $('#food-form');
  fixing = food;
  newBarcode = start.food?.barcode ?? null;
  form.reset();
  clearErrors(form);
  $('#food-title').textContent = food ? 'Fix food' : 'New food';
  $('#food-note').textContent = start.note ?? '';
  for (const name of ['name', 'servingSize', 'servingUnit', ...NUTRIENTS]) {
    form.elements[name].value = (food ?? start.food)?.[name] ?? '';
  }
  $('#food-dialog').showModal();
}

$('#food-form').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  clearErrors(form);
  const numbers = readNumbers(form, ['servingSize', ...NUTRIENTS], ['servingSize']);
  const text = { name: form.elements.name.value.trim(), servingUnit: normaliseUnit(form.elements.servingUnit.value) };
  for (const name of ['servingUnit', 'name']) {
    if (text[name]) continue;
    form.elements[name].ariaInvalid = 'true';
    form.elements[name].focus();
  }
  if (!numbers || !text.name || !text.servingUnit) {
    $('.error', form).textContent = 'Fill in the marked boxes. Use 0 if there is none.';
    return;
  }
  save(async () => {
    const food = {
      id: crypto.randomUUID(), barcode: newBarcode, ...fixing, ...text, ...numbers,
      // Always later than the version being fixed, even if the other phone's clock runs ahead.
      updatedAt: Math.max(Date.now(), (fixing?.updatedAt ?? 0) + 1),
    };
    await db.saveFood(food);
    syncInBackground();
    foods = await db.getFoods();
    renderResults();
    $('#food-dialog').close();
    if ($('#amount-dialog').open) $('#amount-dialog').close();
    openAmount({ item: food, sectionId: targetSectionId });
  });
};

// ---------- Add food: amount ----------

// `item` is a saved food when adding, or the log entry itself when editing.
let amountTarget;

function openAmount(target) {
  const { item, entryId, amount = 1 } = target;
  const form = $('#amount-form');
  amountTarget = target;
  clearErrors(form);
  $('#amount-title').textContent = item.name;
  $('#amount-serving').textContent = `1 serving is ${servingText(item)}`;
  $('#amount-units').hidden = !isWeightUnit(item.servingUnit);
  form.elements.amount.value = plain(entryId ? item.amount : amount);
  form.elements.amountUnit.value = entryId ? item.amountUnit : 'serving';
  $('.primary', form).textContent = entryId ? 'Save' : 'Add';
  $('#fix-food').hidden = Boolean(entryId);
  $('#delete-entry').hidden = !entryId;
  renderPreview();
  $('#amount-dialog').showModal();
  form.elements.amount.focus();
  form.elements.amount.select();
}

function readAmount() {
  const { amount, amountUnit } = $('#amount-form').elements;
  return { amount: parseNumber(amount.value), amountUnit: amountUnit.value };
}

function renderPreview() {
  const typed = readAmount();
  if (!(typed.amount > 0)) {
    $('#amount-preview').textContent = '';
    return;
  }
  const t = entryTotals({ ...amountTarget.item, ...typed });
  $('#amount-preview').textContent =
    `${whole(t.calories)} cal, ${upTo(t.protein, 1)} g protein, ${upTo(t.carbs, 1)} g carbs, ${upTo(t.fat, 1)} g fat`;
}

$('#amount-form').oninput = renderPreview;

$('#amount-form').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  clearErrors(form);
  if (!readNumbers(form, ['amount'], ['amount'])) {
    $('.error', form).textContent = 'Enter an amount above 0.';
    return;
  }
  const typed = readAmount();
  const { item, sectionId, entryId } = amountTarget;
  save(async () => {
    await changeDay((d) => {
      const { entries } = d.sections.find((s) => s.id === sectionId);
      if (entryId) {
        Object.assign(entries.find((e) => e.id === entryId), typed);
      } else {
        // The entry keeps its own copy of the numbers, so fixing the food later doesn't change it.
        const { name, servingSize, servingUnit, calories, protein, carbs, fat } = item;
        entries.push({
          id: crypto.randomUUID(), foodId: item.id, name, servingSize, servingUnit, calories, protein, carbs, fat, ...typed,
        });
      }
    });
    $('#amount-dialog').close();
    $('#pick-dialog').close();
  });
};

$('#fix-food').onclick = () => openFoodForm(amountTarget.item);

$('#delete-entry').onclick = () => {
  const { sectionId, entryId } = amountTarget;
  save(async () => {
    await changeDay((d) => {
      const section = d.sections.find((s) => s.id === sectionId);
      section.entries = section.entries.filter((e) => e.id !== entryId);
    });
    $('#amount-dialog').close();
  });
};

// ---------- Settings ----------

const GOAL_FIELDS = [...NUTRIENTS, 'wiggle'];

async function showSettings() {
  const form = $('#goal-form');
  const goal = await db.getGoal(today);
  clearErrors(form);
  for (const name of GOAL_FIELDS) form.elements[name].value = goal?.[name] ?? '';
  if (!goal) form.elements.wiggle.value = 100;
  showAccount();
  showSheet();
  showLastBackup();
  await showReminderSettings();
}

$('#goal-form').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  clearErrors(form);
  const goal = readNumbers(form, GOAL_FIELDS, ['calories']);
  if (!goal) {
    $('.error', form).textContent = 'Fill in the marked boxes.';
    return;
  }
  save(async () => {
    await db.saveGoal(goal, today);
    document.activeElement.blur();
    toast('Goals saved');
  });
};

// ---------- Settings: shared foods ----------

const SIGN_IN_ERRORS = {
  'auth/popup-blocked': 'The sign-in window was blocked. Allow pop-ups for this app in Chrome, then try again.',
  'auth/popup-closed-by-user': 'Sign-in was closed before it finished.',
  'auth/cancelled-popup-request': 'Sign-in was closed before it finished.',
  'auth/user-cancelled': 'Sign-in was canceled.',
  'auth/unauthorized-domain': 'This site isn’t on the list of authorized domains in Firebase yet.',
  'auth/network-request-failed': 'Google couldn’t be reached. Check your connection and try again.',
};

function showShared(text, button) {
  $('#shared-status').textContent = text;
  $('#sign-in').hidden = button !== 'sign-in';
  $('#sign-out').hidden = button !== 'sign-out';
}

// Sends and receives foods, then brings an open food list up to date.
async function syncFoods() {
  const changed = await sync.sync();
  if (!changed) return;
  foods = await db.getFoods();
  if ($('#pick-dialog').open) renderResults();
}

// For syncing that nobody is waiting on. If it fails, the foods stay queued for next time.
async function syncInBackground() {
  if (!sync.isTurnedOn()) return;
  try {
    if (await sync.currentAccount()) await syncFoods();
  } catch (error) {
    console.error(error);
  }
}

async function showAccount() {
  showShared('Checking…');
  let email;
  try {
    email = await sync.currentAccount();
    if (!email) {
      showShared('Sign in to share your saved foods. Your log and weight aren’t shared.', 'sign-in');
      return;
    }
    showShared(`Signed in as ${email}. Syncing…`, 'sign-out');
    await syncFoods();
    showShared(`Signed in as ${email}. Your saved foods are up to date.`, 'sign-out');
  } catch (error) {
    console.error(error);
    if (error.code === 'permission-denied') {
      showShared(`Signed in as ${email}, but this account isn’t allowed to use the shared list.`, 'sign-out');
      return;
    }
    const waiting = (await db.getUnsentFoods()).length;
    const queue = waiting ? ` ${waiting} ${waiting === 1 ? 'food is' : 'foods are'} waiting to be sent.` : '';
    showShared(`The shared list couldn’t be reached. Everything else still works.${queue} (${error.code ?? 'offline'})`,
      email && 'sign-out');
  }
}

$('#sign-in').onclick = async () => {
  try {
    await sync.signIn();
  } catch (error) {
    console.error(error);
    showShared(SIGN_IN_ERRORS[error.code] ?? `Sign-in didn’t work. (${error.code ?? error.message})`, 'sign-in');
    return;
  }
  showAccount();
};

$('#sign-out').onclick = async () => {
  try {
    await sync.signOut();
  } catch (error) {
    console.error(error);
  }
  showAccount();
};

// ---------- Settings: Google Sheet ----------

// Anything that fails stays unsent and is tried again the next time the app is opened.
function sendInBackground() {
  sheet.sendToSheet(today).catch(console.error);
}

async function showSheet() {
  const connected = await sheet.isConnected();
  $('#sheet-form').hidden = connected;
  $('#sheet-stop').hidden = !connected;
  $('#sheet-status').textContent = connected ? 'Connected. Sending…' : '';
  if (!connected) return;
  let text;
  try {
    const count = await sheet.sendToSheet(today);
    text = count ? `Connected. Sent ${several(count, 'day')}.` : 'Connected. Your sheet is up to date.';
  } catch (error) {
    console.error(error);
    text = `The sheet couldn’t be updated. The app will try again the next time you open it. If this keeps happening, check that the script’s access is set to Anyone. (${error.message})`;
  }
  if (await sheet.isConnected()) $('#sheet-status').textContent = text;
}

$('#sheet-form').onsubmit = (event) => {
  event.preventDefault();
  const form = event.target;
  const link = form.elements.link.value.trim();
  clearErrors(form);
  if (!sheet.isScriptLink(link)) {
    form.elements.link.ariaInvalid = 'true';
    $('.error', form).textContent = 'That isn’t a script link. It starts with https://script.google.com/macros/s/ and ends with /exec.';
    return;
  }
  save(async () => {
    await sheet.connect(link);
    form.reset();
    showSheet();
  });
};

$('#sheet-stop').onclick = () => save(async () => {
  await sheet.disconnect();
  await showSheet();
});

// ---------- Settings: backup ----------

const several = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

async function showLastBackup() {
  const date = await db.getLastBackup();
  $('#backup-status').textContent = date ? `Last backup: ${dateLabel(date)}.` : 'No backup saved yet.';
}

const saveBackup = () => save(async () => {
  const outcome = await handOver(makeBackup(await db.readEverything()), today);
  if (outcome === 'cancelled') return;
  await db.setLastBackup(today);
  await showLastBackup();
  await showReminder();
  if (outcome === 'downloaded') {
    $('#backup-status').textContent = 'Saved to this phone’s Downloads. Copy it somewhere else too, in case you lose the phone.';
    if (!$('#today').hidden) toast('Saved to Downloads. Copy it somewhere else too.');
  }
});
$('#save-backup').onclick = saveBackup;

// The card on the Today screen, when a backup is due.
async function showReminder() {
  const [reminder, last, first] = await Promise.all([db.getReminder(), db.getLastBackup(), db.getFirstDay()]);
  $('#reminder').hidden = shownDate !== today || !backupDue(reminder, last, first, today);
  if ($('#reminder').hidden) return;
  $('#reminder').replaceChildren(
    el('p', {}, last
      ? `Your last backup was ${several(dayNumber(today) - dayNumber(last), 'day')} ago.`
      : 'You haven’t saved a backup yet. If you lose this phone, your log goes with it.'),
    el('div', {},
      el('button', { className: 'text-button', onclick: saveBackup }, 'Save a backup'),
      el('button', { className: 'text-button', onclick: () => changeReminder({ snoozed: today }) }, 'Not today')));
}

async function showReminderSettings() {
  const { on, days } = await db.getReminder();
  $('#remind-on').checked = on;
  $('#remind-days').value = days;
  $('#remind-how-often').hidden = !on;
}

// Not run through save(), which would drop a second change made while the first is still saving.
async function changeReminder(changes) {
  try {
    await db.updateReminder(changes);
  } catch (error) {
    reportError(error);
  }
  await showReminderSettings();
  await showReminder();
}

$('#remind-on').onchange = (event) => changeReminder({ on: event.target.checked, snoozed: null });
$('#remind-days').onchange = (event) => changeReminder({ days: Number(event.target.value), snoozed: null });

$('#pick-backup').onclick = () => $('#backup-file').click();

$('#backup-file').onchange = (event) => {
  const [file] = event.target.files;
  if (!file) return;
  save(async () => {
    const status = $('#backup-status');
    let backup;
    try {
      backup = readBackup(await file.text());
    } catch (error) {
      status.textContent = error.message;
      return;
    } finally {
      event.target.value = ''; // So the same file can be picked again.
    }
    const { days, kept, foods: foodCount } = await db.restoreEverything(backup);
    await showSettings();
    await showLastBackup();
    const notes = [`Restored ${several(days, 'day')} and ${several(foodCount, 'food')}.`];
    if (kept) notes.push(`${several(kept, 'day')} already on this phone ${kept === 1 ? 'was' : 'were'} left alone.`);
    if (backup.skipped) notes.push(`${several(backup.skipped, 'damaged item')} couldn’t be restored.`);
    status.textContent = notes.join(' ');
  });
};

// ---------- Navigation ----------

for (const button of document.querySelectorAll('nav button')) {
  button.onclick = async () => {
    const { screen } = button.dataset;
    for (const other of document.querySelectorAll('nav button')) {
      if (other === button) other.setAttribute('aria-current', 'page');
      else other.removeAttribute('aria-current');
    }
    await { today: () => showDate(shownDate), trends: () => showTrends(today), settings: showSettings }[screen]();
    for (const main of document.querySelectorAll('.screen')) main.hidden = main.id !== screen;
    scrollTo(0, 0);
    applyUpdate();
  };
}

for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => button.closest('dialog').close();
}

// ---------- Updates and coming back to the app ----------

// A new version is ready. Switch to it, but never while something is being typed.
let updateReady = false;
function applyUpdate() {
  const busy = saving || $('dialog[open]') || document.activeElement?.matches('input') || $('#today').hidden;
  if (updateReady && !busy) location.reload();
}

for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', () => setTimeout(applyUpdate));
document.addEventListener('focusout', () => setTimeout(applyUpdate));

document.addEventListener('visibilitychange', () => {
  // Let go of the camera while the app is in the background.
  if ($('#scan-dialog').open && !$('#viewfinder').hidden) {
    if (document.hidden) stopScanning();
    else runCamera();
  }
  if (document.hidden) return;
  navigator.serviceWorker?.controller?.postMessage('check');
  syncInBackground();
  const now = toDateKey(new Date());
  if (now === today) {
    sendInBackground();
    return;
  }
  // The app was left open overnight.
  const wasOnToday = shownDate === today;
  today = now;
  sendInBackground();
  if ($('dialog[open]')) renderDay(); // Finish what was being entered on the day it was started.
  else showDate(wasOnToday ? today : shownDate);
  if (!$('#trends').hidden) showTrends(today).catch(console.error);
});

// ---------- Start ----------

$('#version').textContent = APP_VERSION;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data !== 'updated') return;
    updateReady = true;
    applyUpdate();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(console.error);
}

// Asks Android not to clear our data when the phone runs low on space.
navigator.storage?.persist?.();

try {
  await db.openDatabases();
  await showDate(today);
  syncInBackground();
  sendInBackground();
} catch (error) {
  console.error(error);
  $('#today').replaceChildren(el('p', { className: 'card' },
    'Your saved data couldn’t be opened. Nothing was deleted. Close the app fully and open it again with a connection.'));
}
