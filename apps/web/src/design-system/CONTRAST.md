# Contrast audit

Every pair the design system relies on, in every theme and mode. Ratios use the WCAG 2.x
relative-luminance formula (sRGB → linear → luminance → `(L1 + 0.05) / (L2 + 0.05)`). Thresholds:
**4.5:1** for text (WCAG 1.4.3), **3:1** for non-text marks a user has to see: field outlines,
check boxes, the switched-on toggle, the focus ring (WCAG 1.4.11).

The pairs are listed once, in `contrast.ts` (`CONTRAST_PAIRS`), and `contrast.test.ts` recomputes
them from `tokens.css` on every test run — a token change that falls short fails the build. These
tables are that computation written out; regenerate them when a token changes.

Not measured on purpose:

- `--sb-color-border` draws decorative lines (card edges, dividers). Nothing depends on seeing it;
  fields and check boxes use `--sb-color-control-border`.
- `--sb-color-accent` (the filled rating stars) never carries text, and the rating is always
  written beside the stars.
- `--sb-logo-*`: the logo keeps its colours in every theme and stands beside the wordmark.
- A disabled control is dimmed to 60 % and exempt (WCAG 1.4.3); it says why in its tooltip.

In jsdom, axe cannot paint, so `StyleGuideView.a11y.test.ts` runs without its contrast rule. In a
real browser (Playwright against the dev server, all themes, both modes, 390 and 1280 px) axe ran
with the rule on and found nothing.

## Paprika & Salbei (default) — light

| Use                             | Pair                                                 | Ratio   | Minimum  |
| ------------------------------- | ---------------------------------------------------- | ------- | -------- |
| Text on the page                | `text` #2a1a15 on `bg` #f4e9da                       | 13.93:1 | 4.5:1 ✅ |
| Text on a card or field         | `text` #2a1a15 on `surface` #fffaf3                  | 16.09:1 | 4.5:1 ✅ |
| Muted text on the page          | `text-muted` #6c554c on `bg` #f4e9da                 | 5.76:1  | 4.5:1 ✅ |
| Muted text on a card            | `text-muted` #6c554c on `surface` #fffaf3            | 6.65:1  | 4.5:1 ✅ |
| Muted text on a highlighted row | `text-muted` #6c554c on `primary-soft` #f5d6cf       | 5.06:1  | 4.5:1 ✅ |
| Muted text on a secondary tint  | `text-muted` #6c554c on `secondary-soft` #d9e6dc     | 5.36:1  | 4.5:1 ✅ |
| Primary button label            | `on-primary` #ffffff on `primary` #9c2b1d            | 7.56:1  | 4.5:1 ✅ |
| Link / primary text on the page | `primary-text` #93281b on `bg` #f4e9da               | 6.84:1  | 4.5:1 ✅ |
| Primary text on a card          | `primary-text` #93281b on `surface` #fffaf3          | 7.90:1  | 4.5:1 ✅ |
| Secondary text on a card        | `secondary-text` #46634f on `surface` #fffaf3        | 6.40:1  | 4.5:1 ✅ |
| Primary badge                   | `primary-text` #93281b on `primary-soft` #f5d6cf     | 6.02:1  | 4.5:1 ✅ |
| Secondary badge                 | `secondary-text` #46634f on `secondary-soft` #d9e6dc | 5.16:1  | 4.5:1 ✅ |
| Error text on a card            | `error-fg` #a1261b on `surface` #fffaf3              | 7.20:1  | 4.5:1 ✅ |
| Error text on its tint          | `error-fg` #a1261b on `error-bg` #fbe0dc             | 5.98:1  | 4.5:1 ✅ |
| Check mark on a ticked box      | `on-secondary` #ffffff on `secondary` #4f6e58        | 5.67:1  | 3:1 ✅   |
| Ticked box on a card            | `secondary` #4f6e58 on `surface` #fffaf3             | 5.46:1  | 3:1 ✅   |
| Field / check box outline       | `control-border` #6c554c on `surface` #fffaf3        | 6.65:1  | 3:1 ✅   |
| Switched-on toggle on a card    | `primary` #9c2b1d on `surface` #fffaf3               | 7.28:1  | 3:1 ✅   |
| Focus ring on the page          | `focus-ring` #9c2b1d on `bg` #f4e9da                 | 6.31:1  | 3:1 ✅   |
| Focus ring on a card            | `focus-ring` #9c2b1d on `surface` #fffaf3            | 7.28:1  | 3:1 ✅   |

