export function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): number {
  if (maxWidth <= 8) return 0;
  const textWidth = ctx.measureText(text).width;
  if (textWidth <= maxWidth) {
    ctx.fillText(text, x, y);
    return textWidth;
  }
  if (ctx.measureText('…').width > maxWidth) return 0;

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
  const truncated = characters.slice(0, left).join('') + '…';
  ctx.fillText(truncated, x, y);
  return ctx.measureText(truncated).width;
}

export function drawModelId(
  ctx: CanvasRenderingContext2D,
  model: string,
  x: number,
  y: number,
  maxWidth: number,
  fontSize: number,
  minFontSize: number,
): number {
  const fontFace = '"JetBrains Mono", ui-monospace, Consolas, monospace';
  ctx.save();
  ctx.font = `700 ${fontSize}px ${fontFace}`;
  const modelWidth = ctx.measureText(model).width;
  if (modelWidth > maxWidth) {
    const fittedSize = Math.floor((fontSize * maxWidth / modelWidth) * 10) / 10;
    ctx.font = `700 ${Math.max(minFontSize, fittedSize)}px ${fontFace}`;
  }
  const renderedWidth = drawTruncatedText(ctx, model, x, y, maxWidth);
  ctx.restore();
  return renderedWidth;
}
