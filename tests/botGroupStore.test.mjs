import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { BotGroupStore } = loadTsCommonJs("src/main/botGroups/BotGroupStore.ts");

async function withTempFile(run) {
	const dir = await mkdtemp(join(tmpdir(), "pideck-bot-groups-"));
	try {
		await run(join(dir, "bot-groups.json"));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

test("BotGroupStore persists groups and plans, recovers from corrupt JSON, and migrates idempotently", async () => {
	await withTempFile(async (filePath) => {
		await writeFile(filePath, "{broken", "utf8");
		const store = new BotGroupStore(filePath);
		const empty = await store.load();
		assert.equal(empty.groups.length, 0);
		assert.equal(empty.migratedFromLocal, false);

		const group = {
			id: "g1",
			name: "研发组",
			description: "开发与测试",
			memberAgentIds: ["dev", "qa"],
			coordinatorAgentId: "dev",
			maxAutoRounds: 12,
			createdAt: 10,
			updatedAt: 10,
		};
		const plan = {
			id: "p1",
			groupId: "g1",
			title: "版本计划",
			status: "running",
			steps: [{ id: "s1", title: "编码", ownerAgentId: "dev", dependsOn: [], sessionId: "sess-1", projectId: "proj-1", worktreeBranch: "bot/g1/s1", status: "running" }],
			autoRoundCount: 1,
			maxAutoRounds: 12,
			autoHandoff: true,
			sequence: 2,
			stoppedThroughSequence: 1,
			handedOffKeys: ["2:lead:dev"],
			updatedAt: 20,
		};

		const migrated = await store.migrate({ groups: [group], plans: { g1: plan } });
		assert.equal(migrated.migratedFromLocal, true);
		assert.equal(migrated.groups.length, 1);
		assert.equal(migrated.plans.g1.steps[0].sessionId, "sess-1");
		assert.equal(migrated.plans.g1.steps[0].worktreeBranch, "bot/g1/s1");

		// 幂等：再次 migrate 不得覆盖现有数据
		const secondMigrate = await store.migrate({ groups: [{ ...group, name: "被覆盖" }], plans: {} });
		assert.equal(secondMigrate.groups[0].name, "研发组");

		const reloaded = await new BotGroupStore(filePath).load();
		assert.equal(reloaded.groups[0].name, "研发组");
		assert.equal(reloaded.plans.g1.autoHandoff, true);

		const afterDelete = await store.deleteGroup("g1");
		assert.equal(afterDelete.groups.length, 0);
		assert.equal(afterDelete.plans.g1, undefined);
	});
});
