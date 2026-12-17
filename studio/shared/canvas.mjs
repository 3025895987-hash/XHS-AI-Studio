export const ratios = ['3:4', '2:3', '9:16', '1:1', '4:3'];
export const minEdge = 64;
export const maxEdge = 4096;
export const validEdge = n => Number.isInteger(n) && n >= minEdge && n <= maxEdge;

export function aspectRatio(width, height) {
  let a = width, b = height;
  while (b) [a, b] = [b, a % b];
  return (width / a) + ':' + (height / a);
}

// Older pages only store the preset. Keep their original resolution.
export function presetSize(ratio) {
  const [w, h] = ratio.split(':').map(Number);
  return { width: 1080, height: Math.round(1080 * h / w) };
}

// Preserve type and logo proportions when resolution changes. On wide
// canvases expand the working width instead of squeezing the height.
export function layoutSize(ratio) {
  const [w, h] = ratio.split(':').map(Number);
  return { width: Math.max(1080, 810 * w / h), height: Math.max(810, 1080 * h / w) };
}
