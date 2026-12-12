import type { Bundler } from "./targets.ts";

export async function suite(target: Bundler) {
	if (typeof window === "undefined") {
		const { buildSuite } = await import("./build.ts");
		const { watchSuite } = await import("./watch.ts");
		buildSuite(target);
		watchSuite(target);
	} else {
		const { devSuite } = await import("./dev.browser.ts");
		devSuite(target);
	}
}
