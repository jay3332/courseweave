// What the "Save as image" drawings share (a schedule's week in calendar-image.ts, a degree plan in
// features/plan/plan-image.ts): the light palette of routes/layout.css, the text font, cutting text to a width and
// turning a canvas into a PNG file. The images are always light, whatever the page's theme.

export const IMAGE_COLORS = {
  paper: "#f0f4f8",
  surface: "#ffffff",
  ink: "#4a5662",
  strong: "#1e1e1e",
  muted: "#7a8fa3",
  line: "#d9e1e7",
  pressed: "#c7d2dc",
  danger: "#c4314b",
} as const;

export const IMAGE_FONT =
  'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** `text` cut with an ellipsis to fit `width`, in the context's current font. */
export function fitText(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/**
 * Waits for the page's font in the weights a drawing uses, so the canvas doesn't fall back to a system font for a
 * weight the page hasn't shown yet. A font that can't load (offline, blocked) leaves the fallback.
 */
export async function imageFontsReady(weights: readonly number[]): Promise<void> {
  try {
    await Promise.all(weights.map((weight) => document.fonts.load(`${weight} 14px Inter`)));
  } catch {
    // The drawing falls back to the system font.
  }
}

/** The canvas as a PNG file. */
export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error("The browser couldn't make the image."));
      else resolve(blob);
    }, "image/png");
  });
}
