export function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): void {
  if (maxWidth <= 8) return;
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y);
    return;
  }
  if (ctx.measureText('…').width > maxWidth) return;

  const characters = Array.from(text);
  let left = 0;
  let right = characters.length;
  while (left + 1 < right) {
    const length = Math.floor((left + right) / 2);
    if (ctx.measureText(characters.slice(0, length).join('') + '…').width <= maxWidth) {
      left = length;
    } else {
      right = length;
    }
  }
  ctx.fillText(characters.slice(0, left).join('') + '…', x, y);
}
