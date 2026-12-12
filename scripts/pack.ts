import { execFile } from "node:child_process";
import { cp, mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

export async function pack(directory: string) {
	const pnpm = process.env.npm_execpath;
	if (!pnpm) throw new Error("Run this package check with pnpm.");
	const archive = path.join(directory, "package.tgz");
	const { stdout, stderr } = await promisify(execFile)(pnpm, ["pack", "--out", archive], {
		env: { ...process.env, FLUENT_CONTENT_MAPPER_PACK_ARCHIVE: archive },
		maxBuffer: 64 * 1024 * 1024,
	});
	process.stdout.write(stdout);
	process.stderr.write(stderr);
	return archive;
}

async function prepare(root: string) {
	const archive = process.env.FLUENT_CONTENT_MAPPER_CI_ARCHIVE ?? (await pack(root));
	const destination = path.join(root, "node_modules/fluent-content-mapper");
	await mkdir(destination, { recursive: true });
	await promisify(execFile)("tar", ["-xf", archive, "-C", destination, "--strip-components=1"]);
	// Give the consumer its own package scope to avoid repository self-references.
	await writeFile(
		path.join(root, "package.json"),
		JSON.stringify({ type: "module", private: true }),
	);
	await cp("e2e/fixtures", path.join(root, "fixtures"), { recursive: true });
}

export async function createConsumer() {
	const directory = await mkdtempDisposable(path.resolve(".e2e-"));
	try {
		await prepare(directory.path);
		return directory;
	} catch (error) {
		await directory.remove();
		throw error;
	}
}
