// Which theme is on, for what is drawn by script (the plan, the 3D view, the small map). theme.js sends "themechange".
export const dark = () => globalThis.document?.documentElement?.dataset?.theme === 'dark';
export const onTheme = (redraw) => globalThis.document?.addEventListener?.('themechange', redraw);
const cache = new WeakMap();
// A plan with dark lines on white becomes light lines on dark; colours keep their hue where the browser can do that.
export function inverted(picture) {
  let c = cache.get(picture); if (c) return c;
  c = document.createElement('canvas'); c.width = picture.width; c.height = picture.height; const x = c.getContext('2d');
  if ('filter' in x) { x.filter = 'invert(1) hue-rotate(180deg)'; x.drawImage(picture, 0, 0); }
  else { x.drawImage(picture, 0, 0); x.globalCompositeOperation = 'difference'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
  cache.set(picture, c); return c;
}
