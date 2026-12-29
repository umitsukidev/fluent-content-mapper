import { describe, expect, it, vi } from "vitest";

import { VIRTUAL_SHARED_TERMS_ID } from "#compiler/module-id.js";

import { createEsbuildHooks, createFluentHooks } from "./hooks.js";
import unplugin from "./unplugin.js";

function setup(framework: Parameters<typeof createFluentHooks>[1]) {
	const compiler = {
		getWatchTargets: () => ["tsconfig.json", "terms.ftl"],
		loadSharedTermsModule: vi.fn(() => "terms"),
		compileFtl: vi.fn(() => "compiled"),
		refreshConfig: vi.fn(),
		handleFileChange: vi.fn(() => ({ isTsconfig: false, isSharedTerm: true })),
		getTsconfigPath: () => "/app/tsconfig.json",
		setProjectRoot: vi.fn(),
		isRelevantWatchPath: (file: string) => file === "terms.ftl" || file === "tsconfig.json",
	};
	const context = { addWatchFile: vi.fn(), error: vi.fn() };
	return { compiler, context, hooks: createFluentHooks(compiler, framework) };
}

describe("Vite asset queries", () => {
	it.each(["?raw", "?url", "?import&raw", "?url&t=1", "?foo&url&bar"])(
		"leaves %s to Vite without registering Fluent dependencies",
		(query) => {
			const { hooks, compiler, context } = setup("vite");
			expect(
				hooks.vite.transform.handler.call(context, "source", "messages.ftl" + query),
			).toBeNull();
			expect(compiler.compileFtl).not.toHaveBeenCalled();
			expect(context.addWatchFile).not.toHaveBeenCalled();
		},
	);

	it.each(["", "?import", "?raw=true", "?urlSuffix", "?type=raw"])(
		"compiles ordinary Vite imports with query %j",
		(query) => {
			const { hooks, compiler, context } = setup("vite");
			hooks.vite.transform.handler.call(context, "source", "messages.ftl" + query);
			expect(compiler.compileFtl).toHaveBeenCalledWith("messages.ftl", "source");
		},
	);

	it("keeps compiling raw queries outside Vite", () => {
		const { hooks, compiler, context } = setup("rollup");
		hooks.rollup.transform.handler.call(context, "source", "messages.ftl?raw");
		expect(compiler.compileFtl).toHaveBeenCalledWith("messages.ftl", "source");
	});
});

describe("Vite hot updates", () => {
	function setupUpdate() {
		const { hooks } = setup("vite");
		type HotUpdate = typeof hooks.vite.hotUpdate;
		const virtual = { id: "\0fluent-content-mapper:shared-terms" };
		const existing = [{ id: "entry.ts" }, { id: "existing.ftl?raw" }];
		const ids = [
			"messages.ftl",
			"messages.ftl?import",
			"messages.ftl?raw",
			"messages.ftl?url",
			"messages.ftl?import&raw",
			"messages.ftl?url&t=1",
			"other.ts",
		];
		const moduleGraph = {
			getModuleById(id: string) {
				return id === virtual.id ? virtual : undefined;
			},
			idToModuleMap: new Map(ids.map((id) => [id, { id }])),
		};
		function update(file: string) {
			return hooks.vite.hotUpdate.call(
				{ environment: { moduleGraph } } as ThisParameterType<HotUpdate>,
				{ file, modules: existing } as Parameters<HotUpdate>[0],
			);
		}
		return { update, moduleGraph, existing, virtual };
	}

	it.each(["terms.ftl", "tsconfig.json"])(
		"preserves Vite's modules and adds only Fluent dependencies for %s",
		(file) => {
			const { update, existing, virtual } = setupUpdate();
			expect(update(file)).toEqual([
				...existing,
				virtual,
				{ id: "messages.ftl" },
				{ id: "messages.ftl?import" },
			]);
		},
	);

	it("ignores unrelated changes before looking up modules", () => {
		const { update, moduleGraph } = setupUpdate();
		const getModuleById = vi.spyOn(moduleGraph, "getModuleById");
		expect(update("other.ts")).toBeUndefined();
		expect(getModuleById).not.toHaveBeenCalled();
	});
});

