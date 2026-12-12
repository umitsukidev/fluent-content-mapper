import { mkdir, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createServer } from "vite";
import { describe, expect, it } from "vitest";

import fluent from "./vite.js";

async function linkDependencies(root: string): Promise<void> {
	await mkdir(path.join(root, "node_modules"), { recursive: true });
	await symlink(process.cwd(), path.join(root, "node_modules", "fluent-content-mapper"), "dir");
	await symlink(
		path.resolve(process.cwd(), "node_modules/@fluent"),
		path.join(root, "node_modules", "@fluent"),
		"dir",
	);
}

describe("fluent Vite plugin", () => {
	it("refreshes isolation from tsconfig when it changes", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-refresh-"));
		const root = tmp.path;
		const configPath = path.join(root, "tsconfig.json");
		const config = (useIsolating: boolean) =>
			JSON.stringify({
				contentMappers: [{ package: "fluent-content-mapper", options: { useIsolating } }],
			});
		await linkDependencies(root);
		await writeFile(configPath, config(false));
		await writeFile(path.join(root, "messages.ftl"), "hello = Hello, { $name }!\n");
		const server = await createServer({
			root,
			logLevel: "silent",
			plugins: [fluent({ sharedTerms: [], defaultLocale: "en" })],
			server: { middlewareMode: true },
		});
		try {
			expect((await server.transformRequest("/messages.ftl"))?.code).toContain(
				"useIsolating: false",
			);
			await writeFile(configPath, config(true));
			server.watcher.emit("change", path.join(server.config.root, "tsconfig.json"));
			expect((await server.transformRequest("/messages.ftl"))?.code).toContain(
				"useIsolating: true",
			);
		} finally {
			await server.close();
		}
	});

	it("invalidates cached shared term files in dev mode when sharedTerms change", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-vite-dev-cache-"));
		const root = tmp.path;
		await linkDependencies(root);
		await mkdir(path.join(root, "src"), { recursive: true });

		const termsPath = path.join(root, "src/terms.ftl");
		await writeFile(termsPath, "-brand = Dev Brand V1\n");
		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				contentMappers: [
					{
						package: "fluent-content-mapper",
						options: { defaultLocale: "en", sharedTerms: ["./src/terms.ftl"] },
					},
				],
			}),
		);
		await writeFile(path.join(root, "src/messages.ftl"), "title = { -brand } Portal\n");

		const server = await createServer({
			root,
			logLevel: "silent",
			plugins: [fluent()],
			server: { middlewareMode: true },
		});
		try {
			const v1Virtual = await server.transformRequest(
				"virtual:fluent-content-mapper/shared-terms",
			);
			expect(v1Virtual?.code).toContain("Dev Brand V1");

			await writeFile(termsPath, "-brand = Dev Brand V2\n");
			server.watcher.emit("change", termsPath);

			const v2Virtual = await server.transformRequest(
				"virtual:fluent-content-mapper/shared-terms",
			);
			expect(v2Virtual?.code).toContain("Dev Brand V2");
		} finally {
			await server.close();
		}
	});
});
