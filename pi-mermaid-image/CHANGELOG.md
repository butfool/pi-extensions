# Changelog

## [0.1.0] - 2026-12-30

- Replace closed ```` ```mermaid ```` fences in assistant replies with inline terminal images rendered by the local mermaid-cli (`mmdc`), cached by source hash. Diagrams stream as source while the reply grows and become images once rendered. An image is fitted to the available width and to most of the screen's height; every drawn image carries an `Open in image viewer` link to the cached PNG.