describe("bundler hooks", () => {
	it.each(["webpack", "rspack"] as const)("uses the %s compiler context", (framework) => {
		const { hooks, compiler } = setup(framework);
		hooks[framework]({ context: "/workspace/app" });
		expect(compiler.setProjectRoot).toHaveBeenCalledWith("/workspace/app");
	});

	it("uses the esbuild working directory and resets it for a default build", () => {
		const { compiler } = setup("esbuild");
		const hooks = createEsbuildHooks(compiler);
		hooks.config?.({ absWorkingDir: "/workspace/app" });
		hooks.config?.({});
		expect(compiler.setProjectRoot.mock.calls).toEqual([["/workspace/app"], [process.cwd()]]);
	});

	it("filters IDs and marks Rollup modules as side effect free", () => {
		const { hooks, compiler, context } = setup("rollup");
		const id = "\0fluent-content-mapper:shared-terms";
		expect(hooks.resolveId.handler(VIRTUAL_SHARED_TERMS_ID)).toBe(id);
		expect(hooks.resolveId.handler("other")).toBeNull();
		expect(hooks.load.filter.id.test(id)).toBe(true);
		expect(hooks.load.filter.id.test(VIRTUAL_SHARED_TERMS_ID)).toBe(false);
		expect(hooks.transform.filter.id.test("/app/messages.ftl?query")).toBe(true);
		expect(hooks.transform.filter.id.test("/app/main.ts")).toBe(false);
		expect(hooks.rollup.transform.filter.id.test("/app/messages.ftl?query")).toBe(true);
		expect(hooks.rollup.transform.filter.id.test("/app/main.ts")).toBe(false);
		expect(hooks.rolldown.load.filter.id.test(id)).toBe(true);
		expect(hooks.rolldown.transform.filter.id.test("/app/messages.ftl?query")).toBe(true);
		expect(hooks.vite.load.filter.id.test(id)).toBe(true);
		expect(hooks.vite.transform.filter.id.test("/app/messages.ftl?query")).toBe(true);
		expect(hooks.rollup.load.call(context, "other")).toBeNull();
		expect(hooks.rollup.transform.handler.call(context, "", "\0virtual.ftl")).toBeNull();
		expect(context.addWatchFile).not.toHaveBeenCalled();
		expect(hooks.rollup.load.call(context, id)).toEqual({
			code: "terms",
			map: null,
			moduleSideEffects: false,
		});
		expect(
			hooks.rollup.transform.handler.call(context, "title = Title", "messages.ftl?query"),
		).toEqual({ code: "compiled", map: null, moduleSideEffects: false });
		expect(compiler.compileFtl).toHaveBeenCalledWith("messages.ftl", "title = Title");
		expect(context.addWatchFile.mock.calls).toEqual([
			["tsconfig.json"],
			["terms.ftl"],
			["tsconfig.json"],
			["terms.ftl"],
		]);
	});

	it.each(["vite", "rolldown"] as const)(
		"retains resolveId, load, and transform hook filters on the %s adapter",
		(framework) => {
			const plugin = unplugin[framework]({ sharedTerms: [], defaultLocale: "en" });
			const virtualId = "\0fluent-content-mapper:shared-terms";

			expect(plugin.resolveId).toMatchObject({
				filter: { id: expect.any(RegExp) },
				handler: expect.any(Function),
			});
			expect(plugin.load).toMatchObject({
				filter: { id: expect.any(RegExp) },
				handler: expect.any(Function),
			});
			expect(plugin.transform).toMatchObject({
				filter: { id: expect.any(RegExp) },
				handler: expect.any(Function),
			});

			const resolveFilter = (plugin.resolveId as { filter: { id: RegExp } }).filter.id;
			const loadFilter = (plugin.load as { filter: { id: RegExp } }).filter.id;
			const transformFilter = (plugin.transform as { filter: { id: RegExp } }).filter.id;

			expect(resolveFilter.test(VIRTUAL_SHARED_TERMS_ID)).toBe(true);
			expect(resolveFilter.test("/app/main.ts")).toBe(false);
			expect(loadFilter.test(virtualId)).toBe(true);
			expect(loadFilter.test(VIRTUAL_SHARED_TERMS_ID)).toBe(false);
			expect(transformFilter.test("/app/messages.ftl")).toBe(true);
			expect(transformFilter.test("/app/messages.ftl?import")).toBe(true);
			expect(transformFilter.test("/app/main.ts")).toBe(false);
		},
	);

	it("retains resolveId and transform hook filters on the rollup adapter without filtering virtual load", () => {
		const plugin = unplugin.rollup({ sharedTerms: [], defaultLocale: "en" });

		expect(plugin.resolveId).toMatchObject({
			filter: { id: expect.any(RegExp) },
			handler: expect.any(Function),
		});
		expect(plugin.load).toBeTypeOf("function");
		expect(plugin.transform).toMatchObject({
			filter: { id: expect.any(RegExp) },
			handler: expect.any(Function),
		});

		const resolveFilter = (plugin.resolveId as { filter: { id: RegExp } }).filter.id;
		const transformFilter = (plugin.transform as { filter: { id: RegExp } }).filter.id;

		expect(resolveFilter.test(VIRTUAL_SHARED_TERMS_ID)).toBe(true);
		expect(resolveFilter.test("/app/main.ts")).toBe(false);
		expect(transformFilter.test("/app/messages.ftl")).toBe(true);
		expect(transformFilter.test("/app/messages.ftl?import")).toBe(true);
		expect(transformFilter.test("/app/main.ts")).toBe(false);
	});

	it.each(["webpack", "rspack", "esbuild"] as const)(
		"delegates %s hooks with bare virtual IDs",
		(framework) => {
			const { hooks, compiler, context } = setup(framework);
			expect(hooks.resolveId.handler(VIRTUAL_SHARED_TERMS_ID)).toBe(VIRTUAL_SHARED_TERMS_ID);
			expect(hooks.load.filter.id.test(VIRTUAL_SHARED_TERMS_ID)).toBe(true);
			hooks.buildStart.call(context);
			expect(compiler.refreshConfig).toHaveBeenCalledTimes(framework === "esbuild" ? 1 : 0);
			expect(context.addWatchFile).toHaveBeenCalledTimes(framework === "esbuild" ? 0 : 2);
			context.addWatchFile.mockClear();
			expect(hooks.load.handler.call(context, VIRTUAL_SHARED_TERMS_ID)).toEqual({
				code: "terms",
				map: null,
			});
			expect(hooks.transform.handler.call(context, "source", "messages.ftl?import")).toEqual({
				code: "compiled",
				map: null,
			});
			expect(compiler.compileFtl).toHaveBeenCalledWith("messages.ftl", "source");
			expect(context.addWatchFile).toHaveBeenCalledTimes(4);
			hooks.watchChange("terms.ftl");
			expect(compiler.handleFileChange).toHaveBeenCalledWith("terms.ftl");
		},
	);
});
