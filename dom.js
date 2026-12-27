// Small helpers for finding and building things on the screen.
export const $ = (selector, root = document) => root.querySelector(selector);

// Builds an element. Text is always inserted as text, never as HTML.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

// The same for the parts of a drawing.
export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children.filter((c) => c != null));
  return node;
}

export const whole = (n) => Math.round(n).toLocaleString();
export const upTo = (n, digits) => n.toLocaleString(undefined, { maximumFractionDigits: digits });

// Lets a list row be swiped left or right. `action` runs when it's let go past a quarter of its width, or
// flicked quickly. Otherwise, or if the row is still there afterwards, it slides back. Scrolling and taps work as before.
export function onSwipe(row, action) {
  const content = row.firstElementChild;
  let start = null;
  let swiping = false;
  let distance = 0; // Negative to the left.
  const reset = () => {
    start = null;
    distance = 0;
    content.style.transform = '';
    row.classList.remove('swiping');
  };
  row.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button) return;
    start = event;
    swiping = false;
  });
  row.addEventListener('pointermove', (event) => {
    if (!start || !event.isPrimary) return;
    const x = event.clientX - start.clientX;
    const y = event.clientY - start.clientY;
    if (!swiping) {
      if (Math.abs(x) < 12 || Math.abs(x) < Math.abs(y) * 1.5) return;
      swiping = true;
      row.setPointerCapture(event.pointerId);
      row.classList.add('swiping');
    }
    distance = x;
    row.classList.toggle('leftward', x < 0);
    content.style.transform = `translateX(${distance}px)`;
  });
  row.addEventListener('pointerup', async (event) => {
    if (!start || !event.isPrimary) return;
    const length = Math.abs(distance);
    const speed = length / (event.timeStamp - start.timeStamp); // Pixels per millisecond.
    const meant = swiping && (length > row.offsetWidth / 4 || (length > 40 && speed > 0.4));
    start = null;
    if (meant) await action();
    reset();
  });
  row.addEventListener('pointercancel', reset);
  // Letting go of a swipe also counts as a click, which would open the food.
  row.addEventListener('click', (event) => {
    if (!swiping) return;
    swiping = false;
    event.stopPropagation();
  }, true);
}
