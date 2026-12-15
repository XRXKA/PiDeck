import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { BeyondCompareDiffInput } from "../../shared/types/projectFiles";

const execFileAsync = promisify(execFile);

export const BEYOND_COMPARE_NOT_FOUND_CODE = "BEYOND_COMPARE_NOT_FOUND";

const WINDOWS_PROGRAM_FILES = [process.env.LOCALAPPDATA, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter((value): value is string => Boolean(value));

function defaultBeyondCompareCandidates(platform: NodeJS.Platform): { commands: string[]; paths: string[] } {
	if (platform === "win32") {
		return {
			commands: ["BCompare.exe", "bcomp.exe", "BComp.com"],
			paths: [
				...WINDOWS_PROGRAM_FILES.flatMap((root) => [join(root, "Beyond Compare 5", "BCompare.exe"), join(root, "Beyond Compare 4", "BCompare.exe"), join(root, "Beyond Compare 3", "BCompare.exe"), join(root, "Programs", "Beyond Compare 5", "BCompare.exe"), join(root, "Programs", "Beyond Compare 4", "BCompare.exe")]),
			],
		};
	}
	if (platform === "darwin") {
		return {
			commands: ["bcomp"],
			paths: ["/Applications/Beyond Compare.app/Contents/MacOS/bcomp", "/usr/local/bin/bcomp", "/opt/homebrew/bin/bcomp"],
		};
	}
	return {
		commands: ["bcompare"],
		paths: ["/usr/bin/bcompare", "/usr/local/bin/bcompare"],
	};
}

async function isExistingFile(filePath: string): Promise<boolean> {
	try {
		await access(filePath);
		const info = await stat(filePath);
		return info.isFile();
	} catch {
		return false;
	}
}

async function findInPath(commands: readonly string[]): Promise<string | null> {
	const pathEntries = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
	for (const dir of pathEntries) {
		for (const command of commands) {
			const candidate = join(dir, command);
			if (await isExistingFile(candidate)) return candidate;
		}
	}
	return null;
}

async function findViaWindowsRegistry(): Promise<string | null> {
	if (process.platform !== "win32") return null;
	const registryKeys = [
		"HKCU\\SOFTWARE\\Scooter Software\\Beyond Compare 5",
		"HKLM\\SOFTWARE\\Scooter Software\\Beyond Compare 5",
		"HKCU\\SOFTWARE\\Scooter Software\\Beyond Compare 4",
		"HKLM\\SOFTWARE\\Scooter Software\\Beyond Compare 4",
		"HKLM\\SOFTWARE\\WOW6432Node\\Scooter Software\\Beyond Compare 4",
		"HKCU\\SOFTWARE\\Scooter Software\\Beyond Compare 3",
		"HKLM\\SOFTWARE\\Scooter Software\\Beyond Compare 3",
	];
	for (const key of registryKeys) {
		try {
			const { stdout } = await execFileAsync("reg.exe", ["query", key, "/v", "ExePath"], { timeout: 1500, windowsHide: true });
			const match = /ExePath\s+REG_SZ\s+(.+)/i.exec(stdout);
			const exePath = match?.[1]?.trim();
			if (exePath && (await isExistingFile(exePath))) return exePath;
		} catch {
			// 注册表项不存在时继续尝试下一条
		}
	}
	return null;
}

export async function findBeyondCompareExecutable(options?: { platform?: NodeJS.Platform; checkFile?: (filePath: string) => Promise<boolean>; lookupRegistry?: () => Promise<string | null> }): Promise<string | null> {
	const platform = options?.platform ?? process.platform;
	const checkFile = options?.checkFile ?? isExistingFile;
	const { commands, paths } = defaultBeyondCompareCandidates(platform);

	for (const candidate of paths) {
		if (await checkFile(candidate)) return candidate;
	}
	const inPath = options?.checkFile ? null : await findInPath(commands);
	if (inPath) return inPath;
	if (platform === "win32") {
		return (options?.lookupRegistry ?? findViaWindowsRegistry)();
	}
	return null;
}

function sanitizeLeafName(fileName: string): string {
	const base = basename(fileName || "diff.txt").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
	return base || "diff.txt";
}

export async function openDiffInBeyondCompare(
	input: BeyondCompareDiffInput,
	deps?: {
		findExecutable?: () => Promise<string | null>;
		launch?: (exe: string, args: string[]) => void;
		tempRoot?: string;
		checkFile?: (filePath: string) => Promise<boolean>;
	},
): Promise<void> {
	const executable = await (deps?.findExecutable ?? findBeyondCompareExecutable)();
	if (!executable) {
		throw new Error(BEYOND_COMPARE_NOT_FOUND_CODE);
	}

	const sessionDir = join(deps?.tempRoot ?? tmpdir(), "pideck-bcomp", randomUUID());
	const leftDir = join(sessionDir, "original");
	const leaf = sanitizeLeafName(input.fileName);
	await mkdir(leftDir, { recursive: true });
	const leftPath = join(leftDir, leaf);
	await writeFile(leftPath, input.originalContent, "utf8");

	const checkFile = deps?.checkFile ?? isExistingFile;
	let rightPath = "";
	if (input.localRightPath && isAbsolute(input.localRightPath) && (await checkFile(input.localRightPath))) {
		rightPath = input.localRightPath;
	} else {
		const rightDir = join(sessionDir, "modified");
		await mkdir(rightDir, { recursive: true });
		rightPath = join(rightDir, leaf);
		await writeFile(rightPath, input.modifiedContent, "utf8");
	}

	if (deps?.launch) {
		deps.launch(executable, [leftPath, rightPath]);
		return;
	}

	const child = spawn(executable, [leftPath, rightPath], {
		detached: true,
		stdio: "ignore",
		windowsHide: false,
	});
	child.unref();
}
