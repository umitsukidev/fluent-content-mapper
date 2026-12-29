import { registerFluentHooks } from "fluent-content-mapper/node";

let first;
{
	using _hooks = registerFluentHooks({
		defaultLocale: "en",
		sharedTerms: ["./src/terms-a.ftl"],
	});
	const mod = await import("./src/first.ftl");
	first = mod.title();
}

let second;
let firstAgain;
{
	using _hooks = registerFluentHooks({
		defaultLocale: "en",
		sharedTerms: ["./src/terms-b.ftl"],
	});
	const mod = await import("./src/second.ftl");
	second = mod.title();
	const cachedFirst = await import("./src/first.ftl");
	firstAgain = cachedFirst.title();
}

console.log(JSON.stringify({ first, second, firstAgain }));
