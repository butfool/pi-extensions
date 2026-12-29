# Changelog

## [0.1.0] - 2026-12-29

First release of this fork as `@butcool/pi-color-preview`, imported from [`PedroRojasF/pi-color-preview`](https://github.com/PedroRojasF/pi-color-preview) 1.0.1.

- Keeps inline TrueColor swatches for hex, rgb, and hsl literals in the transcript, the `/colors` command, the `preview_colors` and `check_contrast` tools, and the preset palettes.
- Rewraps the saved original `renderInlineTokens` on each load, so `/reload` replaces the wrapper instead of stacking a second one.
- Colorizes only the outermost inline render result, so color literals inside list items, bold text, or links get one swatch instead of one per nesting level.
- Highlights color literals in place instead of drawing a swatch: the literal keeps its characters, the background is the color, and the text turns black or white by contrast. After the chip, the enclosing SGR sequences and the Markdown line background (such as the user message bubble) are re-emitted, so the rest of the line keeps its style instead of falling back to the terminal default. The swatch glyph and background cell approaches were dropped because a terminal cell is twice as tall as it is wide and glyph sizes depend on the terminal font.
- Strips control characters from palette titles and labels taken from tool arguments or `/colors` input.
- Keeps full luminance precision so contrast ratios are not skewed by rounding.
- Translates command messages and usage text to English and removes the unused `extractColors` helper.
- Adds tests for color parsing, WCAG math, formatting, and the installed `pi-tui` Markdown hook.