## Paprika & Salbei (default) — dark

| Use                             | Pair                                                 | Ratio   | Minimum  |
| ------------------------------- | ---------------------------------------------------- | ------- | -------- |
| Text on the page                | `text` #f5e6de on `bg` #1b1312                       | 15.03:1 | 4.5:1 ✅ |
| Text on a card or field         | `text` #f5e6de on `surface` #291d1b                  | 13.42:1 | 4.5:1 ✅ |
| Muted text on the page          | `text-muted` #c9b0a6 on `bg` #1b1312                 | 8.92:1  | 4.5:1 ✅ |
| Muted text on a card            | `text-muted` #c9b0a6 on `surface` #291d1b            | 7.97:1  | 4.5:1 ✅ |
| Muted text on a highlighted row | `text-muted` #c9b0a6 on `primary-soft` #4d231d       | 6.51:1  | 4.5:1 ✅ |
| Muted text on a secondary tint  | `text-muted` #c9b0a6 on `secondary-soft` #26382c     | 6.08:1  | 4.5:1 ✅ |
| Primary button label            | `on-primary` #1b1312 on `primary` #ef8a73            | 7.45:1  | 4.5:1 ✅ |
| Link / primary text on the page | `primary-text` #f4a491 on `bg` #1b1312               | 9.20:1  | 4.5:1 ✅ |
| Primary text on a card          | `primary-text` #f4a491 on `surface` #291d1b          | 8.22:1  | 4.5:1 ✅ |
| Secondary text on a card        | `secondary-text` #b2d1ba on `surface` #291d1b        | 9.89:1  | 4.5:1 ✅ |
| Primary badge                   | `primary-text` #f4a491 on `primary-soft` #4d231d     | 6.71:1  | 4.5:1 ✅ |
| Secondary badge                 | `secondary-text` #b2d1ba on `secondary-soft` #26382c | 7.55:1  | 4.5:1 ✅ |
| Error text on a card            | `error-fg` #ffb4a8 on `surface` #291d1b              | 9.60:1  | 4.5:1 ✅ |
| Error text on its tint          | `error-fg` #ffb4a8 on `error-bg` #4a1f1a             | 8.22:1  | 4.5:1 ✅ |
| Check mark on a ticked box      | `on-secondary` #1b1312 on `secondary` #9cc1a6        | 9.22:1  | 3:1 ✅   |
| Ticked box on a card            | `secondary` #9cc1a6 on `surface` #291d1b             | 8.24:1  | 3:1 ✅   |
| Field / check box outline       | `control-border` #c9b0a6 on `surface` #291d1b        | 7.97:1  | 3:1 ✅   |
| Switched-on toggle on a card    | `primary` #ef8a73 on `surface` #291d1b               | 6.65:1  | 3:1 ✅   |
| Focus ring on the page          | `focus-ring` #f4a491 on `bg` #1b1312                 | 9.20:1  | 3:1 ✅   |
| Focus ring on a card            | `focus-ring` #f4a491 on `surface` #291d1b            | 8.22:1  | 3:1 ✅   |

## Terrakotta & Creme — light

