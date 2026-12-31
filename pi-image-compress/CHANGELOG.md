# Changelog

## [1.0.3] - 2026-12-31

- Preserve animation frames and timing and reuse resized pixels for lower-quality encodes.

- Keep `structuredContent` when rewriting a tool result, and compress image blocks inside it, so codemode scripts still receive the image they asked for.
- Measure images after EXIF orientation, and caption scaled tool-result images with that displayed size and the matching coordinate multiplier.
- Rotate and resize each image once per target size, then try the quality ladder on clones of that pipeline.

## [1.0.2] - 2026-11-05

- Publish the rewritten English README, with a Chinese translation in `README.zh-CN.md`, to the npm registry and Pi package directory.

## [1.0.1] - 2026-11-03

- Publish automatically on every push to `main` when the version is new, using npm trusted publishing with provenance.
- Document the release flow.

## [1.0.0] - 2026-11-03

- First public release on npm.
- Compress tool-result and attached images to WebP at the entries where images enter the context.
- Scale images into 1536x2048, step quality down until the base64 payload fits 120 KiB, and pass small images through untouched.
- Annotate scaled images with the original dimensions and the coordinate multiplier.
- Rewrite the `read` tool's image format line to the actual encoding.
- Fail loudly when an image cannot be compressed under the size limit.
- Export `compressImage` and the size limits so the pipeline can be tested without a running Pi session.
