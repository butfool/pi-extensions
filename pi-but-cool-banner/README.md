# But.Cool Banner for Pi

A five-line pixel **But.Cool** wordmark centered above the editor. The letters blend the active Pi theme’s accent, warning, success, and syntax colors into a diagonal gradient. In a single 350 ms intro, the dot lights first, the letters appear, and a streak crosses the recent sessions divider when that list is visible. The session list and confirmation popup also follow the active theme.

## Preview from this repository

Requires Pi 1.11 or later. Narrow or short terminals show a centered, one-line wordmark without the startup reveal. From the repository root:

```bash
pi -e ./pi-but-cool-banner
```

For persistent use, add this package directory to the `packages` list in your Pi settings. The banner animates when Pi starts. `/new` and `/reload` in an empty session show the static banner. `/reload` in a session with messages shows no header. Use only one header extension at a time.

## What the banner shows

- In Pi’s fullscreen mode, moving the pointer over the wordmark makes the dot hop once. The letters and their colors stay in place.
- The list shows up to ten recent **named** sessions from the current project’s default Pi session store, newest first. Named sessions appear as Pi finishes reading that store, so the newest names can show before every session file has been read. The table header shows the project name in bold on the left and a muted **Recent sessions** label on the right. When there are no rows to show, the table header is hidden.
- In Pi's fullscreen mode, hover over a session to highlight the row and see **Resume ›** in place of its timestamp. Click anywhere on the row to open the confirmation popup. Click **Cancel** or **Resume**; both buttons highlight on hover. Click the right-aligned **All sessions** link to open Pi’s native resume list, which uses its own keyboard controls. Hover requires a terminal that forwards pointer motion without a button pressed.
- In regular mode, use `/banner-resume 01` to open the confirmation popup for the numbered row, or `/resume` to open the full list. In the popup, use Left, Right, or Tab to select a button, Enter to activate it, and Esc to cancel. **Cancel** is selected by default. Keystrokes skip the animation without being consumed, and the banner disappears on the first agent turn.
- On supported Pi startup layouts, the banner hides the previous terminal-disconnect notice. Other Pi warnings keep their native appearance, and `/resume` remains available.
- The extension does not display prompt text, scan other projects, execute subprocesses, or make network requests. Ephemeral runs omit recent sessions.
