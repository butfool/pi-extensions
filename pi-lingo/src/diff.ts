import { diffWordsWithSpace } from "diff";

export interface DiffToken {
	text: string;
	changed: boolean;
}

export function wordDiff(original: string, corrected: string): { removed: DiffToken[]; added: DiffToken[] } {
	const changes = diffWordsWithSpace(original, corrected);
	const removed: DiffToken[] = [];
	const added: DiffToken[] = [];
	for (const change of changes) {
		if (change.removed) removed.push({ text: change.value, changed: true });
		else if (change.added) added.push({ text: change.value, changed: true });
		else {
			removed.push({ text: change.value, changed: false });
			added.push({ text: change.value, changed: false });
		}
	}
	return { removed, added };
}
