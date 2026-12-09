import { execFile } from "node:child_process";
import { mkdir, mkdtempDisposable, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { stripJsonCommentsAndTrailingCommas } from "./config.js";
import {
	consumeFramedMessages,
	createMapperSession,
	encodeFramedMessage,
	type JsonRpcRequest,
} from "./mapper.js";

const execFileAsync = promisify(execFile);

interface ExecOutcome {
	exitCode: number;
	stdout: string;
	stderr: string;
}

async function runTsc(cwd: string): Promise<ExecOutcome> {
	const tscBin = path.resolve(process.cwd(), "node_modules/typescript/lib/tsc.js");
	try {
		const { stdout, stderr } = await execFileAsync(
			process.execPath,
			[tscBin, "--noEmit", "--runExternalCode"],
			{ cwd },
		);
		return { exitCode: 0, stdout, stderr };
	} catch (error) {
		const err = error as { code?: number; stdout?: string; stderr?: string };
		return {
			exitCode: typeof err.code === "number" ? err.code : 1,
			stdout: err.stdout ?? "",
			stderr: err.stderr ?? "",
		};
	}
}

describe("config and JSON-RPC mapper session", () => {
	it("strips JSONC comments and trailing commas without corrupting string literals", () => {
		const jsonc = `{
			// comment with "quotes"
			"url": "https://example.com/*not-a-comment*/",
			/* block
			   comment */
			"items": [1, 2,],
		}`;
		const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(jsonc)) as {
			url: string;
			items: number[];
		};
		expect(parsed.url).toBe("https://example.com/*not-a-comment*/");
		expect(parsed.items).toEqual([1, 2]);
	});

	it("handles Content-Length framing across partial chunks and multiple messages", () => {
		const msg1 = encodeFramedMessage({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: {},
		});
		const msg2 = encodeFramedMessage({
			jsonrpc: "2.0",
			id: 2,
			method: "closeProject",
			params: { projectHandle: "p" },
		});
		const combined = Buffer.concat([msg1, msg2]);

		const received: JsonRpcRequest[] = [];
		let buf = consumeFramedMessages(combined.subarray(0, 12), (m) => received.push(m));
		expect(received).toHaveLength(0);

		buf = Buffer.concat([buf, combined.subarray(12)]);
		buf = consumeFramedMessages(buf, (m) => received.push(m));
		expect(buf.length).toBe(0);
		expect(received.map((m) => m.id)).toEqual([1, 2]);
	});

	it("handles initialize, openProject, transform, and closeProject lifecycle", () => {
		const session = createMapperSession();

		const initRes = session.handleRequest({
			jsonrpc: "2.0",
			id: 1,
			method: "initialize",
			params: { positionEncodings: ["utf-16"] },
		});
		expect(initRes?.result).toEqual({
			positionEncoding: "utf-16",
			diagnosticSource: "fluent-content-mapper",
		});

		const openRes = session.handleRequest({
			jsonrpc: "2.0",
			id: 2,
			method: "openProject",
			params: {
				configFileName: "",
				projectHandle: "proj-1",
				options: {},
				compilerOptions: {},
			},
		});
		expect(openRes?.result).toEqual({
			configIdentity: "default",
			watchedFiles: [],
		});

		const transformRes = session.handleRequest({
			jsonrpc: "2.0",
			id: 3,
			method: "transform",
			params: {
				fileName: "/tmp/messages.ftl",
				content: "welcome = Hello, { $name }!\n",
				projectHandle: "proj-1",
			},
		});
		const result = transformRes?.result as {
			text: string;
			extension: string;
			mappings: [number, number, number, number, number][];
			diagnostics: unknown[];
		};
		expect(result.extension).toBe(".ts");
		expect(result.diagnostics).toEqual([]);
		expect(result.text).toContain("export declare const welcome:");
		expect(result.mappings.length).toBe(1);

		const closeRes = session.handleRequest({
			jsonrpc: "2.0",
			id: 4,
			method: "closeProject",
			params: { projectHandle: "proj-1" },
		});
		expect(closeRes?.result).toBeNull();
	});
});

