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

const DELETE_WIDTH = 96;
let closeOpenRow = null; // Only one row shows its Delete button at a time.

document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest?.('.swiped')) closeOpenRow?.();
}, true);

// Lets a list row be swiped left or right to show a Delete button, which runs `action` when tapped.
// Swiping back, or tapping anywhere else, hides it again.
export function swipeToDelete(row, action) {
  const content = row.firstElementChild;
  let start = null;
  let swiping = false;
  let from = 0; // Where the row was when the swipe began.
  let position = 0; // Negative to the left.

  const moveTo = (x) => {
    position = Math.max(-DELETE_WIDTH, Math.min(DELETE_WIDTH, x));
    // Swiped left, the button comes in over the calories, so the food's name never slides out of sight.
    content.style.transform = position > 0 ? `translateX(${position}px)` : '';
    row.classList.toggle('leftward', position < 0);
    const button = $('.delete', row);
    if (button) button.style.width = `${Math.abs(position)}px`;
  };
  const close = () => {
    start = null;
    moveTo(0);
    row.classList.remove('swiping', 'swiped');
    $('.delete', row)?.remove();
    if (closeOpenRow === close) closeOpenRow = null;
  };
  const showDelete = () => {
    if (closeOpenRow !== close) closeOpenRow?.();
    closeOpenRow = close;
    row.classList.add('swiping', 'swiped');
    if (!$('.delete', row)) row.append(el('button', { className: 'delete', onclick: action }, 'Delete'));
  };

  row.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button) return;
    start = event;
    from = position;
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
      showDelete();
    }
    moveTo(from + x);
  });
  row.addEventListener('pointerup', (event) => {
    if (!start || !event.isPrimary) return;
    start = null;
    if (!swiping) return;
    row.classList.remove('swiping');
    if (Math.abs(position) < DELETE_WIDTH / 2) close();
    else moveTo(Math.sign(position) * DELETE_WIDTH);
  });
  row.addEventListener('pointercancel', close);
  // Letting go of a swipe also counts as a click, which would open the food. A tap on a food that
  // has been swiped just closes it.
  row.addEventListener('click', (event) => {
    const onDelete = event.target.closest('.delete');
    if (!swiping && (onDelete || !position)) return;
    if (!swiping) close();
    swiping = false;
    event.stopPropagation();
  }, true);
}
