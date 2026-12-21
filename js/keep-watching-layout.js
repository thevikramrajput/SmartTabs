// Pure, unit-testable adaptive layout calculator for DevTab 2.0 Keep Watching.
// Zero DOM dependencies so every viewport width & item count can be verified in Node.

/**
 * Compute responsive Keep Watching card dimensions and alignment mode.
 *
 * Modes:
 * - 'empty':  count <= 0
 * - 'single': 1 item, horizontally centred, generous width capped safely to viewport
 * - 'fit':    2+ items fit comfortably inside containerWidth without overflow, centred
 * - 'scroll': items exceed comfortable min width; enables horizontal scroll & edge fades
 */
export function computeKeepWatchingLayout(containerWidth, itemCount) {
  const count = Math.max(0, Math.floor(Number(itemCount) || 0));
  const width = Math.max(0, Math.floor(Number(containerWidth) || 0));
  if (!count) {
    return { mode: 'empty', count: 0, cardWidth: 0, thumbWidth: 0, thumbHeight: 0, gap: 12, paddingX: 12, groupWidth: 0, overflows: false };
  }

  // Fallback before first measurement
  const w = width || 960;
  const compact = w < 520;
  const gap = compact ? 10 : count <= 2 && w >= 680 ? 14 : 12;
  const paddingX = compact ? 10 : 12;

  if (count === 1) {
    const maxSingle = Math.min(w, w >= 720 ? 400 : 340);
    const cardWidth = Math.max(Math.min(w, 260), Math.round(maxSingle));
    const thumbWidth = Math.round(Math.max(76, Math.min(138, cardWidth * 0.34)));
    const thumbHeight = Math.round(thumbWidth / 1.6);
    return {
      mode: 'single',
      count,
      cardWidth,
      thumbWidth,
      thumbHeight,
      gap,
      paddingX,
      groupWidth: Math.min(w, cardWidth),
      overflows: false,
    };
  }

  // Multiple cards: try fitting all items comfortably between minFit and maxCard
  const minFit = compact ? 200 : 232;
  const maxCard = count === 2 ? 370 : count === 3 ? 340 : 320;
  const availPerCard = (w - gap * (count - 1)) / count;

  if (availPerCard >= minFit) {
    const cardWidth = Math.round(Math.min(maxCard, availPerCard));
    const thumbWidth = Math.round(Math.max(74, Math.min(126, cardWidth * 0.35)));
    const thumbHeight = Math.round(thumbWidth / 1.6);
    const groupWidth = cardWidth * count + gap * (count - 1);
    return {
      mode: 'fit',
      count,
      cardWidth,
      thumbWidth,
      thumbHeight,
      gap,
      paddingX,
      groupWidth: Math.min(w, groupWidth),
      overflows: false,
    };
  }

  // Overflow: switch to horizontal scroll mode so cards stay readable & never clip on the left
  const scrollMin = Math.min(w, compact ? Math.max(200, w - 28) : 256);
  const cardWidth = Math.round(Math.min(300, scrollMin));
  const thumbWidth = Math.round(Math.max(72, Math.min(112, cardWidth * 0.34)));
  const thumbHeight = Math.round(thumbWidth / 1.6);
  const totalWidth = cardWidth * count + gap * (count - 1);

  return {
    mode: 'scroll',
    count,
    cardWidth,
    thumbWidth,
    thumbHeight,
    gap,
    paddingX,
    groupWidth: w,
    overflows: totalWidth > w + 1,
  };
}
