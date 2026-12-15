import assert from "node:assert/strict";

import { registerFluentHooks } from "fluent-content-mapper/node";

let output;
{
	using _hooks = registerFluentHooks({ defaultLocale: "en", sharedTerms: ["./src/terms.ftl"] });
	assert.equal((await import("./__fluent_content_mapper_shared_terms__.mjs")).default, 42);
	const mod = await import("./src/messages.ftl");
	output = {
		appTitle: mod.appTitle(),
		welcome: mod.welcome({ name: "Alice" }),
		placeholder: mod.loginInput.placeholder(),
	};
}

let disposedRejected = false;
try {
	await import("./src/after-dispose.ftl");
} catch {
	disposedRejected = true;
}
assert.equal(disposedRejected, true);
console.log(JSON.stringify(output));
