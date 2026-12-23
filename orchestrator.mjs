// The clock uses integer tenths of a simulated second. All times are synthetic.
// Each plan lists running, built, published and verified times. The failed
// attempt has only running and failed times.
export const projects = [
	{ id: "01", repo: "01-atlas-api",   revision: "e1a723d", plan: [4, 38, 57,  78] },
	{ id: "02", repo: "02-beacon-web",  revision: "982f65a", plan: [7, 53, 79, 101] },
	{ id: "03", repo: "cipher-kit",     revision: "b74d20e", plan: [3, 31, 46,  63] },
	{ id: "04", repo: "04-delta-sync",  revision: "de3681c", plan: [8, 61, 91, 120] },
	{ id: "05", repo: "05-ember-ui",    revision: "45ffa27", plan: [5, 43, 65,  86] },
	{ id: "06", repo: "06-flux-worker", revision: "c17da58", plan: [6, 52], retry: [2, 19, 30, 40] },
	{ id: "07", repo: "07-glide-auth",  revision: "19b338a", plan: [9, 58, 83, 109] },
	{ id: "08", repo: "08-helix-db",    revision: "a0d5c86", plan: [4, 34, 49,  71] },
	{ id: "09", repo: "09-ion-cache",   revision: "84a2baf", plan: [6, 47, 73,  95] },
];

export const states = ["queued", "running", "built", "published", "verified", "failed"];
const receiptFields = ["projectId", "repo", "revision", "state", "attempt"];

function identical(left, right) {
	return receiptFields.every(key => left[key] === right[key]);
}

export class Run {
	constructor() {
		this.time = 0;
		this.jobs = projects.map(project => ({ ...project, attempts: [] }));
		this.receipts = new Map();
		this.reviews = new Map();
		this.events = [];
		this.queue = [];
		for (const job of this.jobs) this.schedule(job, job.plan);
		this.log("Fan-out started · 9 jobs queued");
	}

	get count() { return this.receipts.size; }
	get active() { return this.queue.length > 0; }
	get end() { return this.queue.at(-1)?.at ?? this.time; }
	get failed() { return this.jobs.find(job => job.state === "failed"); }

	get gate() {
		if (this.reviews.size) return "REVIEW";
		if (this.count === this.jobs.length) return "CLOSED";
		return this.active ? "PENDING" : "BLOCKED";
	}

	log(message, kind = "info") {
		this.events.push({ at: this.time, message, kind });
	}

	schedule(job, times) {
		const path = times.length === 2
			? ["running", "failed"] : ["running", "built", "published", "verified"];
		job.attempts.push([{ state: "queued", at: this.time }]);
		job.state = "queued";
		times.forEach((offset, i) => {
			this.queue.push({ job, state: path[i], at: this.time + offset });
		});
		this.queue.sort((a, b) => a.at - b.at);
	}

	// Advance all lanes on the same clock, including ties on a single tick.
	advanceTo(target) {
		if (!Number.isInteger(target) || target <= this.time || !this.active) return;
		const limit = Math.min(target, this.end);
		while (this.active && this.queue[0].at <= limit) {
			const { job, state, at } = this.queue.shift();
			this.time = at;
			job.state = state;
			job.attempts.at(-1).push({ state, at });
			if (state === "verified") {
				this.receive({
					projectId: job.id, repo: job.repo, revision: job.revision,
					state, attempt: job.attempts.length,
				});
			} else if (state === "failed") {
				this.log(`Job ${job.id} failed · Build timed out`, "error");
			} else {
				this.log(`Job ${job.id} · ${state}`);
			}
		}
		this.time = limit;
		if (!this.active) this.reportGate();
	}

	step() { if (this.active) this.advanceTo(this.queue[0].at); }
	finish() { this.advanceTo(this.end); }

	retryFailed() {
		const job = this.failed;
		if (this.active || !job) return false;
		this.schedule(job, job.retry);
		this.log(`Retrying job ${job.id} · ${this.count} verified jobs preserved`);
		return true;
	}

	// Only the ID selects a job. All receipt fields are primitive values.
	receive(receipt) {
		const job = this.jobs.find(item => item.id === receipt?.projectId);
		if (!job || typeof receipt.repo !== "string" || !receipt.repo ||
				typeof receipt.revision !== "string" || !receipt.revision ||
				!Number.isInteger(receipt.attempt) || receipt.attempt < 1 ||
				!states.includes(receipt.state) || job.state !== "verified") return "rejected";

		const original = this.receipts.get(job.id);
		if (original && identical(original, receipt)) {
			this.log(`Job ${job.id} · Duplicate ignored · ${this.count}/${this.jobs.length} verified`);
			return "duplicate";
		}
		const snapshot = Object.freeze({ ...receipt });
		if (original) {
			const conflicts = this.reviews.get(job.id) ?? [];
			if (conflicts.some(entry => identical(entry, receipt))) return "duplicate";
			this.reviews.set(job.id, [...conflicts, snapshot]);
			this.log(`Job ${job.id} · Receipt conflict · REVIEW required`, "error");
			return "review";
		}
		if (receipt.state !== "verified" || job.repo !== receipt.repo || job.revision !== receipt.revision ||
				job.attempts.length !== receipt.attempt) return "rejected";
		this.receipts.set(job.id, snapshot);
		this.log(`Job ${job.id} verified · Receipt accepted`, "success");
		return "accepted";
	}

	keepOriginal(id) {
		if (!this.reviews.delete(id)) return false;
		this.log(`Job ${id} · Original receipt retained`, "success");
		this.reportGate();
		return true;
	}

	reportGate() {
		const kind = { CLOSED: "success", BLOCKED: "error", REVIEW: "error" }[this.gate];
		this.log(`Fan-in ${this.gate.toLowerCase()} · ${this.count}/${this.jobs.length} verified`, kind);
	}
}
