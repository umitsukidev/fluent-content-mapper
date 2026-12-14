import { mkdtempDisposableSync } from "node:fs";
import path from "node:path";

import type { TestProject } from "vitest/node";

import { prepareConsumer } from "../scripts/pack.ts";
import { mountRamDisk } from "./ramdisk.ts";

declare module "vitest" {
	interface ProvidedContext {
		consumerRoot: string;
	}
}

export default async function setup(project: Pick<TestProject, "provide">) {
	using preparation = new DisposableStack();
	const directory = preparation.use(
		mkdtempDisposableSync(path.resolve(import.meta.dirname, ".e2e-")),
	);
	preparation.use(mountRamDisk(directory.path));
	// Vitest may exit without awaiting teardown. Both paths must dispose the live stack.
	let resources = preparation;
	function dispose() {
		resources.dispose();
	}
	process.once("exit", dispose);
	preparation.defer(() => process.off("exit", dispose));

	await prepareConsumer(directory.path);
	project.provide("consumerRoot", directory.path);
	resources = preparation.move();
	return dispose;
}
