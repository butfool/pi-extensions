# pi-mermaid-image

Draws ```` ```mermaid ```` fences in Pi assistant replies as terminal images rendered by the local [mermaid-cli](https://github.com/mermaid-js/mermaid-cli) (`mmdc`) instead of Pi's own Unicode diagrams. The change is display only: the session, `/export` and the model context keep the mermaid source.

## Requirements

- `mmdc` on `PATH` (`npm install -g @mermaid-js/mermaid-cli`), or set `PI_MERMAID_IMAGE_MMDC` to the executable's path.
- Pi 1.7.0 or newer.
- `markdown.mermaid` set to `off` in `~/.pi/agent/settings.json`:

  ```json
  { "markdown": { "mermaid": "off" } }
  ```

  Pi's built-in Mermaid renderer runs before extension Markdown transformers, so under `final` or `streaming` it turns the fence into Unicode art first and this extension never sees the diagram. The extension warns once at session start while that setting is not `off`.
- A terminal that draws inline images (Kitty graphics or iTerm2 protocol) and OSC 8 links for the viewer link. Where the terminal cannot draw images, the fence turns into a single-row note naming the cached PNG; the path is a clickable link on terminals that support OSC 8 hyperlinks and plain text otherwise.

## Install

```bash
pi install ./pi-mermaid-image
```

Or from npm:

```bash
pi install npm:@butcool/pi-mermaid-image
```

## How it works

- The extension registers a Markdown transformer for assistant text, which replaces each closed ```` ```mermaid ```` / `~~~mermaid` fence with the terminal's inline image sequence once its PNG exists in the cache.
- Pi has no assistant-text renderer and no way to redraw a finished message, so the image is injected as a Kitty or iTerm2 line built with pi-tui's own encoder; pi-tui's Markdown passes image lines through without wrapping. While a reply streams the fence stays as written and `mmdc` runs in the background (`-i -` on stdin, `-b white -q --scale 3`); if the image is still missing when the stream ends, that final render waits for `mmdc` and then shows the image in place.
- Each image is fitted like Pi's own `Image` component into a box bounded by the available width and by `floor((terminal rows − 3) × 0.8)` rows, the same share of the screen omp's figure box allows. A taller diagram is scaled down uniformly to that height. Its occupied rows are filled with zero-width reset lines because Markdown drops empty lines inside a paragraph.
- Every drawn image is followed by an `Open in image viewer` link to the cached PNG (`file://…`; on a terminal without OSC 8 links the path is printed instead). Clicking the link opens the PNG in the system's default image viewer.
- PNGs are cached by the SHA-256 of the mermaid source in `$XDG_CACHE_HOME/pi-mermaid-image` (default `~/.cache/pi-mermaid-image`). Delete that directory to force a re-render.
- At most two `mmdc` processes run at once. A conversion that fails or takes over 20 seconds leaves that diagram as source, shows a warning once, and is not retried for the rest of the session.
- Renders need no network: when `PUPPETEER_EXECUTABLE_PATH` is unset, an installed Chrome, Chromium, Microsoft Edge, or Brave is used and Puppeteer's own browser download stays disabled.

## Limits

- Interactive mode only.
- Only closed mermaid fences in assistant text are converted; Mermaid in user messages, tool results, custom messages, or summaries is untouched.
- The first render of a diagram blocks the final render of its reply while `mmdc` draws it (about two to three seconds here, Chromium startup included). Later renders, including restored sessions and resizes, come from the cache.
- Each new diagram spawns Chromium through `mmdc`.
