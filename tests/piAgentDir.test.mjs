import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { PI_AGENT_DIR_ENV, readPiAgentDirOverride, resolvePiAgentDir } = loadTsCommonJs("src/main/pi/piAgentDir.ts");

const ENV_KEY = "PI_CODING_AGENT_DIR";

function withEnv(value, run) {
	const previous = process.env[ENV_KEY];
	if (value === undefined) delete process.env[ENV_KEY];
	else process.env[ENV_KEY] = value;
	try {
		return run();
	} finally {
		if (previous === undefined) delete process.env[ENV_KEY];
		else process.env[ENV_KEY] = previous;
	}
}

test("环境变量名与 pi 的 agent 目录覆盖一致", () => {
	assert.equal(PI_AGENT_DIR_ENV, ENV_KEY);
});

test("未设覆盖时落到 <home>/.pi/agent", () => {
	withEnv(undefined, () => {
		assert.equal(resolvePiAgentDir(), join(homedir(), ".pi", "agent"));
		assert.equal(resolvePiAgentDir(homedir()), join(homedir(), ".pi", "agent"));
	});
});

test("本机默认 profile 采纳 PI_CODING_AGENT_DIR", () => {
	withEnv("D:\\PI", () => {
		assert.equal(readPiAgentDirOverride(), "D:\\PI");
		assert.equal(resolvePiAgentDir(), "D:\\PI");
		assert.equal(resolvePiAgentDir(homedir()), "D:\\PI");
		// 尾部分隔符不影响结果
		withEnv("D:\\PI\\", () => assert.equal(resolvePiAgentDir(), "D:\\PI"));
	});
});

test("显式注入的 home 保持隔离：临时目录与 WSL UNC home 都不采纳覆盖", () => {
	const temporary = mkdtempSync(join(tmpdir(), "pideck-agent-dir-"));
	try {
		withEnv("D:\\PI", () => {
			assert.equal(resolvePiAgentDir(temporary), join(temporary, ".pi", "agent"));
			const wslHome = "\\\\wsl.localhost\\Ubuntu\\home\\me";
			assert.equal(resolvePiAgentDir(wslHome), join(wslHome, ".pi", "agent"));
		});
	} finally {
		rmSync(temporary, { recursive: true, force: true });
	}
});

test("~ 展开与空白值回落", () => {
	withEnv("~/pi-profile", () => assert.equal(resolvePiAgentDir(), join(homedir(), "pi-profile")));
	withEnv("   ", () => {
		assert.equal(readPiAgentDirOverride(), null);
		assert.equal(resolvePiAgentDir(), join(homedir(), ".pi", "agent"));
	});
});
