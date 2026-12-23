// The Trends screen: weight, calories and macros over time.
import * as db from './db.js';
import { $, el, svg, upTo, whole } from './dom.js';
import { calorieResult } from './feedback.js';
import {
  addDays, averageOf, axisTicks, dayNumber, fromDateKey, intakeSlots, loggedDays, weightTrend,
} from './nutrition.js';

const HEIGHT = 170;
const PAD = { top: 10, right: 6, bottom: 24, left: 44 };
const FOODS = [
  { nutrient: 'calories', name: 'Calories', unit: 'cal' },
  { nutrient: 'protein', name: 'Protein', unit: 'g' },
  { nutrient: 'carbs', name: 'Carbs', unit: 'g' },
  { nutrient: 'fat', name: 'Fat', unit: 'g' },
];

const shortDate = (key) => fromDateKey(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dateRange = (start, end) => (start === end ? shortDate(start) : `${shortDate(start)} – ${shortDate(end)}`);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

let loaded; // What the charts were last drawn from, for redrawing when the phone is turned.

export async function showTrends(today) {
  const length = Number($('#trend-range').elements.range.value);
  const start = addDays(today, 1 - length);
  const days = await db.getDays(addDays(start, -6), today); // 6 extra for the weight average.
  loaded = { today, start, days };
  draw();
}

function draw() {
  const { today, start, days } = loaded;
  const weights = weightTrend(days, start);
  const logged = loggedDays(days, start, today);

  // Someone who just started sees their own days, not a mostly empty chart. Always at least a week.
  const first = [weights[0]?.date, logged[0]?.date, addDays(today, -6)].filter(Boolean).sort()[0];
  const from = first < start ? start : first;
  const width = Math.min(innerWidth, 520) - 64;
  const weekly = dayNumber(today) - dayNumber(from) >= 45;

  $('#trend-cards').replaceChildren(
    weightCard(weights, from, today, width),
    ...FOODS.map((food) => foodCard(food, logged, from, today, weekly ? 7 : 1, width)),
  );
}

$('#trend-range').onchange = () => showTrends(loaded.today).catch(console.error);
$('#trend-range').onsubmit = (event) => event.preventDefault();
addEventListener('resize', () => {
  if (loaded && !$('#trends').hidden) draw();
});

// ---------- Cards ----------

function weightCard(weights, from, today, width) {
  if (!weights.length) return emptyCard('Weight', 'Enter your morning weight on the Today screen and it will show up here.');
  const newest = weights.at(-1);
  const change = newest.average - weights[0].average;
  const amount = Math.abs(change).toFixed(1);
  const direction = amount === '0.0' ? 'No change' : `${change < 0 ? 'Down' : 'Up'} ${upTo(Number(amount), 1)} lb`;

  const all = weights.flatMap((w) => [w.weight, w.average]);
  const ticks = axisTicks(Math.min(...all) - 0.5, Math.max(...all) + 0.5);
  const chart = frame(ticks, width);
  const span = dayNumber(today) - dayNumber(from);
  const x = (date) => PAD.left + 6 + ((dayNumber(date) - dayNumber(from)) / span) * (width - PAD.left - PAD.right - 12);
  const radius = span > 120 ? 2 : span > 45 ? 3 : 4;
  chart.root.append(
    ...dateLabels([[from, x(from), 'start'], [today, x(today), 'end']]),
    ...weights.map((w) => svg('circle', { class: 'weigh-in', cx: x(w.date), cy: chart.y(w.weight), r: radius })),
    svg('polyline', { class: 'line', points: weights.map((w) => `${x(w.date)},${chart.y(w.average)}`).join(' ') }),
    svg('circle', { class: 'line-end', cx: x(newest.date), cy: chart.y(newest.average), r: 4 }),
  );
  return card({
    name: 'Weight',
    chart,
    value: upTo(newest.average, 1),
    unit: 'lb, 7-day average',
    caption: weights.length > 1 ? `${direction} since ${shortDate(weights[0].date)}` : 'Your first weigh-in. A line appears after the next one.',
    key: [['dot', 'Weigh-in'], ['stroke', '7-day average']],
    points: weights.map((w) => ({
      x: x(w.date), value: upTo(w.weight, 1), unit: 'lb', caption: `${shortDate(w.date)}, 7-day average ${upTo(w.average, 1)} lb`,
    })),
    columns: ['Date', 'Weight', 'Average'],
    rows: weights.map((w) => [shortDate(w.date), upTo(w.weight, 1), upTo(w.average, 1)]),
  });
}

function foodCard({ nutrient, name, unit }, logged, from, today, length, width) {
  if (!logged.length) return emptyCard(name, 'Days show up here once you’ve logged food. Today is added when you finish it.');
  const slots = intakeSlots(logged, nutrient, from, today, length);
  const filled = slots.filter((s) => s.value !== null);
  const ticks = axisTicks(0, Math.max(1, ...filled.flatMap((s) => [s.value, s.goal ?? 0])), 3);
  const chart = frame(ticks, width);
  const slotWidth = (width - PAD.left - PAD.right) / slots.length;
  const barWidth = Math.min(24, Math.max(2, slotWidth - 2));
  const middle = (i) => PAD.left + slotWidth * (i + 0.5);

  const bars = new Map(filled.map((s) => {
    const i = slots.indexOf(s);
    return [s, svg('path', { class: 'column', d: column(middle(i) - barWidth / 2, chart.y(s.value), barWidth, chart.y(0)) })];
  }));
  chart.root.append(
    ...dateLabels([[slots[0].start < from ? from : slots[0].start, PAD.left, 'start'], [today, width - PAD.right, 'end']]),
    ...bars.values(),
    svg('path', { class: 'goal', d: goalPath(slots, slotWidth, chart.y) }),
  );

  let caption = `Average of ${count(logged.length, 'logged day')}`;
  if (nutrient === 'calories') {
    const judged = logged.filter((d) => d.goal);
    const hits = judged.filter((d) => calorieResult(Math.round(d.totals.calories), d.goal) === 'hit').length;
    if (judged.length) caption += `, ${hits} on goal`;
  }
  const newestGoal = filled.findLast((s) => s.goal !== null)?.goal;
  const goalText = (s) => (s.goal === null ? '' : `, goal ${whole(s.goal)} ${unit}`);
  return card({
    name,
    chart,
    value: whole(averageOf(logged, nutrient)),
    unit: `${unit} a day`,
    caption,
    key: [
      ['block', length === 1 ? 'Each day' : 'Average for each week'],
      ...(newestGoal == null ? [] : [['dashes', `Goal, now ${whole(newestGoal)} ${unit}`]]),
    ],
    points: filled.map((s) => ({
      x: middle(slots.indexOf(s)),
      mark: bars.get(s),
      value: whole(s.value),
      unit: length === 1 ? unit : `${unit} a day`,
      caption: length === 1
        ? `${shortDate(s.end)}${goalText(s)}`
        : `${dateRange(s.start, s.end)}, ${count(s.days, 'day')} logged${goalText(s)}`,
    })),
    columns: [length === 1 ? 'Date' : 'Week', name, 'Goal'],
    rows: filled.map((s) => [dateRange(s.start, s.end), whole(s.value), s.goal === null ? '–' : whole(s.goal)]),
  });
}

function emptyCard(name, text) {
  return el('section', { className: 'card trend' }, el('h2', {}, name), el('p', { className: 'hint' }, text));
}

function card({ name, chart, value, unit, caption, key, points, columns, rows }) {
  const figure = el('p', { className: 'figure' });
  const note = el('p', { className: 'hint' });
  const read = (p) => {
    figure.replaceChildren(el('strong', {}, p.value), ` ${p.unit}`);
    note.textContent = p.caption;
  };
  const summary = { value, unit, caption };
  read(summary);
  chart.root.setAttribute('aria-label', `${name}: ${value} ${unit}. ${caption}. Use the arrow keys to read each point.`);
  makeReadable(chart.root, points, (p) => read(p ?? summary));

  const row = (cell, values) => el('tr', {}, ...values.map((v) => el(cell, {}, v)));
  return el('section', { className: 'card trend' },
    el('h2', {}, name), figure, note, chart.root,
    el('ul', { className: 'key' }, ...key.map(([mark, text]) => el('li', {}, el('i', { className: mark }), text))),
    el('details', {}, el('summary', {}, 'Show numbers'),
      el('table', {}, el('thead', {}, row('th', columns)), el('tbody', {}, ...rows.toReversed().map((r) => row('td', r))))));
}

// ---------- Drawing ----------

function frame(ticks, width) {
  const [low, high] = [ticks[0], ticks.at(-1)];
  const y = (value) => HEIGHT - PAD.bottom - ((value - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);
  const root = svg('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, class: 'chart', role: 'img', tabindex: 0 },
    ...ticks.flatMap((tick) => [
      svg('line', { class: 'grid', x1: PAD.left, x2: width - PAD.right, y1: y(tick), y2: y(tick) }),
      svg('text', { x: PAD.left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, upTo(tick, 1)),
    ]));
  return { root, y };
}

function dateLabels(labels) {
  return labels.map(([date, x, anchor]) => svg('text', { x, y: HEIGHT - 6, 'text-anchor': anchor }, shortDate(date)));
}

// A bar with a rounded top and a square bottom.
function column(x, top, width, bottom) {
  const r = Math.min(4, width / 2, bottom - top);
  return `M${x},${bottom}V${top + r}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}V${bottom}Z`;
}

// Steps up or down where the goal changed. Slots with nothing logged continue the goal before them.
function goalPath(slots, slotWidth, y) {
  let goal = slots.find((s) => s.goal !== null)?.goal;
  if (goal === undefined) return '';
  let path = `M${PAD.left},${y(goal)}`;
  slots.forEach((slot, i) => {
    if (slot.goal !== null && slot.goal !== goal) {
      goal = slot.goal;
      path += `V${y(goal)}`;
    }
    path += `H${PAD.left + slotWidth * (i + 1)}`;
  });
  return path;
}

// Touching, pointing at or arrowing through a chart picks the nearest point.
function makeReadable(root, points, onPick) {
  const guide = svg('line', { class: 'guide', y1: PAD.top, y2: HEIGHT - PAD.bottom, visibility: 'hidden' });
  root.append(guide);
  let picked = null;
  const pick = (index) => {
    points[picked]?.mark?.classList.remove('picked');
    picked = index;
    const point = points[index];
    guide.setAttribute('visibility', point && !point.mark ? 'visible' : 'hidden');
    if (point) {
      guide.setAttribute('x1', point.x);
      guide.setAttribute('x2', point.x);
      point.mark?.classList.add('picked');
    }
    onPick(point);
  };
  const pickNearest = (event) => {
    const box = root.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * root.viewBox.baseVal.width;
    pick(points.reduce((best, p, i) => (Math.abs(p.x - x) < Math.abs(points[best].x - x) ? i : best), 0));
  };
  root.addEventListener('pointerdown', pickNearest);
  root.addEventListener('pointermove', pickNearest);
  // After a touch the reading stays until something else is tapped.
  root.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') pick(null); });
  root.addEventListener('blur', () => pick(null));
  root.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === 'Escape') pick(null);
    if (!step) return;
    event.preventDefault();
    pick(picked === null ? points.length - 1 : Math.max(0, Math.min(points.length - 1, picked + step)));
  });
}
