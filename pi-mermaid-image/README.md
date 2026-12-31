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
- A terminal that draws inline images (Kitty graphics or iTerm2 protocol) and OSC 8 links for the viewer link. Where the terminal cannot draw images, the fence turns into a single-row note naming the cached SVG; the path is a clickable link on terminals that support OSC 8 hyperlinks and plain text otherwise. The inline image itself has to be a PNG, the only form those protocols carry; the SVG is what the viewer link opens.

## Install

```bash
pi install ./pi-mermaid-image
```

Or from npm:

```bash
pi install npm:@butcool/pi-mermaid-image
```

## How it works

- The extension registers a Markdown transformer for assistant text. Closed top-level ```` ```mermaid ```` / `~~~mermaid` fences are found with the same Marked lexer Pi uses, including an info string after `mermaid` and a closing fence longer than the opener. Each closed fence is replaced with the terminal's inline image sequence once its PNG exists in the cache. Fences inside lists, blockquotes, or other code blocks stay as written.
- Pi has no assistant-text renderer, so the image is injected as a Kitty or iTerm2 line built with pi-tui's own encoder; pi-tui's Markdown passes image lines through without wrapping. The transformer never waits on `mmdc`: a missing diagram stays as source while `mmdc` runs in the background (`-i -` on stdin, `-b white -q`, plus a temporary Mermaid config). The same diagram is rendered once even if several redraws ask for it. When the files land, the transcript is redrawn and the fence becomes the image.
- Each image is fitted like Pi's own `Image` component into a box bounded by the available width and by `floor((terminal rows − 3) × 0.8)` rows, the same share of the screen omp's figure box allows. A taller diagram is scaled down uniformly to that height. Its occupied rows are filled with zero-width reset lines because Markdown drops empty lines inside a paragraph.
- Every drawn image is followed by an `Open in image viewer` link to the diagram's SVG (`file://…`; on a terminal without OSC 8 links the path is printed instead). Clicking the link opens the vector file in whatever app the system uses for SVG — a browser on macOS — where it stays sharp at any zoom; where no SVG is cached the link falls back to the PNG.
- Each diagram is rendered twice, once per output: the PNG carries the terminal's inline image (`--scale 3`), the SVG is what the viewer link opens (`--no-font-embed`, about 40 kB instead of 200 kB, since the fonts are installed on the machine that opens it). The transformer wait condition is the PNG, so the terminal image appears as soon as the raster is written.
- The temporary Mermaid config turns off `useMaxWidth` for every diagram type, so wide diagrams keep their natural size instead of being shrunk — labels included — into `mmdc`'s 800 px viewport, where most of them used to lose a third of their size. The SVG therefore carries the diagram at its own scale, and the PNG keeps that size too.
- Diagrams are cached by the SHA-256 of the mermaid source in `$XDG_CACHE_HOME/pi-mermaid-image` (default `~/.cache/pi-mermaid-image`), one PNG and one SVG per diagram under the same name. The cache keeps at most 64 diagrams and 64 MiB; the oldest diagrams are removed — both files of one — after a new render. Temp files a render leaves behind when it is killed are removed one minute after they were written, once no render could still be using them. At most 16 decoded images stay in memory. Delete the cache directory to force a re-render.
- At most two `mmdc` processes run at once. A conversion that fails or takes over 20 seconds leaves that diagram as source, shows a warning once, and is not retried for the rest of the session.
- Renders need no network: when `PUPPETEER_EXECUTABLE_PATH` is unset, an installed Chrome, Chromium, Microsoft Edge, or Brave is used and Puppeteer's own browser download stays disabled.

## Limits

- Interactive mode only.
- Only closed mermaid fences in assistant text are converted; Mermaid in user messages, tool results, custom messages, or summaries is untouched.
- The first render of a diagram leaves the fence on screen until `mmdc` finishes (about one second per output format here, Chromium startup included, so two to four seconds for the PNG and the SVG). The reply itself is not blocked. Later renders, including restored sessions and resizes, come from the cache.
- Each new diagram spawns Chromium through `mmdc`, once per output format.
