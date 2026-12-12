import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { createConsumer } from "./pack.ts";

async function run(bin: string, args: string[], env: NodeJS.ProcessEnv) {
	const child = spawn(bin, args, { stdio: "inherit", env });
	const [code] = await once(child, "exit");
	if (code !== 0) process.exitCode = code ?? 1;
}

async function typecheck(root: string) {
	// Keep build-mode metadata in the disposable directory, including for the
	// source projects. Inherited file paths remain relative to the original config.
	const projects = [];
	for (const [name, config] of Object.entries({
		library: "tsconfig.json",
		scripts: "tsconfig.script.json",
	})) {
		const file = path.join(root, name + ".json");
		await writeFile(
			file,
			JSON.stringify({
				extends: path.resolve(config),
				compilerOptions: { rootDir: process.cwd() },
			}),
		);
		projects.push(file);
	}
	const fixtures = path.join(root, "fixtures");
	for (const project of await readdir(fixtures, { withFileTypes: true })) {
		if (project.isDirectory()) projects.push(path.join(fixtures, project.name));
	}
	await run("tsc", ["-b", "--runExternalCode", "--noEmit", ...projects], process.env);
}

const [, , task, ...targets] = process.argv;
const shared = process.env.FLUENT_CONTENT_MAPPER_E2E_ROOT;
await using temporary = shared ? undefined : await createConsumer();
const root = shared ?? temporary?.path;
if (!root) throw new Error("Missing consumer directory");
const env = { ...process.env, FLUENT_CONTENT_MAPPER_E2E_ROOT: root };
switch (task) {
	case "verify": {
		const pnpm = process.env.npm_execpath;
		if (!pnpm) throw new Error("Run with pnpm verify");
		for (const check of ["typecheck", "test", "test:e2e"]) await run(pnpm, [check], env);
		break;
	}
	case "typecheck":
		await typecheck(root);
		break;
	case "test:e2e":
		await run("vitest", ["run", "--config", "e2e/vitest.config.ts"], {
			...env,
			FLUENT_CONTENT_MAPPER_E2E_TARGETS: targets.join(","),
		});
		break;
	default:
		throw new Error("Unknown consumer task " + task);
}
