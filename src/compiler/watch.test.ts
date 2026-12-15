import path from "node:path";

import { expect, it, vi } from "vitest";

import { canonicalizePath, matchWatchPaths } from "./files.js";
import { watchTargets } from "./watch.js";

it("keeps config order and deduplicates overlapping targets", () => {
	expect(watchTargets(["root", "base"], ["base", "terms", "terms"])).toEqual([
		"root",
		"base",
		"terms",
	]);
});

it.each([
	{ changed: "first", calls: ["first", "config", "term"], matches: true },
	{ changed: "middle", calls: ["middle", "config", "base", "term", "other"], matches: true },
	{
		changed: "missing",
		calls: ["missing", "config", "base", "last", "term", "other", "end"],
		matches: false,
	},
])("stops resolving each group independently for $changed", ({ changed, calls, matches }) => {
	const aliases = new Map([
		["config", "first"],
		["term", "first"],
		["base", "middle"],
		["other", "middle"],
	]);
	const canonicalize = vi.fn((file: string) => aliases.get(file) ?? file);
	expect(
		matchWatchPaths(
			changed,
			["config", "base", "last"],
			["term", "other", "end"],
			canonicalize,
		),
	).toEqual({
		isTsconfig: matches,
		isSharedTerm: matches,
	});
	expect(canonicalize.mock.calls).toEqual(calls.map((file) => [file]));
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