| Use                             | Pair                                                 | Ratio   | Minimum  |
| ------------------------------- | ---------------------------------------------------- | ------- | -------- |
| Text on the page                | `text` #2b1d14 on `bg` #f6efe3                       | 14.26:1 | 4.5:1 ✅ |
| Text on a card or field         | `text` #2b1d14 on `surface` #fffaf2                  | 15.68:1 | 4.5:1 ✅ |
| Muted text on the page          | `text-muted` #6b5646 on `bg` #f6efe3                 | 6.03:1  | 4.5:1 ✅ |
| Muted text on a card            | `text-muted` #6b5646 on `surface` #fffaf2            | 6.64:1  | 4.5:1 ✅ |
| Muted text on a highlighted row | `text-muted` #6b5646 on `primary-soft` #f6dccf       | 5.27:1  | 4.5:1 ✅ |
| Muted text on a secondary tint  | `text-muted` #6b5646 on `secondary-soft` #e4e9cc     | 5.53:1  | 4.5:1 ✅ |
| Primary button label            | `on-primary` #ffffff on `primary` #a3452a            | 6.10:1  | 4.5:1 ✅ |
| Link / primary text on the page | `primary-text` #9a3f25 on `bg` #f6efe3               | 5.90:1  | 4.5:1 ✅ |
| Primary text on a card          | `primary-text` #9a3f25 on `surface` #fffaf2          | 6.49:1  | 4.5:1 ✅ |
| Secondary text on a card        | `secondary-text` #4f5d24 on `surface` #fffaf2        | 6.91:1  | 4.5:1 ✅ |
| Primary badge                   | `primary-text` #9a3f25 on `primary-soft` #f6dccf     | 5.16:1  | 4.5:1 ✅ |
| Secondary badge                 | `secondary-text` #4f5d24 on `secondary-soft` #e4e9cc | 5.76:1  | 4.5:1 ✅ |
| Error text on a card            | `error-fg` #a1261b on `surface` #fffaf2              | 7.20:1  | 4.5:1 ✅ |
| Error text on its tint          | `error-fg` #a1261b on `error-bg` #fbe0dc             | 5.98:1  | 4.5:1 ✅ |
| Check mark on a ticked box      | `on-secondary` #ffffff on `secondary` #5a6a2c        | 5.94:1  | 3:1 ✅   |
| Ticked box on a card            | `secondary` #5a6a2c on `surface` #fffaf2             | 5.72:1  | 3:1 ✅   |
| Field / check box outline       | `control-border` #6b5646 on `surface` #fffaf2        | 6.64:1  | 3:1 ✅   |
| Switched-on toggle on a card    | `primary` #a3452a on `surface` #fffaf2               | 5.87:1  | 3:1 ✅   |
| Focus ring on the page          | `focus-ring` #a3452a on `bg` #f6efe3                 | 5.34:1  | 3:1 ✅   |
| Focus ring on a card            | `focus-ring` #a3452a on `surface` #fffaf2            | 5.87:1  | 3:1 ✅   |

## Terrakotta & Creme — dark

| Use                             | Pair                                                 | Ratio   | Minimum  |
| ------------------------------- | ---------------------------------------------------- | ------- | -------- |
| Text on the page                | `text` #f3e8da on `bg` #1c1511                       | 14.91:1 | 4.5:1 ✅ |
| Text on a card or field         | `text` #f3e8da on `surface` #2a1f19                  | 13.27:1 | 4.5:1 ✅ |
| Muted text on the page          | `text-muted` #c4af99 on `bg` #1c1511                 | 8.53:1  | 4.5:1 ✅ |
| Muted text on a card            | `text-muted` #c4af99 on `surface` #2a1f19            | 7.60:1  | 4.5:1 ✅ |
| Muted text on a highlighted row | `text-muted` #c4af99 on `primary-soft` #4a2a1e       | 6.06:1  | 4.5:1 ✅ |
| Muted text on a secondary tint  | `text-muted` #c4af99 on `secondary-soft` #353b1f     | 5.53:1  | 4.5:1 ✅ |
| Primary button label            | `on-primary` #1c1511 on `primary` #e2825f            | 6.52:1  | 4.5:1 ✅ |
| Link / primary text on the page | `primary-text` #f0a283 on `bg` #1c1511               | 8.76:1  | 4.5:1 ✅ |
| Primary text on a card          | `primary-text` #f0a283 on `surface` #2a1f19          | 7.80:1  | 4.5:1 ✅ |
| Secondary text on a card        | `secondary-text` #c0cd86 on `surface` #2a1f19        | 9.41:1  | 4.5:1 ✅ |
| Primary badge                   | `primary-text` #f0a283 on `primary-soft` #4a2a1e     | 6.22:1  | 4.5:1 ✅ |
| Secondary badge                 | `secondary-text` #c0cd86 on `secondary-soft` #353b1f | 6.86:1  | 4.5:1 ✅ |
| Error text on a card            | `error-fg` #ffb4a8 on `surface` #2a1f19              | 9.44:1  | 4.5:1 ✅ |
| Error text on its tint          | `error-fg` #ffb4a8 on `error-bg` #4a1f1a             | 8.22:1  | 4.5:1 ✅ |
| Check mark on a ticked box      | `on-secondary` #1c1511 on `secondary` #a9b86b        | 8.38:1  | 3:1 ✅   |
| Ticked box on a card            | `secondary` #a9b86b on `surface` #2a1f19             | 7.46:1  | 3:1 ✅   |
| Field / check box outline       | `control-border` #c4af99 on `surface` #2a1f19        | 7.60:1  | 3:1 ✅   |
| Switched-on toggle on a card    | `primary` #e2825f on `surface` #2a1f19               | 5.80:1  | 3:1 ✅   |
| Focus ring on the page          | `focus-ring` #f0a283 on `bg` #1c1511                 | 8.76:1  | 3:1 ✅   |
| Focus ring on a card            | `focus-ring` #f0a283 on `surface` #2a1f19            | 7.80:1  | 3:1 ✅   |

