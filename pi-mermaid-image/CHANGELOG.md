# Changelog

## [0.2.0] - 2026-12-31

- Render diagrams at their natural size instead of fitting them into `mmdc`'s 800 px viewport, which used to shrink wide diagrams and their labels.
- Also export an SVG per diagram and point the `Open in image viewer` link at it: vector graphics stay sharp at any zoom and weigh about 40 kB. The inline terminal image remains a PNG, the only form the terminal image protocols carry. The cache holds one PNG and one SVG per diagram and evicts both together, along with temp files a killed render left behind. The render options are part of the cache key, so existing diagrams are rendered again once.

## [0.1.1] - 2026-12-31

- Launch the npm-installed Mermaid CLI on Windows and avoid regenerating evicted diagrams during redraw.

- Stop blocking the transcript on `mmdc`. A missing diagram renders in the background, the same source is rendered once, and the finished message is redrawn when the PNG is ready.
- Find mermaid fences with Marked, matching Pi's own Mermaid transformer: info strings, longer closing fences, and fences nested in other blocks.
- Bound the PNG cache to 64 files and 64 MiB, and keep at most 16 decoded images in memory.

## [0.1.0] - 2026-12-30

- Replace closed ```` ```mermaid ```` fences in assistant replies with inline terminal images rendered by the local mermaid-cli (`mmdc`), cached by source hash. Diagrams stream as source while the reply grows and become images once rendered. An image is fitted to the available width and to most of the screen's height; every drawn image carries an `Open in image viewer` link to the cached PNG.
