import { Container, Spacer, Text, type Component, type TUI } from "@earendil-works/pi-tui";
import { displayText } from "./text.ts";

const TERMINAL_DISCONNECT = /^Warning: pi exited on .+? because its terminal went away \(.*\)\. Use \/resume to continue that session\.$/u;

export function hideDisconnectNotice(tui: TUI, header: Component): boolean {
  // Pi mounts the document in both TUI modes. Only inspect the transcript sibling of our header.
  const [document] = tui.children;
  if (!(document instanceof Container) || document.children.length !== 3) return false;
  const [headerContainer, resources, transcript] = document.children;
  if (!(headerContainer instanceof Container) || !headerContainer.children.includes(header) ||
      !(resources instanceof Container) || !(transcript instanceof Container)) return false;

  // Read only recent native text components. Leave unmatched or wrapped probe output untouched.
  const children = transcript.children;
  for (let index = children.length - 1; index >= Math.max(0, children.length - 12); index--) {
    const child = children[index];
    if (!(child instanceof Text)) continue;
    const lines = child.render(512);
    const line = lines[0];
    if (lines.length !== 1 || line === undefined) continue;
    if (!TERMINAL_DISCONNECT.test(displayText(line))) continue;
    const spacer = children[index - 1];
    transcript.removeChild(child);
    if (spacer instanceof Spacer) transcript.removeChild(spacer);
    return true;
  }
  return false;
}
