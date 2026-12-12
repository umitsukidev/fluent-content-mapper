import { defineConfig } from "vitest/config";

import { targets } from "./targets.ts";
const requested = process.env.FCM_E2E_TARGETS?.split(",").filter(Boolean) ?? [];
for (const name of requested)
	if (!targets.some((target) => target === name)) throw new Error("Unknown target " + name);
export default defineConfig({
	test: {
		include: ["e2e/*.test.ts"],
		testTimeout: 30000,
		provide: {
			targets: targets.filter((target) => !requested.length || requested.includes(target)),
		},
	},
});
declare module "vitest" {
	interface ProvidedContext {
		targets: typeof targets;
	}
}
