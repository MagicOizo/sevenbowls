import axe from 'axe-core';

/**
 * Runs axe on a mounted element. Contrast is left out: jsdom has no layout or
 * paint, so axe cannot read rendered colours. contrast.test.ts computes every
 * token pair, and the Playwright check runs axe with the rule on.
 */
export async function axeViolations(element: Element): Promise<axe.Result[]> {
  const results = await axe.run(element, { rules: { 'color-contrast': { enabled: false } } });
  return results.violations;
}
