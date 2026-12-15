import path from "node:path";

import { expect, it } from "vitest";

import { canonicalizePath } from "./files.js";
import { classifyChange, watchTargets } from "./watch.js";

it("keeps config order and deduplicates overlapping targets", () => {
	expect(watchTargets(["root", "base"], ["base", "terms", "terms"])).toEqual([
		"root",
		"base",
		"terms",
	]);
	expect(classifyChange("base", ["root", "base"], ["base"])).toEqual({
		isTsconfig: true,
		isSharedTerm: true,
	});
	expect(classifyChange("root", [], ["terms"])).toEqual({
		isTsconfig: false,
		isSharedTerm: false,
	});
});

it("resolves symlinks, falling back to the parent and then the absolute path", () => {
	const links = new Map([
		[path.resolve("/link"), path.resolve("/dir")],
		[path.resolve("/link/file"), path.resolve("/real")],
	]);
	function realpath(file: string) {
		const resolved = links.get(file);
		if (!resolved) throw new Error("missing");
		return resolved;
	}
	expect(canonicalizePath("/link/file", realpath)).toBe(path.resolve("/real"));
	expect(canonicalizePath("/link/new", realpath)).toBe(path.resolve("/dir/new"));
	expect(canonicalizePath("/other/new", realpath)).toBe(path.resolve("/other/new"));
});
