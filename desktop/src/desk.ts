/** Horizontal desk position helpers. Tomo stays on the bottom edge; only X changes. */

export const DRAG_THRESHOLD = 8;

export function clampDeskX(x: number, width: number, cellW: number): number {
  const margin = cellW * 0.5 + 10;
  if (width <= margin * 2) return width / 2;
  return Math.max(margin, Math.min(width - margin, x));
}

export function xToRatio(x: number, width: number): number {
  if (!(width > 0) || !Number.isFinite(x)) return 0.5;
  return Math.min(1, Math.max(0, x / width));
}

export function ratioToX(ratio: number, width: number, cellW: number): number {
  const r = Number.isFinite(ratio) ? ratio : 0.78;
  return clampDeskX(r * width, width, cellW);
}

/** Any movement past the threshold counts as a drag, even if it is a little diagonal. */
export function isDrag(dx: number, dy: number, threshold = DRAG_THRESHOLD): boolean {
  return Math.hypot(dx, dy) >= threshold;
}
