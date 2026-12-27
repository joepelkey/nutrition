// Pure calculations: units, totals, goals and dates. Nothing here touches the screen or storage.

export const NUTRIENTS = ['calories', 'protein', 'carbs', 'fat'];

const GRAMS_PER = { g: 1, oz: 28.349523125 };
const UNIT_ALIASES = {
  g: 'g', gram: 'g', grams: 'g', gr: 'g',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
};

export function normaliseUnit(text) {
  const unit = text.trim().replace(/\s+/g, ' ');
  return UNIT_ALIASES[unit.toLowerCase().replace(/\.$/, '')] ?? unit;
}

export const isWeightUnit = (unit) => Object.hasOwn(GRAMS_PER, unit);

// Reads a typed number. Returns null for blank, NaN for anything that isn't a number of 0 or more.
export function parseNumber(text) {
  let t = text.trim();
  if (!t) return null;
  t = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t) ? t.replaceAll(',', '') : t.replace(',', '.');
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

// How many servings an entry is. Amounts in g or oz are converted using the serving size.
export function servingsOf({ amount, amountUnit, servingSize, servingUnit }) {
  if (amountUnit === 'serving') return amount;
  return (amount * GRAMS_PER[amountUnit]) / (servingSize * GRAMS_PER[servingUnit]);
}

export function entryTotals(entry) {
  const servings = servingsOf(entry);
  return Object.fromEntries(NUTRIENTS.map((n) => [n, entry[n] * servings]));
}

export function sumEntries(entries) {
  const total = Object.fromEntries(NUTRIENTS.map((n) => [n, 0]));
  for (const entry of entries) {
    const t = entryTotals(entry);
    for (const n of NUTRIENTS) total[n] += t[n];
  }
  return total;
}

// The goal in force on a date. Days before the first goal use the first goal.
export function goalFor(history, date) {
  if (!history.length) return null;
  const sorted = [...history].sort((a, b) => a.from.localeCompare(b.from));
  const { from, ...goal } = sorted.findLast((g) => g.from <= date) ?? sorted[0];
  return goal;
}

export function newDay(date) {
  return {
    date,
    goal: null,
    weight: null,
    finished: false,
    sections: ['breakfast', 'lunch', 'dinner'].map((type) => ({ id: type, type, entries: [] })),
  };
}

// Meals that can be copied into a section, given as { date, id, type }: the same kind of meal first,
// then the newest.
export function mealsToCopy(days, section) {
  return days
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .flatMap((d) => d.sections.toReversed().map(({ id, type, entries }) => ({ date: d.date, id, type, entries })))
    // Breakfast, lunch and dinner have the same id every day, so the date has to match too.
    .filter((m) => m.entries.length && !(m.date === section.date && m.id === section.id))
    .sort((a, b) => (b.type === section.type) - (a.type === section.type));
}

const MOST_SERVINGS = 3; // More of one food than this isn't a useful suggestion.

// The foods that fit in what's left of the day's goal, each with the most servings that do, in halves.
// Calories, carbs and fat are limits. Protein isn't: foods that supply the most of what's missing come first.
export function whatFits(foods, left) {
  const fits = (food, servings) => ['calories', 'carbs', 'fat']
    .every((n) => food[n] * servings <= Math.max(0, left[n]) + 0.5); // Half a unit, as the screen shows whole numbers.
  const useful = ({ food, servings }) => Math.min(food.protein * servings, Math.max(0, left.protein));
  const found = [];
  for (const food of foods) {
    let servings = MOST_SERVINGS;
    while (servings > 0 && !fits(food, servings)) servings -= 0.5;
    if (servings > 0) found.push({ food, servings });
  }
  return found.sort((a, b) => useful(b) - useful(a) || b.food.calories * b.servings - a.food.calories * a.servings);
}

// Dates are 'YYYY-MM-DD' in the phone's own time zone.
export function toDateKey(d) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, count) {
  const d = fromDateKey(key);
  d.setDate(d.getDate() + count);
  return toDateKey(d);
}

// Counts days, so two dates can be subtracted. Not affected by clock changes.
export function dayNumber(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}

const mean = (numbers) => numbers.reduce((a, b) => a + b, 0) / numbers.length;

// Every weigh-in from `from` on, each with the average of the 7 days ending on it.
// `days` should reach 6 days further back so the first averages are complete.
export function weightTrend(days, from) {
  const weighed = days.filter((d) => d.weight !== null);
  return weighed.filter((d) => d.date >= from).map(({ date, weight }) => {
    const week = weighed.filter((d) => d.date > addDays(date, -7) && d.date <= date);
    return { date, weight, average: mean(week.map((d) => d.weight)) };
  });
}

// Days that count towards food trends: something was logged, and today only once it's finished.
export function loggedDays(days, from, today) {
  return days
    .filter((d) => d.date >= from && d.date <= today && (d.date < today || d.finished))
    .filter((d) => d.sections.some((s) => s.entries.length))
    .map((d) => ({ date: d.date, goal: d.goal, totals: sumEntries(d.sections.flatMap((s) => s.entries)) }));
}

export function averageOf(logged, nutrient) {
  return logged.length ? mean(logged.map((d) => d.totals[nutrient])) : null;
}

// Splits the dates into equal slots of `length` days, the last one ending on `to`. Each slot has the
// average of its logged days, or null if there were none.
export function intakeSlots(logged, nutrient, from, to, length) {
  const slots = [];
  for (let end = to; end >= from; end = addDays(end, -length)) {
    const start = addDays(end, 1 - length);
    const inside = logged.filter((d) => d.date >= start && d.date <= end);
    const goals = inside.filter((d) => d.goal).map((d) => d.goal[nutrient]);
    slots.unshift({
      start, end, days: inside.length, value: averageOf(inside, nutrient), goal: goals.length ? mean(goals) : null,
    });
  }
  return slots;
}

// Round numbers for the side of a chart, covering low to high.
export function axisTicks(low, high, count = 4) {
  const rough = (high - low || 1) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough * 0.999);
  const ticks = [];
  for (let i = Math.floor(low / step); ; i++) {
    ticks.push(Number((i * step).toFixed(6)));
    if (i * step >= high) return ticks;
  }
}

// A saved food with only the fields it should have, which is also exactly what gets shared.
// Returns null for anything that isn't a usable food.
export function cleanFood(food) {
  const isNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const isText = (t) => typeof t === 'string' && t !== '';
  const { id, name, servingSize, servingUnit, barcode, updatedAt } = food;
  if (![id, name, servingUnit].every(isText) || !isNumber(updatedAt)) return null;
  if (!isNumber(servingSize) || servingSize === 0 || !NUTRIENTS.every((n) => isNumber(food[n]))) return null;
  const nutrients = Object.fromEntries(NUTRIENTS.map((n) => [n, food[n]]));
  return { id, name, servingSize, servingUnit, ...nutrients, barcode: isText(barcode) ? barcode : null, updatedAt };
}
