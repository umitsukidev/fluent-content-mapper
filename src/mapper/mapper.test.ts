import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { ResolvedSharedTermEntry } from "#compiler/config.js";

import { resolveProject } from "./project.js";
import { createMapperSession } from "./session.js";

const params = { projectHandle: "one", configFileName: "/app/tsconfig.json", compilerOptions: {} };
const terms = path.resolve("/base/terms.ftl");

function memoryProject() {
	return {
		exists: () => true,
		loadConfig: vi.fn(() => ({
			declaringConfigPath: "/base/config.json",
			configFiles: [params.configFileName, "/base/config.json"],
			sharedTerms: [{ path: terms }],
			diagnostics: [],
		})),
		readSharedTerms: vi.fn((entries: readonly ResolvedSharedTermEntry[]) => ({
			files: entries
				.filter((entry) => entry.path === terms)
				.map((entry) => ({ ...entry, source: "-brand = Fluent\n" })),
			missingPaths: entries
				.filter((entry) => entry.path !== terms)
				.map((entry) => entry.path),
			watchedFiles: entries.map((entry) => entry.path),
		})),
	};
}

describe("mapper project resolution", () => {
	it("rejects a missing project before reading its configuration", () => {
		const io = memoryProject();
		io.exists = () => false;
		expect(() => resolveProject(params, io)).toThrow(
			"tsconfig file not found: /app/tsconfig.json",
		);
		expect(io.loadConfig).not.toHaveBeenCalled();
	});

	it("resolves explicit options relative to their declaration and combines diagnostics", () => {
		const missing = path.resolve("/base/missing.ftl");
		const { response } = resolveProject(
			{ ...params, options: { sharedTerms: ["missing.ftl"], defaultLocale: "" } },
			memoryProject(),
		);
		expect(response).toEqual({
			configIdentity: "default",
			watchedFiles: [missing],
			optionDiagnostics: [
				expect.objectContaining({ path: ["defaultLocale"], code: 1008 }),
				{
					path: ["sharedTerms"],
					messageText: `Shared term file not found: ${missing}`,
					code: 1007,
				},
			],
		});
	});

	it("expands ${configDir} relative to configFileName while keeping relative paths on declaringConfigPath", () => {
		const localTerms = path.resolve("/app/local-terms.ftl");
		const { response } = resolveProject(
			{
				...params,
				options: { sharedTerms: ["./terms.ftl", "${configDir}/local-terms.ftl"] },
			},
			memoryProject(),
		);
		expect(response.watchedFiles).toEqual([terms, localTerms]);
		expect(response.optionDiagnostics).toEqual([
			{
				path: ["sharedTerms"],
				messageText: `Shared term file not found: ${localTerms}`,
				code: 1007,
			},
		]);
	});

	it("reports option diagnostic code 1008 for invalid defaultLocale tags", () => {
		const { response } = resolveProject(
			{ ...params, options: { sharedTerms: [], defaultLocale: "not_a_valid_locale!!!" } },
			memoryProject(),
		);
		expect(response.optionDiagnostics).toEqual([
			expect.objectContaining({
				path: ["defaultLocale"],
				code: 1008,
				messageText:
					'Invalid "defaultLocale" option "not_a_valid_locale!!!": expected a valid locale tag.',
			}),
		]);
	});

	it("reports invalid and duplicate locale keys before watching their files", () => {
		const sharedTerms = { en_US: ["invalid.ftl"], he: [], iw: ["duplicate.ftl"] };
		const { response } = resolveProject(
			{ ...params, options: { sharedTerms } },
			memoryProject(),
		);
		expect(response.watchedFiles).toEqual([]);
		expect(response.optionDiagnostics).toEqual([
			expect.objectContaining({ path: ["sharedTerms", "en_US"], code: 1008 }),
			expect.objectContaining({ path: ["sharedTerms", "iw"], code: 1008 }),
		]);
	});

	it("matches Windows paths and applies live edits across aliases without mutating the project", () => {
		const registered = "C:\\app\\terms.ftl";
		const alias = "C:\\app\\linked.ftl";
		const files = [
			{ path: registered, locale: "en", source: "-old = Old\n" },
			{ path: alias, locale: "ja", source: "-old = Old\n" },
		];
		const canonicalize = vi.fn((file: string) => {
			const normalized = path.win32.normalize(file);
			return normalized === alias ? registered : normalized;
		});
		const session = createMapperSession(
			() => ({
				files,
				response: { configIdentity: "test", watchedFiles: [registered, alias] },
			}),
			canonicalize,
		);
		expect(session.openProject(params).watchedFiles).toEqual([registered, alias]);
		const current = session.transform({
			projectHandle: params.projectHandle,
			fileName: "C:/app/terms.ftl",
			content: "-brand = Current\ntitle = { -brand }\n",
		});
		expect(current.diagnostics).toEqual([]);
		expect(current.text).toContain("export declare const title:");
		const consumer = session.transform({
			projectHandle: params.projectHandle,
			fileName: "C:/app/messages.ftl",
			content: "title = { -old }\n",
		});
		expect(consumer.diagnostics).toEqual([]);
		expect(canonicalize.mock.calls).toEqual([
			[registered],
			[alias],
			["C:/app/terms.ftl"],
			["C:/app/messages.ftl"],
		]);
		expect(
			session.transform({
				projectHandle: params.projectHandle,
				fileName: "C:/app/other.ftl",
				content: "-old = Local\n",
			}).diagnostics,
		).toMatchObject([{ code: 1002 }]);
	});

	it("isolates handles and replaces or releases their terms on reopen and close", () => {
		const io = memoryProject();
		const session = createMapperSession((input) => resolveProject(input, io));
		function diagnostics(projectHandle: string) {
			return session.transform({
				projectHandle,
				fileName: "messages.ftl",
				content: "title = { -brand }\n",
			}).diagnostics;
		}
		const first = session.openProject(params);
		expect(first.watchedFiles).toEqual([terms]);
		expect(first.configIdentity).not.toBe("default");
		expect(first).not.toHaveProperty("optionDiagnostics");
		const second = { ...params, projectHandle: "two" };
		session.openProject({ ...second, options: { sharedTerms: [] } });
		expect(diagnostics("one")).toEqual([]);
		expect(diagnostics("two")).toHaveLength(1);
		expect(session.openProject(second)).toEqual(first);
		expect(session.closeProject("one")).toBeNull();
		expect(diagnostics("one")).toHaveLength(1);
		expect(diagnostics("two")).toEqual([]);
	});
});
