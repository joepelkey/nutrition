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
