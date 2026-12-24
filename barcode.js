// Barcode numbers, and looking them up in Open Food Facts (openfoodfacts.org), a free food database.
import { NUTRIENTS } from './nutrition.js';

const FIELDS = 'product_name,product_name_en,brands,serving_size,serving_quantity,serving_quantity_unit,nutrition_data_per,nutriments';
const THEIR_NAMES = { calories: 'energy-kcal', protein: 'proteins', carbs: 'carbohydrates', fat: 'fat' };

// The last digit of a barcode is worked out from the others, which catches misreads and typos.
function checkDigitIsRight(digits) {
  const sum = [...digits].reverse().reduce((total, d, i) => total + d * (i % 2 ? 3 : 1), 0);
  return sum % 10 === 0;
}

// The short 8-digit code on small US packages stands for a longer one with zeros squeezed out.
function expandShortCode(code) {
  const [system, a, b, c, d, e, last, check] = code;
  const middle = {
    0: `${a}${b}${last}0000${c}${d}${e}`,
    1: `${a}${b}${last}0000${c}${d}${e}`,
    2: `${a}${b}${last}0000${c}${d}${e}`,
    3: `${a}${b}${c}00000${d}${e}`,
    4: `${a}${b}${c}${d}00000${e}`,
  }[last] ?? `${a}${b}${c}${d}${e}0000${last}`;
  return system + middle + check;
}

// Turns a scanned or typed barcode into one standard form, so the same package always matches.
// Returns null if it isn't a real food barcode.
export function normaliseBarcode(text) {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^(\d{8}|\d{12,13})$/.test(digits) || /^0+$/.test(digits)) return null;
  if (digits.length === 8 && /^[01]/.test(digits)) {
    const long = expandShortCode(digits);
    if (checkDigitIsRight(long)) return long.padStart(13, '0');
  }
  if (!checkDigitIsRight(digits)) return null;
  return digits.length === 8 ? digits : digits.padStart(13, '0');
}

const amount = (value) => {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
};
const round = (n, digits) => Number(n.toFixed(digits));

// Turns their product into values for the food form. Anything they don't have is left out.
export function foodFromProduct(product) {
  const name = String(product.product_name || product.product_name_en || '').trim();
  const brand = String(product.brands || '').split(',')[0].trim();
  const theirs = product.nutriments ?? {};
  const food = { name: name.toLowerCase().includes(brand.toLowerCase()) ? name : `${brand} ${name}`.trim() };

  const serving = amount(product.serving_quantity);
  const servingUnit = String(product.serving_quantity_unit || 'g').toLowerCase();
  const perServing = serving > 0 && ['g', 'ml'].includes(servingUnit);
  food.servingSize = perServing ? round(serving, 2) : 100;
  food.servingUnit = perServing ? servingUnit : product.nutrition_data_per === '100ml' ? 'ml' : 'g';

  for (const nutrient of NUTRIENTS) {
    const per100 = amount(theirs[`${THEIR_NAMES[nutrient]}_100g`]);
    const value = perServing
      ? amount(theirs[`${THEIR_NAMES[nutrient]}_serving`]) ?? (per100 === null ? null : (per100 * serving) / 100)
      : per100;
    if (value !== null) food[nutrient] = round(value, nutrient === 'calories' ? 0 : 1);
  }
  return { food, servingText: perServing ? String(product.serving_size || '').trim() : '' };
}

// Returns null if they don't have the product. Fails if they can't be reached.
export async function lookUp(barcode) {
  const response = await fetch(`https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=${FIELDS}`,
    { signal: AbortSignal.timeout(12000), credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Food lookup failed: ${response.status}`);
  const { product } = await response.json();
  return product && Object.keys(product).length ? foodFromProduct(product) : null;
}
