import { APP_VERSION } from './version.js';
import * as db from './db.js';
import { feedbackFor } from './feedback.js';
import {
  NUTRIENTS, addDays, entryTotals, fromDateKey, isWeightUnit, normaliseUnit, parseNumber, sumEntries, toDateKey,
} from './nutrition.js';

const $ = (selector, root = document) => root.querySelector(selector);

// Builds an element. Text is always inserted as text, never as HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

const whole = (n) => Math.round(n).toLocaleString();
const upTo = (n, digits) => n.toLocaleString(undefined, { maximumFractionDigits: digits });
const plain = (n) => String(Number(n.toFixed(2)));
const SECTION_NAMES = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };

let today = toDateKey(new Date());
let shownDate = today;
let day;

// ---------- Messages ----------

let toastTimer;
function toast(text) {
  $('#toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#toast').textContent = ''), 3000);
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
}

async function changeDay(change) {
  const saved = await db.updateDay(shownDate, change);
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
  const list = el('ul', { className: 'list' }, ...section.entries.map((entry) =>
    el('li', {}, foodRow(entry.name, amountText(entry), entryTotals(entry).calories,
      () => openAmount({ item: entry, sectionId: section.id, entryId: entry.id })))));
  return el('section', { className: 'card meal' }, header, list,
    el('button', { className: 'add', onclick: () => openPicker(section) }, 'Add food'));
}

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
  foods = await db.getFoods();
  renderResults();
  $('#pick-dialog').showModal();
  $('#pick-dialog').scrollTop = 0;
}

function renderResults() {
  const words = $('#search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = foods.filter((f) => words.every((w) => f.name.toLowerCase().includes(w)));
  const empty = foods.length ? 'No saved food matches.' : 'Foods you save will show up here.';
  $('#results').replaceChildren(...(matches.length
    ? matches.map((food) => el('li', {}, foodRow(food.name, servingText(food), food.calories,
        () => openAmount({ item: food, sectionId: targetSectionId }))))
    : [el('li', { className: 'empty' }, empty)]));
}

$('#search').oninput = renderResults;
$('#new-food').onclick = () => openFoodForm(null);

// ---------- Add food: new or fix ----------

let fixing; // The saved food being fixed, or null for a new one.

function openFoodForm(food) {
  const form = $('#food-form');
  fixing = food;
  form.reset();
  clearErrors(form);
  $('#food-title').textContent = food ? 'Fix food' : 'New food';
  if (food) {
    for (const name of ['name', 'servingSize', 'servingUnit', ...NUTRIENTS]) form.elements[name].value = food[name];
  } else {
    form.elements.name.value = $('#search').value.trim();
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
      id: crypto.randomUUID(), barcode: null, ...fixing, ...text, ...numbers, updatedAt: Date.now(),
    };
    await db.saveFood(food);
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
  const { item, entryId } = target;
  const form = $('#amount-form');
  amountTarget = target;
  clearErrors(form);
  $('#amount-title').textContent = item.name;
  $('#amount-serving').textContent = `1 serving is ${servingText(item)}`;
  $('#amount-units').hidden = !isWeightUnit(item.servingUnit);
  form.elements.amount.value = entryId ? plain(item.amount) : '1';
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

// ---------- Navigation ----------

for (const button of document.querySelectorAll('nav button')) {
  button.onclick = async () => {
    const { screen } = button.dataset;
    for (const other of document.querySelectorAll('nav button')) {
      if (other === button) other.setAttribute('aria-current', 'page');
      else other.removeAttribute('aria-current');
    }
    await (screen === 'settings' ? showSettings() : showDate(shownDate));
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
  const busy = saving || $('dialog[open]') || document.activeElement?.matches('input') || !$('#settings').hidden;
  if (updateReady && !busy) location.reload();
}

for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('close', () => setTimeout(applyUpdate));
document.addEventListener('focusout', () => setTimeout(applyUpdate));

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  navigator.serviceWorker?.controller?.postMessage('check');
  const now = toDateKey(new Date());
  if (now === today) return;
  // The app was left open overnight.
  const wasOnToday = shownDate === today;
  today = now;
  if ($('dialog[open]')) renderDay(); // Finish what was being entered on the day it was started.
  else showDate(wasOnToday ? today : shownDate);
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
} catch (error) {
  console.error(error);
  $('#today').replaceChildren(el('p', { className: 'card' },
    'Your saved data couldn’t be opened. Nothing was deleted. Close the app fully and open it again with a connection.'));
}
