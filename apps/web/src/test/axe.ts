import axe from 'axe-core';

/**
 * Runs axe on a mounted element. Contrast is left out: jsdom has no layout or
 * paint, so axe cannot read rendered colours. contrast.test.ts computes every
 * token pair, and the Playwright check runs axe with the rule on.
 *
 * `label-content-name-mismatch` (WCAG 2.5.3 Label in Name) is tagged
 * experimental in axe and off by default, so it is switched on here: a link
 * whose label left out its visible text once slipped through (the profile
 * link, Slice 8). The rule asks a canvas whether text is an icon ligature;
 * jsdom has none, so for the run it gets a stand-in that draws every
 * character as plain text.
 */
export async function axeViolations(element: Element): Promise<axe.Result[]> {
  const restore = standInCanvas();
  try {
    const results = await axe.run(element, {
      rules: {
        'color-contrast': { enabled: false },
        'label-content-name-mismatch': { enabled: true },
      },
    });
    return results.violations;
  } finally {
    restore();
  }
}

/** A 2D context just rich enough for axe's ligature check: no glyph is an icon. */
function standInCanvas(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const standIn = function (this: HTMLCanvasElement) {
    return {
      canvas: this,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      measureText: (text: string) => ({ width: 10 * text.length }),
      fillText: () => undefined,
      clearRect: () => undefined,
      getImageData: (_x: number, _y: number, width: number, height: number) => ({
        data: new Uint8ClampedArray(Math.ceil(width) * Math.ceil(height) * 4).fill(1),
      }),
    } as unknown as CanvasRenderingContext2D;
  };
  HTMLCanvasElement.prototype.getContext = standIn as unknown as typeof original;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}
