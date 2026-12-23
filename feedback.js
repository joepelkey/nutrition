// What the app says when a day is finished. Add, change or delete lines freely: only the
// lists matter, and each needs at least one line. {cal} becomes how far off the goal the day was.
import { sumEntries } from './nutrition.js';

const CALORIE_LINES = {
  // Nothing was logged.
  empty: [
    'Nothing logged. Either you forgot, or you’re photosynthesizing.',
    'A blank page. Bold fucking strategy.',
    'Zero calories, allegedly.',
    'The log is empty. The fridge may tell a different story.',
  ],
  // Under half the goal.
  low: [
    '{cal} cal under. Did you forget to log something, or forget to eat? Fix whichever it is.',
    'That’s a snack, not a day. Go eat some damn food.',
    '{cal} cal still on the table. Food is allowed, you know.',
    'Either half of today is missing from this log or you need a sandwich.',
  ],
  // Under the goal by more than the wiggle room.
  under: [
    '{cal} cal under. There was room for a snack and you blew it.',
    'You left {cal} cal on the table. Who raised you?',
    '{cal} cal short. Your goal was a goal, not a dare.',
    'Under by {cal} cal. The leftovers feel rejected.',
    '{cal} cal to spare. They don’t roll over, this isn’t a phone plan.',
  ],
  // Within the wiggle room.
  hit: [
    'Nailed it. Absolutely disgusting levels of competence.',
    'Right on target. Who the hell are you?',
    'Goal hit. Somebody frame this shit.',
    'Bullseye. Act like you’ve been here before.',
    'Dead on. Your calculator is proud of you.',
    'On goal. Suspiciously good. We’re watching you.',
  ],
  // Over the goal by more than the wiggle room.
  over: [
    '{cal} cal over. Worth it? Be honest.',
    'Over by {cal} cal. The goal was right fucking there.',
    '{cal} cal over. We’ll call it a rounding error.',
    'You went {cal} cal past the goal and didn’t even wave.',
    '{cal} cal over. Tomorrow doesn’t know about this. Keep it that way.',
  ],
  // Over the goal by more than a quarter of it.
  wayOver: [
    '{cal} cal over. Holy shit. Hope it was delicious.',
    'You didn’t miss the goal, you ate it. {cal} cal over.',
    '{cal} cal over. Not a mistake, an event.',
    'Over by {cal} cal. Legendary. New day tomorrow.',
    '{cal} cal over. At least you logged it, you honest bastard.',
  ],
};

const PROTEIN_LINES = {
  hit: [
    'Protein: handled.',
    'Protein goal hit. The chickens did not die in vain.',
    'Protein goal smashed. Hell yes.',
  ],
  missed: [
    'Protein came up {protein} g short. Eat a damn egg.',
    '{protein} g short on protein. The gym noticed.',
    'Protein: {protein} g short. Greek yogurt exists, just saying.',
  ],
};

// Steps through a list by date, so a day always says the same thing and neighbouring days differ.
function pick(lines, date) {
  const [year, month, dayOfMonth] = date.split('-').map(Number);
  const dayNumber = Date.UTC(year, month - 1, dayOfMonth) / 86400000;
  return lines[dayNumber % lines.length];
}

export function calorieResult(calories, { calories: goal, wiggle }) {
  const off = calories - goal;
  if (Math.abs(off) <= wiggle) return 'hit';
  if (off > 0) return off > goal / 4 ? 'wayOver' : 'over';
  return calories < goal / 2 ? 'low' : 'under';
}

// The lines to show for a finished day, or none if no goal has been set.
export function feedbackFor(day) {
  const { date, goal } = day;
  if (!goal) return [];
  const entries = day.sections.flatMap((s) => s.entries);
  if (!entries.length) return [pick(CALORIE_LINES.empty, date)];

  // Judged on the same rounded numbers the screen shows.
  const totals = sumEntries(entries);
  const calories = Math.round(totals.calories);
  const result = calorieResult(calories, goal);
  const off = Math.round(Math.abs(calories - goal.calories)).toLocaleString();
  const lines = [pick(CALORIE_LINES[result], date).replace('{cal}', off)];

  // On a very low day the food is the point, so protein isn't mentioned.
  if (goal.protein > 0 && result !== 'low') {
    const short = Math.round(goal.protein) - Math.round(totals.protein);
    lines.push(pick(PROTEIN_LINES[short > 0 ? 'missed' : 'hit'], date).replace('{protein}', short));
  }
  return lines;
}