describe("TypeScript 7.1 Content Mapper E2E (tsc --noEmit --runExternalCode)", () => {
	it("type-checks valid .ftl imports, attributes, NUMBER/DATETIME, createMessages, and sharedTerms", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-mapper-e2e-"));
		const root = tmp.path;

		await mkdir(path.join(root, "node_modules"), { recursive: true });
		await symlink(
			process.cwd(),
			path.join(root, "node_modules", "fluent-content-mapper"),
			"dir",
		);
		await symlink(
			path.resolve(process.cwd(), "node_modules/@fluent"),
			path.join(root, "node_modules", "@fluent"),
			"dir",
		);

		await mkdir(path.join(root, "src/locales/en"), { recursive: true });
		await mkdir(path.join(root, "src/locales/ja"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify(
				{
					compilerOptions: {
						target: "ESNext",
						module: "ESNext",
						moduleResolution: "bundler",
						strict: true,
						skipLibCheck: true,
					},
					contentMappers: [
						{
							package: "fluent-content-mapper",
							extensions: [".ftl"],
							options: {
								defaultLocale: "ja",
								sharedTerms: {
									en: ["./src/locales/en/terms.ftl"],
									ja: ["./src/locales/ja/terms.ftl"],
								},
							},
						},
					],
					include: ["src"],
				},
				null,
				"\t",
			),
		);

		await writeFile(
			path.join(root, "src/locales/en/terms.ftl"),
			"-brand = Fluent { $variant }\n",
		);
		await writeFile(
			path.join(root, "src/locales/ja/terms.ftl"),
			"-brand = Fluent { $variant }\n",
		);

		const enFtl = [
			'app-title = { -brand(variant: "Portal") }',
			"save-button = Save",
			"welcome = Welcome, { $name }!",
			"language = Lang: { $locale }",
			"button = { button.label }",
			"    .label = Save",
			"item-count = { NUMBER($count) } items",
			"updated-at = Updated { DATETIME($date) }",
			"login-input =",
			"    .placeholder = Email",
			"    .aria-label = Email address",
			"search-box = Search",
			"    .placeholder = Type...",
		].join("\n");

		const jaFtl = [
			'app-title = { -brand(variant: "ポータル") }',
			"save-button = 保存",
			"welcome = ようこそ、{ $name } さん！",
			"language = 言語：{ $locale }",
			"button = { button.label }",
			"    .label = 保存",
			"item-count = { NUMBER($count) } 件",
			"updated-at = 更新 { DATETIME($date) }",
			"login-input =",
			"    .placeholder = メール",
			"    .aria-label = メールアドレス",
			"search-box = 検索",
			"    .placeholder = キーワード...",
		].join("\n");

		await writeFile(path.join(root, "src/locales/en/messages.ftl"), enFtl);
		await writeFile(path.join(root, "src/locales/ja/messages.ftl"), jaFtl);

		await writeFile(
			path.join(root, "src/main.ts"),
			[
				'import { bindLocale, createAsyncMessages, createMessages, setLocale, setLocaleResolver } from "fluent-content-mapper";',
				"import {",
				"  appTitle,",
				"  button,",
				"  itemCount,",
				"  language,",
				"  loginInput,",
				"  saveButton,",
				"  searchBox,",
				"  updatedAt,",
				"  welcome,",
				'} from "./locales/en/messages.ftl";',
				'import * as en from "./locales/en/messages.ftl";',
				'import * as ja from "./locales/ja/messages.ftl";',
				"",
				"const a: string = appTitle();",
				"const b: string = saveButton();",
				'const c: string = welcome({ name: "Alice" });',
				"const d: string = itemCount({ count: 42 });",
				"const e: string = updatedAt({ date: new Date() });",
				"const f: string = loginInput.placeholder();",
				"const g: string = loginInput.ariaLabel();",
				"const h: string = searchBox();",
				"const i: string = searchBox.placeholder();",
				"const btn: string = button();",
				"const btnLabel: string = button.label();",
				'const lang: string = language({ locale: "ja" });',
				"",
				"const t = createMessages({ en, ja });",
				'setLocale("ja");',
				"setLocaleResolver(() => undefined);",
				'const j: string = t.welcome({ name: "太郎" });',
				'const k: string = t.welcome({ name: "Alice" }, { locale: "en" });',
				'const bound = bindLocale(t, "ja");',
				'const l: string = bound.language({ locale: "en" });',
				"",
				"const loader = createAsyncMessages({",
				'  en: () => import("./locales/en/messages.ftl"),',
				'  ja: () => import("./locales/ja/messages.ftl"),',
				"});",
				"void loader;",
				"void [a, b, c, d, e, f, g, h, i, j, k, l, btn, btnLabel, lang];",
				"",
			].join("\n"),
		);

		const outcome = await runTsc(root);
		expect(outcome.exitCode, `stdout:\n${outcome.stdout}\nstderr:\n${outcome.stderr}`).toBe(0);
	});

	it("reports TypeScript errors on invalid argument types", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-mapper-ts-err-"));
		const root = tmp.path;

		await mkdir(path.join(root, "node_modules"), { recursive: true });
		await symlink(
			process.cwd(),
			path.join(root, "node_modules", "fluent-content-mapper"),
			"dir",
		);
		await symlink(
			path.resolve(process.cwd(), "node_modules/@fluent"),
			path.join(root, "node_modules", "@fluent"),
			"dir",
		);
		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					strict: true,
					skipLibCheck: true,
				},
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
					},
				],
				include: ["src"],
			}),
		);

		await writeFile(
			path.join(root, "src/messages.ftl"),
			"item-count = { NUMBER($count) } items\n",
		);
		await writeFile(
			path.join(root, "src/main.ts"),
			[
				'import { itemCount } from "./messages.ftl";',
				'itemCount({ count: "not-a-number" });',
				"",
			].join("\n"),
		);

		const outcome = await runTsc(root);
		expect(outcome.exitCode).not.toBe(0);
		const combined = `${outcome.stdout}\n${outcome.stderr}`;
		expect(combined).toContain("not assignable to type 'number'");
	});

	it("reports Fluent diagnostics on FTL syntax and reference errors", async () => {
		await using tmp = await mkdtempDisposable(path.join(os.tmpdir(), "fluent-mapper-ftl-err-"));
		const root = tmp.path;

		await mkdir(path.join(root, "node_modules"), { recursive: true });
		await symlink(
			process.cwd(),
			path.join(root, "node_modules", "fluent-content-mapper"),
			"dir",
		);
		await mkdir(path.join(root, "src"), { recursive: true });

		await writeFile(
			path.join(root, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ESNext",
					module: "ESNext",
					moduleResolution: "bundler",
					strict: true,
					skipLibCheck: true,
				},
				contentMappers: [
					{
						package: "fluent-content-mapper",
						extensions: [".ftl"],
					},
				],
				include: ["src"],
			}),
		);

		await writeFile(
			path.join(root, "src/messages.ftl"),
			"ok = OK\nbad-ref = { -missing-term }\n",
		);
		await writeFile(
			path.join(root, "src/main.ts"),
			['import { ok } from "./messages.ftl";', "void ok();", ""].join("\n"),
		);

		const outcome = await runTsc(root);
		expect(outcome.exitCode).not.toBe(0);
		const combined = `${outcome.stdout}\n${outcome.stderr}`;
		expect(combined).toContain("fluent-content-mapper1004");
		expect(combined).toContain("missing-term");
	});
});
