import { execFileSync } from "node:child_process";

const RAM_DISK_SECTORS = 512 * 2048;

function parseRamDiskMode(value: string | undefined) {
	const normalized = value?.trim();
	if (!normalized) return "auto";
	if (normalized === "1" || normalized === "true") return "required";
	if (normalized === "0" || normalized === "false") return "disabled";
	throw new Error(`Invalid E2E_RAMDISK value "${value}". Expected "0", "1", "false", or "true".`);
}

function exec(file: string, args: readonly string[]) {
	try {
		return execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	} catch (error) {
		if (error instanceof Error && "stderr" in error && typeof error.stderr === "string") {
			const detail = error.stderr.trim();
			if (detail) error.message += `\n${detail}`;
		}
		throw error;
	}
}

function retrySync(operation: () => void, force: () => void) {
	let lastError: unknown;
	for (const delay of [100, 250, 500]) {
		try {
			operation();
			return;
		} catch (error) {
			lastError = error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
		}
	}
	try {
		operation();
	} catch {
		try {
			force();
		} catch (error) {
			throw error ?? lastError;
		}
	}
}

function detach(mountPoint: string | undefined, device: string) {
	if (mountPoint) {
		try {
			retrySync(
				() => exec("diskutil", ["unmount", mountPoint]),
				() => exec("diskutil", ["unmount", "force", mountPoint]),
			);
		} catch {
			// Fall through to hdiutil detach, which can still forcibly tear down the volume.
		}
	}
	retrySync(
		() => exec("hdiutil", ["detach", device]),
		() => exec("hdiutil", ["detach", "-force", device]),
	);
}

/**
 * Create and mount an APFS RAM disk directly onto `mountPoint` on macOS.
 * Returns a `Disposable` that unmounts and detaches the RAM disk on disposal,
 * or `undefined` when disabled or when auto mode falls back to disk.
 */
export function mountRamDisk(mountPoint: string): Disposable | undefined {
	const mode = parseRamDiskMode(process.env.E2E_RAMDISK);
	if (mode === "disabled") return undefined;
	if (process.platform !== "darwin") {
		if (mode === "required") {
			throw new Error(
				`E2E RAM disk is only supported on macOS (current: ${process.platform}).`,
			);
		}
		return undefined;
	}

	let device: string | undefined;
	let mounted = false;
	try {
		const attached = exec("hdiutil", ["attach", "-nomount", `ram://${RAM_DISK_SECTORS}`]);
		device = attached.match(/\/dev\/disk\d+/)?.[0];
		if (!device) throw new Error(`Unexpected hdiutil attach output: ${attached.trim()}`);

		const containerOut = exec("diskutil", ["apfs", "createContainer", device]);
		const container = containerOut.match(/Disk from APFS operation:\s*(disk\S+)/)?.[1];
		if (!container) {
			throw new Error(`Failed to resolve APFS container: ${containerOut.trim()}`);
		}

		const volumeOut = exec("diskutil", [
			"apfs",
			"addVolume",
			container,
			"APFS",
			"fluent-content-mapper-e2e",
			"-nomount",
		]);
		const volume = volumeOut.match(/Disk from APFS operation:\s*(disk\S+)/)?.[1];
		if (!volume) throw new Error(`Failed to resolve APFS volume: ${volumeOut.trim()}`);

		exec("diskutil", ["mount", "nobrowse", "-mountPoint", mountPoint, volume]);
		mounted = true;
		const attachedDevice = device;
		return {
			[Symbol.dispose]() {
				detach(mountPoint, attachedDevice);
			},
		};
	} catch (error) {
		if (device) {
			try {
				detach(mounted ? mountPoint : undefined, device);
			} catch {
				// Preserve the original setup error.
			}
		}
		if (mode === "required") throw error;
		const message = error instanceof Error ? error.message : String(error);
		console.warn(
			`Falling back to disk for E2E directory after RAM disk setup failed: ${message}`,
		);
		return undefined;
	}
}
