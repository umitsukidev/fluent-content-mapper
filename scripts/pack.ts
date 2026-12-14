import { execFile, execFileSync } from "node:child_process";
import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const repoRoot = path.resolve(import.meta.dirname, "..");

export function pack(directory: string) {
	const pnpm = process.env.npm_execpath;
	if (!pnpm) throw new Error("Run this package check with pnpm.");
	const archive = path.join(directory, "package.tgz");
	// Wait for the writer before processing an interrupt so it cannot recreate a disposed directory.
	execFileSync(pnpm, ["pack", "--out", archive], {
		cwd: repoRoot,
		env: { ...process.env, FLUENT_CONTENT_MAPPER_PACK_ARCHIVE: archive },
		stdio: "inherit",
	});
	return archive;
}

export async function prepareConsumer(root: string) {
	const archive = process.env.FLUENT_CONTENT_MAPPER_CI_ARCHIVE ?? pack(root);
	const destination = path.join(root, "node_modules/fluent-content-mapper");
	await mkdir(destination, { recursive: true });
	await promisify(execFile)("tar", ["-xf", archive, "-C", destination, "--strip-components=1"]);
	// Give the consumer its own package scope to avoid repository self-references.
	await writeFile(
		path.join(root, "package.json"),
		JSON.stringify({ type: "module", private: true }),
	);
	await cp(path.join(repoRoot, "e2e/fixtures"), path.join(root, "fixtures"), { recursive: true });
}
