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

interface License {
	name: string;
	id: string;
	text: string;
	source_path: string | null;
	used_by: { crate: { name: string; version: string } }[];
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
	const { stdout, stderr } = await execFileAsync(
		"cargo-about",
		[
			"generate",
			"--config",
			config,
			"--manifest-path",
			manifest,
			"--target",
			target,
			"--locked",
			"--fail",
			"--format",
			"json",
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
	if (stderr) process.stderr.write(stderr);
	const { licenses } = JSON.parse(stdout) as { licenses: License[] };
	const sections = licenses.map((license) => {
		const crates = license.used_by.map(({ crate }) => `${crate.name} ${crate.version}`);
		if (!license.source_path)
			console.warn(`cargo-about used generic ${license.id} text for: ${crates.join(", ")}`);
		return [
			"=".repeat(70),
			`${license.name} (${license.id})`,
			"Used by:",
			...crates.map((name) => `- ${name}`),
			"",
			license.text,
		].join("\n");
	});
	await mkdir("dist", { recursive: true });
	await writeFile(
		"dist/THIRD_PARTY_LICENSES.txt",
		`Third-party Rust licenses\n\n${sections.join("\n\n")}\n`,
	);
}

if (import.meta.main) await main();