## Olivgarten — light

| Use                             | Pair                                                 | Ratio   | Minimum  |
| ------------------------------- | ---------------------------------------------------- | ------- | -------- |
| Text on the page                | `text` #22251a on `bg` #f2f0e6                       | 13.64:1 | 4.5:1 ✅ |
| Text on a card or field         | `text` #22251a on `surface` #fffdf6                  | 15.31:1 | 4.5:1 ✅ |
| Muted text on the page          | `text-muted` #5b604d on `bg` #f2f0e6                 | 5.70:1  | 4.5:1 ✅ |
| Muted text on a card            | `text-muted` #5b604d on `surface` #fffdf6            | 6.40:1  | 4.5:1 ✅ |
| Muted text on a highlighted row | `text-muted` #5b604d on `primary-soft` #e2e8cf       | 5.17:1  | 4.5:1 ✅ |
| Muted text on a secondary tint  | `text-muted` #5b604d on `secondary-soft` #f6dfd2     | 5.09:1  | 4.5:1 ✅ |
| Primary button label            | `on-primary` #ffffff on `primary` #53692c            | 6.13:1  | 4.5:1 ✅ |
| Link / primary text on the page | `primary-text` #4a5e26 on `bg` #f2f0e6               | 6.29:1  | 4.5:1 ✅ |
| Primary text on a card          | `primary-text` #4a5e26 on `surface` #fffdf6          | 7.07:1  | 4.5:1 ✅ |
| Secondary text on a card        | `secondary-text` #a14826 on `surface` #fffdf6        | 5.95:1  | 4.5:1 ✅ |
| Primary badge                   | `primary-text` #4a5e26 on `primary-soft` #e2e8cf     | 5.71:1  | 4.5:1 ✅ |
| Secondary badge                 | `secondary-text` #a14826 on `secondary-soft` #f6dfd2 | 4.73:1  | 4.5:1 ✅ |
| Error text on a card            | `error-fg` #a1261b on `surface` #fffdf6              | 7.35:1  | 4.5:1 ✅ |
| Error text on its tint          | `error-fg` #a1261b on `error-bg` #fbe0dc             | 5.98:1  | 4.5:1 ✅ |
| Check mark on a ticked box      | `on-secondary` #ffffff on `secondary` #b0502c        | 5.21:1  | 3:1 ✅   |
| Ticked box on a card            | `secondary` #b0502c on `surface` #fffdf6             | 5.12:1  | 3:1 ✅   |
| Field / check box outline       | `control-border` #5b604d on `surface` #fffdf6        | 6.40:1  | 3:1 ✅   |
| Switched-on toggle on a card    | `primary` #53692c on `surface` #fffdf6               | 6.02:1  | 3:1 ✅   |
| Focus ring on the page          | `focus-ring` #53692c on `bg` #f2f0e6                 | 5.37:1  | 3:1 ✅   |
| Focus ring on a card            | `focus-ring` #53692c on `surface` #fffdf6            | 6.02:1  | 3:1 ✅   |

## Olivgarten — dark

