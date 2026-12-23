import { Run, projects, states } from "./orchestrator.mjs";

const $ = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#${name}"/></svg>`;
const seconds = ticks => `${(ticks / 10).toFixed(1)}s`;
const titleCase = state => state[0].toUpperCase() + state.slice(1);
const shortName = job => job.repo.startsWith(job.id + "-") ? job.repo.slice(job.id.length + 1) : job.repo;
const firstInstructions = $("instructions").textContent;

let run = new Run();
run.finish();
let playing = false;
let timer;
let feedback = "";

$("legend").innerHTML = states.map(state =>
	`<li class="${state}">${titleCase(state)}</li>`).join("");

for (const project of projects) {
	$("project").add(new Option(`${project.id} · ${shortName(project)}`, project.id));
	const row = document.createElement("button");
	row.className = "lane job";
	row.id = "job-" + project.id;
	row.innerHTML = `
		<span class="name"><span class="id">${project.id}</span>${shortName(project)}</span>
		<span class="track" aria-hidden="true"></span>
		<span class="state"></span>`;
	row.addEventListener("click", () => selectProject(project.id, true));
	$("jobs").append(row);
}
$("project").value = "03";

function selectProject(id, scroll = false) {
	$("project").value = id;
	feedback = "";
	renderInspector();
	if (scroll) {
		$("project").focus({ preventScroll: true });
		$("inspector-title").closest("section").scrollIntoView({ block: "nearest" });
	}
}

function renderWires() {
	// The 450-unit viewBox contains nine 50-unit lanes.
	$("branches").innerHTML = run.jobs.map((job, i) => {
		const y = 25 + i * 50;
		return `<path d="M0 225 C55 225 38 ${y} 100 ${y}"/>`;
	}).join("");
	$("joins").innerHTML = run.jobs.map((job, i) => {
		const y = 25 + i * 50;
		const state = run.reviews.has(job.id) ? "failed" : job.state;
		return `<path class="${state}" d="M0 ${y} C62 ${y} 45 225 100 225"/>`;
	}).join("");
	$("gauge").innerHTML = run.jobs.map((job, i) => {
		const fill = i < run.count ? "filled" : "";
		return `<circle class="${fill}" cx="50" cy="50" r="45" pathLength="360"
			stroke-dasharray="26 334" transform="rotate(${-83 + 40 * i} 50 50)"/>`;
	}).join("");
	$("count").textContent = run.count;
	$("gate").className = run.gate.toLowerCase();
	$("gate").textContent = run.gate === "REVIEW" ? "REVIEW" : titleCase(run.gate.toLowerCase());
}

function drawAttempts(job) {
	const position = ticks => (ticks / run.end) * 100;
	const span = (from, to) => `left:${position(from)}%;width:${position(to - from)}%`;
	let html = "";
	for (const [index, attempt] of job.attempts.entries()) {
		if (index > 0) {
			const gap = span(job.attempts[index - 1].at(-1).at, attempt[0].at);
			html += `<span class="gap" style="${gap}"><span>${icon("retry")}Retry</span></span>`;
		}
		for (const [i, event] of attempt.entries()) {
			const { at, state } = event;
			if (state === "verified" || state === "failed") {
				html += `<span class="endpoint ${state}" style="left:${position(at)}%">${icon(state === "verified" ? "check" : "cross")}</span>`;
			} else {
				const until = attempt[i + 1]?.at ?? run.time;
				html += `<span class="bar ${state}" style="${span(at, until)}"></span>`;
			}
		}
	}
	if (job.state === "failed") {
		html += `<span class="reason" style="left:${position(job.attempts[0].at(-1).at)}%">Build timeout</span>`;
	}
	return html;
}

function renderTimeline() {
	$("timer").textContent = seconds(run.time);
	const retries = run.jobs.reduce((n, job) => n + job.attempts.length - 1, 0);
	$("retries").textContent = retries === 1 ? "1 retry" : `${retries} retries`;
	const divisions = run.end / 20;
	$("jobs").style.setProperty("--unit", `${100 / divisions}%`);
	$("scale").innerHTML = Array.from({ length: divisions + 1 }, (_, i) =>
		`<span style="left:${i * 100 / divisions}%">${i * 2}s</span>`).join("");
	for (const job of run.jobs) {
		const row = $("job-" + job.id);
		const state = job.state;
		row.dataset.state = state;
		row.querySelector(".track").innerHTML = drawAttempts(job);
		const label = row.querySelector(".state");
		label.className = "state " + state;
		label.textContent = titleCase(state);
		const history = job.attempts.map((attempt, i) =>
			`Attempt ${i + 1} · ` + attempt.map(e => `${e.state} ${seconds(e.at)}`).join(" → ")
		).join("\n");
		row.title = `${job.repo}\n${history}\nSelect to inspect receipt`;
		row.setAttribute("aria-label", `Inspect job ${job.id} ${job.repo}, ${state}. ${history}`);
	}
	renderWires();
	const pending = [...run.reviews.keys()];
	$("review-alert").hidden = !pending.length;
	$("review-alert").innerHTML = pending.length
		? `${icon("conflict")} Closure blocked. Review conflicting receipts for ` +
			pending.map(id => `<button data-id="${id}">Job ${id}</button>`).join("") : "";
	const summary = `${run.count} of ${run.jobs.length} verified. Fan-in ${run.gate}.`;
	if ($("summary").textContent !== summary) $("summary").textContent = summary;
}

