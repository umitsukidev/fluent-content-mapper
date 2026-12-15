import { describe, expect, it, vi } from "vitest";

import { VIRTUAL_SHARED_TERMS_ID } from "#compiler/module-id.js";

import { createEsbuildHooks, createFluentHooks } from "./hooks.js";

function setup(framework: Parameters<typeof createFluentHooks>[1]) {
	const compiler = {
		getWatchTargets: () => ["tsconfig.json", "terms.ftl"],
		loadSharedTermsModule: vi.fn(() => "terms"),
		compileFtl: vi.fn(() => "compiled"),
		refreshConfig: vi.fn(),
		handleFileChange: vi.fn(() => ({ isTsconfig: false, isSharedTerm: true })),
		getTsconfigPath: () => "/app/tsconfig.json",
		setProjectRoot: vi.fn(),
		isRelevantWatchPath: () => false,
	};
	const context = { addWatchFile: vi.fn(), error: vi.fn() };
	return { compiler, context, hooks: createFluentHooks(compiler, framework) };
}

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
		expect(hooks.rollup.load.call(context, "other")).toBeNull();
		expect(hooks.rollup.transform.call(context, "", "\0virtual.ftl")).toBeNull();
		expect(context.addWatchFile).not.toHaveBeenCalled();
		expect(hooks.rollup.load.call(context, id)).toEqual({
			code: "terms",
			map: null,
			moduleSideEffects: false,
		});
		expect(hooks.rollup.transform.call(context, "title = Title", "messages.ftl?query")).toEqual(
			{ code: "compiled", map: null, moduleSideEffects: false },
		);
		expect(compiler.compileFtl).toHaveBeenCalledWith("messages.ftl", "title = Title");
		expect(context.addWatchFile.mock.calls).toEqual([
			["tsconfig.json"],
			["terms.ftl"],
			["tsconfig.json"],
			["terms.ftl"],
		]);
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
