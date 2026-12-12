import { unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type { Edit } from "./changes.ts";
import { configure } from "./consumer.ts";
export async function applyEdit(root: string, edit: Edit) {
	if ("options" in edit) return configure(root, edit.options);
	const file = path.join(root, edit.file);
	if (edit.recreate) {
		await unlink(file);
		// Avoid the watcher coalescing deletion and creation into an atomic write.
		await delay(450);
	}
	await writeFile(file, edit.source + "\n");
}
