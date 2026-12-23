import test from "node:test";
import assert from "node:assert/strict";
import { Run } from "../orchestrator.mjs";

function initialRun() {
	const run = new Run();
	run.finish();
	return run;
}

test("all nine jobs overlap and jobs tied on a tick advance together", () => {
	const run = new Run();
	assert.equal(run.jobs.length, 9);
	assert.ok(run.jobs.every(job => job.state === "queued"));
	run.step();
	assert.equal(run.time, 3);
	assert.equal(run.jobs.filter(job => job.state === "running").length, 1);
	run.step();
	assert.equal(run.time, 4);
	assert.equal(run.jobs.filter(job => job.state === "running").length, 3);
	run.advanceTo(9);
	assert.ok(run.jobs.every(job => job.state === "running"));
	assert.equal(run.count, 0);
	assert.equal(run.gate, "PENDING");
});

test("built and published jobs do not count, even with a premature receipt", () => {
	const run = new Run();
	const job = run.jobs.find(item => item.id === "03");
	const early = {
		projectId: job.id, repo: job.repo, revision: job.revision, attempt: 1, state: "verified",
	};
	for (const [at, state] of [[31, "built"], [46, "published"]]) {
		run.advanceTo(at);
		assert.equal(job.state, state);
		assert.equal(run.receive({ ...early, state }), "rejected");
		assert.equal(run.receive(early), "rejected");
		assert.equal(run.count, 0);
	}
	run.advanceTo(63);
	assert.equal(job.state, "verified");
	assert.equal(run.count, 1);
	assert.deepEqual(run.receipts.get("03"), early);
});

test("one retry preserves the eight successful attempt histories and receipts", () => {
	const run = initialRun();
	const failed = run.failed;
	assert.equal(failed.id, "06");
	assert.equal(run.time, 120);
	assert.equal(run.count, 8);
	assert.equal(run.gate, "BLOCKED");
	assert.equal(run.receipts.has("06"), false);
	const successes = run.jobs.filter(job => job.state === "verified");
	assert.equal(successes.length, 8);
	const before = structuredClone(successes);
	const receipts = new Map(run.receipts);
	assert.equal(run.retryFailed(), true);
	assert.equal(run.retryFailed(), false);
	assert.equal(failed.state, "queued");
	assert.equal(run.gate, "PENDING");
	while (run.active) {
		assert.equal(run.count, 8);
		run.step();
		assert.deepEqual(successes, before);
		for (const [id, original] of receipts) assert.equal(run.receipts.get(id), original);
	}
	assert.equal(run.retryFailed(), false);
	assert.deepEqual(failed.attempts.map(attempt => attempt.map(e => e.state)), [
		["queued", "running", "failed"],
		["queued", "running", "built", "published", "verified"],
	]);
	assert.equal(run.receipts.get("06").attempt, 2);
	assert.equal(run.time, 160);
	assert.equal(run.count, 9);
	assert.equal(run.gate, "CLOSED");
});

test("the stable ID resolves project 03 without inferring a repository prefix", () => {
	const run = initialRun();
	const original = run.receipts.get("03");
	assert.equal(original.repo, "cipher-kit");
	for (const projectId of [undefined, "cipher-kit", "3", "10"]) {
		assert.equal(run.receive({ ...original, projectId }), "rejected");
	}
	const other = run.receipts.get("02");
	assert.equal(run.receive({ ...original, projectId: "02" }), "review");
	assert.deepEqual([...run.reviews.keys()], ["02"]);
	assert.equal(run.receipts.get("02"), other);
	assert.equal(run.receipts.get("03"), original);
	assert.equal(run.count, 8);
});

test("replaying identical values, including reordered fields, is idempotent", () => {
	const run = initialRun();
	const original = run.receipts.get("03");
	const copy = Object.fromEntries(Object.entries(original).reverse());
	for (let n = 0; n < 3; n++) assert.equal(run.receive(copy), "duplicate");
	assert.equal(run.receipts.get("03"), original);
	assert.equal(run.count, 8);
	assert.equal(run.gate, "BLOCKED");
	assert.equal(run.reviews.size, 0);
});

test("a conflicting receipt survives retry and blocks closure at 9/9", () => {
	const run = initialRun();
	const original = run.receipts.get("03");
	const conflict = { ...original, revision: "fa17ed0" };
	assert.equal(run.receive(conflict), "review");
	assert.equal(run.receive({ ...conflict }), "duplicate");
	assert.equal(run.receive({ ...original }), "duplicate");
	assert.equal(run.gate, "REVIEW");
	run.retryFailed();
	run.finish();
	assert.equal(run.count, 9);
	assert.equal(run.gate, "REVIEW");
	assert.equal(run.receipts.get("03"), original);
	assert.deepEqual(run.reviews.get("03"), [conflict]);
	assert.equal(run.keepOriginal("03"), true);
	assert.equal(run.gate, "CLOSED");
	assert.equal(run.receipts.get("03"), original);
});

test("late disputes reopen the gate and require independent decisions", () => {
	const run = initialRun();
	run.retryFailed();
	run.finish();
	assert.equal(run.gate, "CLOSED");
	const incoming = { ...run.receipts.get("06"), attempt: 1 };
	run.receive(incoming);
	incoming.attempt = 4;
	assert.equal(run.reviews.get("06")[0].attempt, 1);
	run.receive({ ...run.receipts.get("03"), repo: "03-cipher-kit" });
	run.receive({ ...run.receipts.get("03"), state: "built" });
	assert.equal(run.reviews.get("03").length, 2);
	assert.equal(run.receipts.get("03").state, "verified");
	assert.equal(run.gate, "REVIEW");
	run.keepOriginal("03");
	assert.equal(run.gate, "REVIEW");
	run.keepOriginal("06");
	assert.equal(run.gate, "CLOSED");
	assert.equal(run.count, 9);
});

test("one-tick playback, event stepping and finishing produce identical runs", () => {
	const stepped = new Run();
	const played = new Run();
	const fast = new Run();
	for (let attempt = 1; attempt <= 2; attempt++) {
		while (stepped.active) stepped.step();
		while (played.active) played.advanceTo(played.time + 1);
		fast.finish();
		assert.deepEqual(stepped, fast);
		assert.deepEqual(played, fast);
		if (attempt === 1) for (const run of [stepped, played, fast]) run.retryFailed();
	}
});
