import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import type { Bundler, Target } from "./targets.ts";

export async function fixture(base: string, name: string) {
	const directory = await mkdtempDisposable(path.join(base, name + "-"));
	try {
		await cp(path.join(base, "fixtures", name), directory.path, { recursive: true });
		return directory;
	} catch (error) {
		await directory.remove();
		throw error;
	}
}

export async function configure(
	root: string,
	options: { defaultLocale?: string; useIsolating?: boolean; sharedTerms?: string[] },
) {
	const file = path.join(root, "tsconfig.json");
	const config = JSON.parse(await readFile(file, "utf8"));
	Object.assign(config.contentMappers[0].options, options);
	await writeFile(file, JSON.stringify(config));
}

interface BuildOptions {
	projectRoot?: string;
	useIsolating?: boolean;
	sharedTerms?: string[];
}

// Run from the consumer's package scope, including resolution of the public plugin.
function command(
	target: Bundler,
	mode: "build" | "watch" | "dev",
	{ projectRoot, ...options }: BuildOptions = {},
) {
	const adapter = new URL("./adapters/" + target + ".ts", import.meta.url);
	const pluginTarget = target === "vite-environment-api" ? "vite" : target;
	const source = `import fluent from "fluent-content-mapper/${pluginTarget}";
 import { run } from "${adapter.href}";
 await run(fluent(${JSON.stringify(options)}),"${mode}", ${JSON.stringify(projectRoot)})`;
	return target === "bun"
		? { bin: "bun", args: ["-e", source] }
		: { bin: process.execPath, args: ["--input-type=module", "-e", source] };
}

export async function build(root: string, target: Bundler, options?: BuildOptions) {
	const { bin, args } = command(target, "build", options);
	try {
		await promisify(execFile)(bin, args, { cwd: root });
	} catch (error) {
		if (error instanceof Error && "stdout" in error) error.message += "\n" + error.stdout;
		throw error;
	}
}

export function watch(root: string, target: Bundler, dev: boolean) {
	const { bin, args } = command(target, dev ? "dev" : "watch");
	const child = spawn(bin, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
	let log = "";
	for (const stream of [child.stdout, child.stderr])
		stream.on("data", (chunk) => {
			log = (log + chunk).slice(-4000);
		});
	const done = once(child, "exit");
	return {
		get log() {
			return log;
		},
		check() {
			if (child.exitCode !== null || child.signalCode)
				throw new Error("Watcher exited: " + log);
		},
		async [Symbol.asyncDispose]() {
			child.kill();
			await done;
		},
	};
}

export async function execute(root: string, target: Target, useIsolating?: boolean) {
	const direct = target === "node";
	const source = `
 import {registerHooks} from 'node:module';
 import {fileURLToPath} from 'node:url';
 const files=[];
 registerHooks({load(url,context,next){
 if(url.startsWith("file:"))files.push(fileURLToPath(url));
 return next(url,context)
 }});
 ${direct ? `const {registerFluentHooks}=await import('fluent-content-mapper/node');using hooks=registerFluentHooks(${JSON.stringify({ useIsolating })});` : ""}
 const {run}=await import("${direct ? "./entry.ts" : "./out/entry.js"}");
 const initial=files.slice();
 const result=await run();
 process.stdout.write(JSON.stringify({initial,files,result}));`;
	const { stdout } = await promisify(execFile)(
		process.execPath,
		["--input-type=module", "-e", source],
		{ cwd: root },
	);
	return JSON.parse(stdout) as { initial: string[]; files: string[]; result: unknown };
}
