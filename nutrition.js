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