| Use                             | Pair                                                 | Ratio   | Minimum  |
| ------------------------------- | ---------------------------------------------------- | ------- | -------- |
| Text on the page                | `text` #ecedde on `bg` #151812                       | 15.14:1 | 4.5:1 ✅ |
| Text on a card or field         | `text` #ecedde on `surface` #21251b                  | 13.18:1 | 4.5:1 ✅ |
| Muted text on the page          | `text-muted` #b3b79f on `bg` #151812                 | 8.70:1  | 4.5:1 ✅ |
| Muted text on a card            | `text-muted` #b3b79f on `surface` #21251b            | 7.58:1  | 4.5:1 ✅ |
| Muted text on a highlighted row | `text-muted` #b3b79f on `primary-soft` #323b20       | 5.72:1  | 4.5:1 ✅ |
| Muted text on a secondary tint  | `text-muted` #b3b79f on `secondary-soft` #47291d     | 6.36:1  | 4.5:1 ✅ |
| Primary button label            | `on-primary` #151812 on `primary` #a8bf6c            | 8.82:1  | 4.5:1 ✅ |
| Link / primary text on the page | `primary-text` #bcd083 on `bg` #151812               | 10.66:1 | 4.5:1 ✅ |
| Primary text on a card          | `primary-text` #bcd083 on `surface` #21251b          | 9.28:1  | 4.5:1 ✅ |
| Secondary text on a card        | `secondary-text` #f0a88b on `surface` #21251b        | 7.94:1  | 4.5:1 ✅ |
| Primary badge                   | `primary-text` #bcd083 on `primary-soft` #323b20     | 7.01:1  | 4.5:1 ✅ |
| Secondary badge                 | `secondary-text` #f0a88b on `secondary-soft` #47291d | 6.66:1  | 4.5:1 ✅ |
| Error text on a card            | `error-fg` #ffb4a8 on `surface` #21251b              | 9.18:1  | 4.5:1 ✅ |
| Error text on its tint          | `error-fg` #ffb4a8 on `error-bg` #4a1f1a             | 8.22:1  | 4.5:1 ✅ |
| Check mark on a ticked box      | `on-secondary` #151812 on `secondary` #e89474        | 7.62:1  | 3:1 ✅   |
| Ticked box on a card            | `secondary` #e89474 on `surface` #21251b             | 6.63:1  | 3:1 ✅   |
| Field / check box outline       | `control-border` #b3b79f on `surface` #21251b        | 7.58:1  | 3:1 ✅   |
| Switched-on toggle on a card    | `primary` #a8bf6c on `surface` #21251b               | 7.68:1  | 3:1 ✅   |
| Focus ring on the page          | `focus-ring` #bcd083 on `bg` #151812                 | 10.66:1 | 3:1 ✅   |
| Focus ring on a card            | `focus-ring` #bcd083 on `surface` #21251b            | 9.28:1  | 3:1 ✅   |

## Category colours (Slice 11)

The same in every theme; light and dark differ. A category shows its icon in `fg` on a tile in
`bg`, its name beside the tile as ordinary text — so the colour is never the only sign. The icon is
held to the text level, 4.5:1.

| Colour | Light: `fg` on `bg` | Ratio  | Dark: `fg` on `bg` | Ratio  | Minimum  |
| ------ | ------------------- | ------ | ------------------ | ------ | -------- |
| green  | #276832 on #d4edd8  | 5.43:1 | #b0deb8 on #2b4530 | 7.01:1 | 4.5:1 ✅ |
| lime   | #536b24 on #e5eed3  | 5.01:1 | #cfe0ae on #3d462a | 7.08:1 | 4.5:1 ✅ |
| amber  | #7d5d12 on #f5e9cc  | 5.05:1 | #edd6a1 on #4d4123 | 7.03:1 | 4.5:1 ✅ |
| orange | #7d3e12 on #f5ddcc  | 6.26:1 | #edc1a1 on #4d3523 | 6.89:1 | 4.5:1 ✅ |
| red    | #72241d on #f1d3d0  | 7.54:1 | #e5aea9 on #492a27 | 6.67:1 | 4.5:1 ✅ |
| pink   | #6f2041 on #f0d1de  | 7.60:1 | #e3abc2 on #482936 | 6.60:1 | 4.5:1 ✅ |
| purple | #512b64 on #e4d5eb  | 7.99:1 | #ceb3db on #3c2d43 | 6.73:1 | 4.5:1 ✅ |
| indigo | #272d68 on #d4d6ed  | 8.81:1 | #b0b4de on #2b2e45 | 6.60:1 | 4.5:1 ✅ |
| blue   | #1d4f72 on #d0e3f1  | 6.60:1 | #a9cce5 on #273b49 | 6.89:1 | 4.5:1 ✅ |
| teal   | #246b65 on #d3eeec  | 5.11:1 | #aee0dc on #2a4644 | 7.04:1 | 4.5:1 ✅ |
| brown  | #60432e on #eadfd7  | 6.85:1 | #d9c4b5 on #42362e | 6.96:1 | 4.5:1 ✅ |
| gray   | #4d4742 on #e3e0de  | 6.96:1 | #cbc7c3 on #3a3836 | 6.95:1 | 4.5:1 ✅ |
