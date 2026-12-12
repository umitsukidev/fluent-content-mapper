import type { TestProject } from "vitest/node";

import { createConsumer } from "../scripts/pack.ts";

declare module "vitest" {
	interface ProvidedContext {
		consumerRoot: string;
	}
}
export default async function setup(project: TestProject) {
	const directory = await createConsumer();
	try {
		project.provide("consumerRoot", directory.path);
		return () => directory.remove();
	} catch (error) {
		await directory.remove();
		throw error;
	}
}