function renderInspector() {
	const id = $("project").value;
	const job = run.jobs.find(item => item.id === id);
	const receipt = run.receipts.get(id);
	const conflicts = run.reviews.get(id);
	const fields = [
		["Project ID", id], ["Repository", job.repo], ["Revision", receipt?.revision ?? "—"],
		["Attempt", receipt?.attempt ?? job.attempts.length],
	];
	$("receipt").innerHTML = fields.map(([label, value]) =>
		`<div><dt>${label}</dt><dd>${value}</dd></div>`).join("");
	let message = feedback;
	if (!receipt) message = `${titleCase(job.state)} · A receipt requires verification.`;
	if (conflicts) message = `REVIEW · Incoming revision ${conflicts[0].revision} conflicts with ${receipt.revision}.`;
	$("receipt-feedback").textContent = message;
	$("receipt-feedback").className = conflicts ? "warning" : receipt ? "" : "waiting";
	$("duplicate").disabled = !receipt;
	$("conflict-btn").disabled = !receipt;
	$("conflict-btn").hidden = !!conflicts;
	$("resolve").hidden = !conflicts;
}

function eventList(events) {
	return events.map(event => `<li class="${event.kind}">
		<time>${seconds(event.at)}</time><span>${event.message}</span>
	</li>`).join("");
}

function instructions() {
	if (run.reviews.size) return "Resolve each conflict in the receipt inspector before fan-in can close.";
	if (run.gate === "CLOSED") return "All nine jobs verified. Replay a receipt or inject a conflict to test fan-in.";
	if (!run.active) return firstInstructions;
	if (run.receipts.size === 8 && !run.failed) return "Only job 06 is retrying. The other eight receipts stay in place.";
	return "Watch the nine jobs overlap, or step through one timestamp at a time.";
}

function render() {
	$("instructions").textContent = instructions();
	const playback = $("playback");
	const action = $("action");
	playback.innerHTML = run.active
		? playing ? icon("pause") + "Pause" : icon("play") + "Resume"
		: icon("play") + "Replay run";
	action.hidden = !run.active && !run.failed;
	playback.classList.toggle("primary", action.hidden);
	action.innerHTML = run.active
		? icon("step") + "Next step"
		: icon("retry") + `Retry job ${run.failed?.id ?? ""}`;
	renderTimeline();
	renderInspector();
	$("events").innerHTML = eventList(run.events.slice(-5).reverse());
	if ($("history").open) $("all-events").innerHTML = eventList([...run.events].reverse());
}

function pause() {
	clearInterval(timer);
	playing = false;
}

function play() {
	playing = true;
	// Play at 2x. The wall clock never determines order or final state.
	timer = setInterval(() => {
		const before = run.events.length;
		run.advanceTo(run.time + 1);
		if (!run.active) pause();
		if (run.events.length !== before) {
			render();
		} else {
			// Between events, only the unfinished bars and the clock move.
			$("timer").textContent = seconds(run.time);
			for (const bar of document.querySelectorAll(".track .bar:last-child")) {
				bar.style.width = (100 * run.time / run.end - parseFloat(bar.style.left)) + "%";
			}
		}
	}, 50);
}

$("playback").onclick = () => {
	if (playing) pause();
	else {
		if (!run.active) {
			run = new Run();
			feedback = "";
		}
		play();
	}
	render();
};

$("action").onclick = () => {
	if (run.active) {
		pause();
		run.step();
	} else if (run.retryFailed()) {
		feedback = "";
		play();
	}
	render();
};
$("project").onchange = event => selectProject(event.target.value);
$("review-alert").onclick = event => {
	if (event.target.dataset.id) selectProject(event.target.dataset.id, true);
};
$("duplicate").onclick = () => {
	const receipt = run.receipts.get($("project").value);
	if (run.receive({ ...receipt }) === "duplicate") {
		feedback = `Duplicate ignored. Job ${receipt.projectId} still has one receipt.`;
	}
	render();
};
$("conflict-btn").onclick = () => {
	const receipt = run.receipts.get($("project").value);
	run.receive({ ...receipt, revision: "fa17ed0" });
	feedback = "";
	render();
	$("resolve").focus();
};
$("resolve").onclick = () => {
	run.keepOriginal($("project").value);
	feedback = "Original receipt kept. Conflict resolved.";
	render();
	$("conflict-btn").focus();
};
$("help").onclick = () => $("guide").showModal();
$("view-all").onclick = () => {
	$("all-events").innerHTML = eventList([...run.events].reverse());
	$("history").showModal();
	$("all-events").scrollTop = 0;
};
for (const button of document.querySelectorAll(".close")) {
	button.onclick = () => button.closest("dialog").close();
}
render();
