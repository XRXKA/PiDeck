import { ipcMain } from "electron";
import { writeFile } from "node:fs/promises";
import { ipcChannels } from "../../shared/ipc";
import type { ProjectFileAccessScope, ProjectFileTarget } from "../../shared/types/project";
import type { AppLogger } from "../logging/AppLogger";
import type { ProjectStore } from "../projects/ProjectStore";
import { createProjectFileReadBoundary, resolveProjectFileReadPath, type ProjectFileReadBoundary } from "../files/projectFileAccess";
import { resolveLocalProjectFileTarget } from "../files/projectFileTarget";

export function registerFilesBinaryWriteIpc(deps: {
	maxBytes: number;
	projectStore: ProjectStore;
	appLogger: Pick<AppLogger, "info">;
	parseFilePathInput: (raw: unknown) => string | ProjectFileTarget;
	remoteTextTarget: (projectId: string) => boolean;
	resolveProjectReadBoundary: (scope: unknown) => Promise<ProjectFileReadBoundary | undefined>;
	resolveReadablePath: (filePath: string, boundary: ProjectFileReadBoundary | undefined) => Promise<string>;
}) {
	const { maxBytes, projectStore, appLogger, parseFilePathInput, remoteTextTarget, resolveProjectReadBoundary, resolveReadablePath } = deps;
	ipcMain.handle(ipcChannels.filesWriteBase64, async (_event, path: unknown, base64: unknown, scope?: unknown) => {
		if (typeof base64 !== "string") throw new Error("Invalid binary content");
		const buffer = Buffer.from(base64, "base64");
		if (buffer.byteLength > maxBytes) {
			throw new Error(`FILE_TOO_LARGE:${buffer.byteLength}:${maxBytes}`);
		}
		const input = parseFilePathInput(path);
		if (typeof input !== "string") {
			if (scope !== undefined) throw new Error("INVALID_PROJECT_FILE_ACCESS_SCOPE");
			if (remoteTextTarget(input.projectId)) throw new Error("UNSUPPORTED_PROJECT_LOCATION");
			const project = projectStore.list().find((entry) => entry.id === input.projectId);
			if (!project?.path) throw new Error("PROJECT_NOT_FOUND");
			const projectBoundary = await createProjectFileReadBoundary(project.path);
			const localPath = resolveLocalProjectFileTarget(project.path, input.relativePath);
			const writablePath = await resolveProjectFileReadPath(projectBoundary, localPath);
			await writeFile(writablePath, buffer);
			void appLogger.info("file", "Project binary file written", { target: input, bytes: buffer.byteLength });
			return;
		}
		const boundary = await resolveProjectReadBoundary(scope as ProjectFileAccessScope | undefined);
		const writablePath = await resolveReadablePath(input, boundary);
		await writeFile(writablePath, buffer);
		void appLogger.info("file", "Binary file written", { path: writablePath, bytes: buffer.byteLength });
	});
}
