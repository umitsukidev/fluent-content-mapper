import { access, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { defineBrowserCommand } from "@vitest/browser-playwright";
import { createServer } from "vite";

import { scenarios } from "./changes.ts";
import { fixture, watch } from "./consumer.ts";
import type { Bundler } from "./targets.ts";
import { applyEdit } from "./updates.ts";

async function serve(root: string, target: Bundler, watcher: ReturnType<typeof watch>) {
	const native = target === "vite";
	const dir = native ? root : path.join(root, "out");
	const deadline = Date.now() + 8000;
	while (true) {
		watcher.check();
		if (Date.now() > deadline) throw new Error("Server startup timed out: " + watcher.log);
		if (native) {
			const url = watcher.log.match(/URL=(http:\/\/\S+)/)?.[1];
			if (url) return { url, async [Symbol.asyncDispose]() {} };
		} else {
			try {
				await access(path.join(dir, "entry.js"));
				break;
			} catch {}
		}
		await delay(100);
	}
	// Serve only emitted JavaScript. The dev server cannot see fixture sources,
	// so only the bundler's own watcher can cause the browser to receive changes.
	await writePage(dir, "entry.js");
	const server = await createServer({
		root: dir,
		configFile: false,
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
		optimizeDeps: { noDiscovery: true },
	});
	try {
		await server.listen();
		const url = server.resolvedUrls?.local[0];
		if (!url) throw new Error("Missing dev server URL");
		return {
			url,
			[Symbol.asyncDispose]() {
				return server.close();
			},
		};
	} catch (error) {
		await server.close();
		throw error;
	}
}

async function writePage(root: string, entry: string) {
	await writeFile(
		path.join(root, "index.html"),
		`<!doctype html><html><body><output></output><script type="module">
 import {run} from "./${entry}";
 document.querySelector('output').textContent=await run();
 </script></body></html>`,
	);
}
export const observe = defineBrowserCommand(async ({ context }, target: Bundler, index: number) => {
	const scenario = scenarios[index];
	const browser = context.browser();
	if (!browser || !scenario) throw new Error("Missing Chromium or unknown scenario");
	await using tmp = await fixture(scenario.fixture);
	if (target === "vite") await writePage(tmp.path, "entry.ts");
	await using watcher = watch(tmp.path, target, true);
	await using server = await serve(tmp.path, target, watcher);
	await using isolated = await browser.newContext();
	const page = await isolated.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto(server.url);
	const output = page.locator("output:visible");
	async function read(expected: string) {
		try {
			await page
				.getByText(expected, { exact: true })
				.waitFor({ state: "visible", timeout: 6500 });
			return await output.innerText({ timeout: 1000 });
		} catch {
			watcher.check();
			throw new Error(
				`Expected ${expected}, rendered ${await page.locator("body").innerText({ timeout: 1000 })}\n${errors.join("\n")}\n${watcher.log}`,
			);
		}
	}
	const values = [await read(scenario.initial)];
	for (const { edit, expected } of scenario.changes) {
		await applyEdit(tmp.path, edit);
		values.push(await read(expected));
	}
	return values;
});
