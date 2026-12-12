import type { TestProject } from "vitest/node";

import { createConsumer } from "../scripts/pack.ts";

declare module "vitest" {
	interface ProvidedContext {
		consumerRoot: string;
	}
}
export default async function setup(project: TestProject) {
	const shared = process.env.FLUENT_CONTENT_MAPPER_E2E_ROOT;
	if (shared) {
		project.provide("consumerRoot", shared);
		return;
	}
	const directory = await createConsumer();
	try {
		project.provide("consumerRoot", directory.path);
		return () => directory.remove();
	} catch (error) {
		await directory.remove();
		throw error;
	}
}
