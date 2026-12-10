import { execFile } from "node:child_process";
import { mkdtempDisposable, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

interface CargoPackage {
	license: string | null;
}

export function licenseRequirements(packages: CargoPackage[]): string[] {
	const requirements = new Set<string>();
	for (const { license } of packages) {
		if (!license) continue;
		for (const match of license.matchAll(
			/[A-Za-z0-9][A-Za-z0-9.+:-]*(?:\s+WITH\s+[A-Za-z0-9][A-Za-z0-9.+-]*)?/g,
		)) {
			const requirement = match[0].replace(/\s+/g, " ");
			if (requirement !== "AND" && requirement !== "OR") requirements.add(requirement);
		}
	}
	return [...requirements].sort();
}

const execFileAsync = promisify(execFile);
const manifest = "src/rust/Cargo.toml";
const target = "wasm32-unknown-unknown";

async function main(): Promise<void> {
	const { stdout: metadata } = await execFileAsync(
		"cargo",
		[
			"metadata",
			"--locked",
			"--filter-platform",
			target,
			"--format-version",
			"1",
			"--manifest-path",
			manifest,
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
	const packages = (JSON.parse(metadata) as { packages: { license: string | null }[] }).packages;
	await using temporary = await mkdtempDisposable(path.join(tmpdir(), "rust-licenses-"));
	const config = path.join(temporary.path, "about.toml");
	await writeFile(
		config,
		`accepted = ${JSON.stringify(licenseRequirements(packages))}\n${await readFile("about.toml", "utf8")}`,
	);
	await mkdir("dist", { recursive: true });
	const { stderr } = await execFileAsync(
		"cargo-about",
		[
			"-L",
			"debug",
			"generate",
			"--config",
			config,
			"--manifest-path",
			manifest,
			"--target",
			target,
			"--locked",
			"--fail",
			"--output-file",
			"dist/THIRD_PARTY_LICENSES.txt",
			"scripts/assets/rust-licenses.hbs",
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
	if (stderr) process.stderr.write(stderr);
}

if (import.meta.main) await main();
