import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { UnpluginContext, UnpluginContextMeta } from "unplugin";
import { describe, expect, it } from "vitest";

import { VIRTUAL_SHARED_TERMS_ID } from "#/compiler/index.js";

import bunPlugin from "./bun.js";
import esbuildPlugin from "./esbuild.js";
import farmPlugin from "./farm.js";
import rolldownPlugin from "./rolldown.js";
import rollupPlugin from "./rollup.js";
import rspackPlugin from "./rspack.js";
import unplugin from "./unplugin.js";
import vitePlugin from "./vite.js";
import webpackPlugin from "./webpack.js";

const mockContext = {
	addWatchFile() {},
	emitFile() {},
	getWatchFiles: () => [],
	parse: () => ({}),
	error(message: string | { message: string }) {
		throw new Error(typeof message === "string" ? message : message.message);
	},
	warn() {},
};

function createMeta(framework: UnpluginContextMeta["framework"]): UnpluginContextMeta {
	switch (framework) {
		case "webpack":
			return {
				framework: "webpack",
				versions: {},
				webpack: { compiler: {} as never },
			};
		case "rspack":
			return {
				framework: "rspack",
				versions: {},
				rspack: { compiler: {} as never },
			};
		default:
			return { framework, versions: {} };
	}
}

describe("unplugin multi-bundler integration", () => {
	it("exposes plugin factories for every supported bundler target", () => {
		expect(typeof vitePlugin).toBe("function");
		expect(typeof rollupPlugin).toBe("function");
		expect(typeof rolldownPlugin).toBe("function");
		expect(typeof webpackPlugin).toBe("function");
		expect(typeof rspackPlugin).toBe("function");
		expect(typeof esbuildPlugin).toBe("function");
		expect(typeof farmPlugin).toBe("function");
		expect(typeof bunPlugin).toBe("function");
		expect(typeof unplugin.raw).toBe("function");

		expect(rollupPlugin()).toMatchObject({ name: "fluent-content-mapper" });
		expect(rolldownPlugin()).toMatchObject({ name: "fluent-content-mapper" });
		expect(esbuildPlugin()).toMatchObject({ name: "fluent-content-mapper" });
		expect(farmPlugin()).toMatchObject({ name: "fluent-content-mapper" });
		expect(typeof webpackPlugin().apply).toBe("function");
		expect(typeof rspackPlugin().apply).toBe("function");
		if ("Bun" in globalThis) {
			expect(bunPlugin()).toMatchObject({ name: "fluent-content-mapper" });
		} else {
			expect(() => bunPlugin()).toThrow("Bun is not supported in this environment");
		}
	});

	it("uses Rollup virtual IDs and moduleSideEffects: false for Rollup-like bundlers", async () => {
		await using tmp = await mkdtempDisposable(
			path.join(os.tmpdir(), "fluent-unplugin-rollup-"),
		);
		const termsPath = path.join(tmp.path, "terms.ftl");
		await writeFile(termsPath, "-brand = Fluent\n");

		const raw = unplugin.raw(
			{ defaultLocale: "en", sharedTerms: [termsPath] },
			createMeta("rollup"),
		);

		const resolveId =
			typeof raw.resolveId === "function" ? raw.resolveId : raw.resolveId?.handler;
		const resolved = await resolveId?.call(
			mockContext as unknown as UnpluginContext & typeof mockContext,
			VIRTUAL_SHARED_TERMS_ID,
			undefined,
			{ isEntry: false },
		);
		expect(resolved).toBe("\0fluent-content-mapper:shared-terms");

		const loadFilter = typeof raw.load === "object" ? raw.load.filter : undefined;
		expect(loadFilter).toEqual({ id: /^\0fluent-content-mapper:shared-terms$/ });

		const transformFilter =
			typeof raw.transform === "object" ? raw.transform.filter : undefined;
		const transformIdFilter =
			transformFilter &&
			!Array.isArray(transformFilter) &&
			typeof transformFilter === "object"
				? transformFilter.id
				: undefined;
		expect(transformIdFilter).toBeInstanceOf(RegExp);
		expect((transformIdFilter as RegExp).test("/app/messages.ftl?query")).toBe(true);
		expect((transformIdFilter as RegExp).test("/app/main.ts")).toBe(false);

		const rollupLoad =
			typeof raw.rollup?.load === "function" ? raw.rollup.load : raw.rollup?.load?.handler;
		const loaded = await rollupLoad?.call(
			mockContext as never,
			"\0fluent-content-mapper:shared-terms",
		);
		expect(loaded).toMatchObject({
			map: null,
			moduleSideEffects: false,
		});
		expect((loaded as { code: string }).code).toContain("_st_brand");

		const rollupTransform =
			typeof raw.rollup?.transform === "function"
				? raw.rollup.transform
				: raw.rollup?.transform?.handler;
		const transformed = await rollupTransform?.call(
			mockContext as never,
			"title = { -brand }\n",
			path.join(tmp.path, "messages.ftl"),
		);
		expect(transformed).toMatchObject({
			map: null,
			moduleSideEffects: false,
		});
		expect((transformed as { code: string }).code).toContain("_st_brand");
	});

	it("avoids leading null-byte virtual IDs on non-Rollup bundlers such as Webpack and esbuild", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-unplugin-wb-"));
		await mkdir(path.join(tmp.path, "src"), { recursive: true });
		const termsPath = path.join(tmp.path, "src/terms.ftl");
		await writeFile(termsPath, "-brand = Fluent\n");

		for (const framework of ["webpack", "rspack", "esbuild"] as const) {
			const raw = unplugin.raw(
				{ defaultLocale: "en", sharedTerms: [termsPath] },
				createMeta(framework),
			);

			const resolveId =
				typeof raw.resolveId === "function" ? raw.resolveId : raw.resolveId?.handler;
			const resolved = await resolveId?.call(
				mockContext as unknown as UnpluginContext & typeof mockContext,
				VIRTUAL_SHARED_TERMS_ID,
				undefined,
				{ isEntry: false },
			);
			expect(resolved).toBe(VIRTUAL_SHARED_TERMS_ID);

			const loadHandler = typeof raw.load === "function" ? raw.load : raw.load?.handler;
			const loaded = await loadHandler?.call(
				mockContext as unknown as UnpluginContext & typeof mockContext,
				VIRTUAL_SHARED_TERMS_ID,
			);
			expect((loaded as { code: string }).code).toContain("_st_brand");

			const transformHandler =
				typeof raw.transform === "function" ? raw.transform : raw.transform?.handler;
			const transformed = await transformHandler?.call(
				mockContext as unknown as UnpluginContext & typeof mockContext,
				"title = { -brand }\n",
				path.join(tmp.path, "src/messages.ftl"),
			);
			expect((transformed as { code: string }).code).toContain("_st_brand");
		}
	});
});
