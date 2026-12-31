# Changelog

## [0.3.5] - 2026-12-31

- Show newest named sessions on the banner as Pi finishes reading the project session store.

## [0.3.4] - 2026-12-29

- Replace the fullscreen wordmark’s hover highlight with a short hop of the dot.

## [0.3.3] - 2026-12-29

- Blend active theme colors into a diagonal gradient across the pixel wordmark and its one-line fallback.
- Sweep a highlight across the wordmark when the pointer moves over it in fullscreen mode.

## [0.3.2] - 2026-12-29

- Give the pixel wordmark and its compact fallback three colors from the active Pi theme.

## [0.3.1] - 2026-12-29

- Restore the five-line pixel wordmark and its spark reveal while keeping the active theme colors.
- Remove the image renderer and its optional dependency.

## [0.3.0] - 2026-12-29

- Replace the block-letter logo with a transparent, antialiased wordmark drawn in the active theme’s colors.
- Use Kitty graphics where available, with a centered text fallback. The recent sessions list and its mouse controls are unchanged.

## [0.2.6] - 2026-12-29

- Use the active Pi theme for the wordmark, spark, and divider animation instead of a fixed palette.
- Use the theme’s accent color for the Resume hover hint.

## [0.2.5] - 2026-12-29

- Show a Resume hint in place of the timestamp when hovering over a session row, without shifting the layout.

## [0.2.4] - 2026-12-29

- Make the project name the primary title of the recent sessions table.

## [0.2.3] - 2026-12-29

- Move the project name into the recent sessions table header.
- Replace the centered More button with a right-aligned All sessions link.

## [0.2.2] - 2026-12-29

- Show a centered confirmation popup with clickable Cancel and Resume buttons and a keyboard-safe default.
- Highlight recent session rows, More, and popup buttons on mouse hover in fullscreen mode.

## [0.2.1] - 2026-12-29

- Always confirm before resuming a numbered banner session.
- Show the static banner after `/new` and after `/reload` in empty sessions; leave active transcripts without a header after reload.

## [0.2.0] - 2026-12-29

- Show up to ten recent sessions as terminal space allows.
- Add clickable sessions and a More link to Pi’s native resume list in fullscreen mode, plus a numbered resume command for keyboard use.

## [0.1.3] - 2026-12-29

- Hide the previous terminal-disconnect notice without changing other Pi warnings.

## [0.1.2] - 2026-12-29

- Center the startup panel vertically above the editor.
- Show Pi’s terminal-disconnect warning as a compact But.Cool notice with a `/resume` hint.

## [0.1.1] - 2026-12-29

- Center the startup wordmark, project name, divider, session panel, and compact layout.

## [0.1.0] - 2026-12-29

- Add the But.Cool pixel wordmark, one-shot startup animation, and single-line fallback.
- Show up to three named sessions from the current project without displaying prompt text.
- Skip the intro on input and hide the banner on the first agent turn.
