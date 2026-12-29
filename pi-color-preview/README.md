# @butcool/pi-color-preview

Draw inline swatches for color literals in Pi's transcript, and inspect palettes or WCAG contrast on demand.

This is a fork of [`pi-color-preview`](https://github.com/PedroRojasF/pi-color-preview), maintained at [`butfool/pi-extensions/pi-color-preview`](https://github.com/butfool/pi-extensions/tree/main/pi-color-preview).

## How it works

- Wraps the inline text renderer of Pi's Markdown component, so `#123123`, `#abc`, `rgb(...)`, `rgba(...)`, `hsl(...)`, and `hsla(...)` in assistant and user messages are highlighted in place: the literal keeps its characters, the background is the color, and the text switches to black or white, whichever contrasts more. Only the outermost inline render result is decorated, so a literal inside a list item, bold text, or a link is highlighted once, not once per nesting level.
- Display only: the highlight never enters the session file or the model context, and costs no tokens. After a highlighted literal, the active SGR sequences of the surrounding text plus the Markdown line background (which Pi applies to the whole line after inline rendering, such as the user message bubble) are re-emitted, so the rest of the line keeps its style.
- The decoration works on rendered inline text, so a color literal inside an inline code span or a URL fragment is decorated as well.

## Install

```bash
pi install npm:@butcool/pi-color-preview
```

## Commands

- `/colors`: print the usage line and the list of preset palettes.
- `/colors #FF5733 #33B5E5 #00C851`: highlighted literal, RGB/HSL values, and WCAG rating for each color.
- `/colors nord` (also `dracula`, `catppuccin`, `tailwind`, `solarized`): print a preset palette.

Palette rows and both lines of `check_contrast` highlight the literal the same way.

## Tools

- `preview_colors`: renders swatches, RGB/HSL values, and WCAG ratings for a list of colors or a preset palette.
- `check_contrast`: computes the WCAG 2.1 contrast ratio between a foreground and a background color and reports AA/AAA compliance.

## Differences from upstream

- `renderInlineTokens` is wrapped around the original method it saved under a `Symbol.for` key, so `/reload` replaces the wrapper instead of stacking a second one that would draw two swatches.
- Labels and titles from tool arguments and `/colors` input have control characters stripped before they reach the terminal, so a crafted label cannot emit escape sequences.
- Luminance keeps full precision, so `check_contrast` ratios are not skewed by rounding to three decimals.
- Command messages and usage text are in English instead of Spanish.
- Unused `extractColors` helper removed; strict TypeScript with tests for parsing, formatting, and the Markdown hook.

## Development

```bash
npm run typecheck --workspace pi-color-preview
npm run test --workspace pi-color-preview
```
