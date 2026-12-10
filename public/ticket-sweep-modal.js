// public/ticket-sweep-modal.js — popup for the background ticket sweep (preview, then apply)

const SWEEP_POLL_MS = 2000;

function sweepLink(url, label) {
  const text = escapeHtml(label);
  return url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
}

function renderSweepMove(move) {
  const prs = Array.isArray(move.prs) && move.prs.length ? move.prs : move.pr ? [move.pr] : [];
  const pr = prs
    .filter((p) => p?.url)
    .map((p) => ` <span class="sweep-pr">${sweepLink(p.url, `#${p.number ?? "PR"}`)}</span>`)
    .join("");
  const note = move.note ? `<span class="sweep-move-note">${escapeHtml(move.note)}</span>` : "";
  return `
    <label class="sweep-move">
      <input type="checkbox" checked data-key="${escapeHtml(move.key)}" data-to="${escapeHtml(move.to)}">
      <span class="sweep-move-main">
        <strong>${sweepLink(move.url, move.key)}</strong> ${escapeHtml(move.summary || "")}${pr}
        <span class="sweep-move-status">${escapeHtml(move.from || "?")} &rarr; ${escapeHtml(move.to)}</span>
        ${note}
      </span>
    </label>`;
}

function renderSweepNotes(preview) {
  const sections = [];
  if (preview.blocked.length) {
    sections.push(["Needs acceptance guidance", preview.blocked.map((b) => `<li><strong>${sweepLink(b.url, b.key)}</strong> ${escapeHtml(b.summary || "")} ${escapeHtml(b.note || "")}</li>`)]);
  }
  if (preview.mismatches.length) {
    sections.push(["Needs a look", preview.mismatches.map((m) => `<li><strong>${escapeHtml(m.key)}</strong> ${escapeHtml(m.note || "")}</li>`)]);
  }
  if (preview.parentWarnings.length) {
    sections.push(["Subtasks behind", preview.parentWarnings.map((p) => {
      const behind = (p.behind || []).map((b) => `${escapeHtml(b.key)} (${escapeHtml(b.status || "?")})`).join(", ");
      return `<li><strong>${escapeHtml(p.key)}</strong> ${behind}</li>`;
    })]);
  }
  if (preview.unmatchedPrs.length) {
    sections.push(["PRs with no ticket key", preview.unmatchedPrs.map((p) => `<li>${sweepLink(p.url, p.title || p.url)}</li>`)]);
  }
  return sections
    .map(([title, items]) => `<h4 class="sweep-heading">${title}</h4><ul class="sweep-notes">${items.join("")}</ul>`)
    .join("");
}

function renderSweepActions(buttons) {
  const html = buttons
    .map(([action, label, primary]) => `<button class="btn${primary ? " primary" : ""}" type="button" data-action="${action}">${label}</button>`)
    .join("");
  return `<div class="sweep-actions">${html}</div>`;
}

function renderSweepProgress(text) {
  return `<div class="sweep-progress" role="status"><span class="sweep-spinner" aria-hidden="true"></span><p class="sweep-status">${text}</p></div>${renderSweepActions([["close", "Close"]])}`;
}

function renderTicketSweepJob(job) {
  if (!job || job.phase === "previewing") {
    return renderSweepProgress("Checking your tickets against your PRs. This takes a minute or two and runs in the background. You can close this; it reopens when the sweep is done.");
  }
  if (job.phase === "applying") {
    return renderSweepProgress(`Moving ${job.moves.length} ticket${job.moves.length === 1 ? "" : "s"}…`);
  }
  if (job.phase === "error") {
    const retry = job.failedDuring === "apply" ? [] : [["retry", "Try again", true]];
    return `<p class="sweep-error">The ${job.failedDuring || "sweep"} failed: ${escapeHtml(job.error || "unknown error")}</p>${renderSweepActions([["dismiss", "Close"], ...retry])}`;
  }
  if (job.phase === "applied") {
    const rows = job.results
      .map((r) => `<li class="${r.ok ? "sweep-ok" : "sweep-fail"}"><strong>${escapeHtml(r.key)}</strong> ${r.ok ? `moved to ${escapeHtml(r.to || "")}` : `not moved: ${escapeHtml(r.error || "failed")}`}</li>`)
      .join("");
    return `<ul class="sweep-notes">${rows}</ul>${renderSweepActions([["dismiss", "Done", true]])}`;
  }
  const { preview } = job;
  const notes = renderSweepNotes(preview);
  if (preview.moves.length === 0) {
    return `<p class="sweep-status">Nothing needs to move.</p>${notes}${renderSweepActions([["dismiss", "Close", true]])}`;
  }
  return `
    <p class="sweep-status">${preview.moves.length} ticket${preview.moves.length === 1 ? "" : "s"} can move. Nothing has changed in Jira yet.</p>
    <div class="sweep-moves">${preview.moves.map(renderSweepMove).join("")}</div>
    ${notes}
    ${renderSweepActions([["dismiss", "Cancel"], ["apply", `Apply ${preview.moves.length}`, true]])}`;
}

let ticketSweepModalOpen = false;

async function startTicketSweepQuietly() {
  const result = await fetch("/api/ticket-sweep/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }).then((r) => r.json());
  if (!result.ok) {
    showToast(result.error || "Could not start the sweep");
    return;
  }
  showToast("Ticket sweep started. The results open here when it finishes.", 4000);
  trackTicketSweep();
}

async function openTicketSweepModal({ showExisting = false, quietStart = false } = {}) {
  if (ticketSweepModalOpen) return;
  if (quietStart) {
    let existing = null;
    try {
      existing = (await (await fetch("/api/ticket-sweep")).json()).job;
    } catch { /* treat as no existing job */ }
    const inFlightOrReviewable = existing && ["previewing", "applying", "preview"].includes(existing.phase);
    if (!inFlightOrReviewable) return startTicketSweepQuietly();
  }
  ticketSweepModalOpen = true;
  const panel = document.createElement("div");
  panel.className = "modal-panel sweep-panel";
  panel.innerHTML = `
    <div class="modal-header">
      <span class="modal-title">Sweep tickets</span>
      <button class="modal-close" type="button" aria-label="Close">&times;</button>
    </div>
    <div class="modal-body"></div>
  `;
  const body = panel.querySelector(".modal-body");
  let close = null;
  let timer = null;
  let closed = false;

  const closeModal = () => {
    closed = true;
    clearTimeout(timer);
    close?.();
  };
  panel.querySelector(".modal-close").addEventListener("click", closeModal);

  const getJob = async () => (await (await fetch("/api/ticket-sweep")).json()).job;
  const post = (path, payload) =>
    fetch(`/api/ticket-sweep/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    }).then((r) => r.json());

  const show = (job) => {
    body.innerHTML = renderTicketSweepJob(job);
    updateApplyCount();
  };

  const updateApplyCount = () => {
    const apply = body.querySelector('[data-action="apply"]');
    if (!apply) return;
    const n = body.querySelectorAll(".sweep-move input:checked").length;
    apply.textContent = `Apply ${n}`;
    apply.disabled = n === 0;
  };

  const refresh = async () => {
    if (closed) return;
    let job;
    try {
      job = await getJob();
    } catch (e) {
      show({ phase: "error", failedDuring: "sweep", error: e.message });
      return;
    }
    show(job);
    if (job?.phase === "previewing" || job?.phase === "applying") {
      timer = setTimeout(refresh, SWEEP_POLL_MS);
    } else if (job?.phase === "applied") {
      fetch("/api/refresh/tickets", { method: "POST" }).catch(() => {});
    }
  };

  const startPreview = async () => {
    const result = await post("preview");
    if (!result.ok) showToast(result.error || "Could not start the sweep");
    trackTicketSweep();
    await refresh();
  };

  body.addEventListener("change", updateApplyCount);
  body.addEventListener("click", async (e) => {
    const action = e.target.closest?.("[data-action]")?.dataset.action;
    if (!action) return;
    if (action === "close") return closeModal();
    if (action === "dismiss") {
      await post("dismiss");
      return closeModal();
    }
    if (action === "retry") return startPreview();
    if (action === "apply") {
      e.target.closest("[data-action]").disabled = true;
      const moves = [...body.querySelectorAll(".sweep-move input:checked")].map((i) => ({ key: i.dataset.key, to: i.dataset.to }));
      const result = await post("apply", { moves });
      if (!result.ok) showToast(result.error || "Could not apply the moves");
      trackTicketSweep();
      await refresh();
    }
  });

  close = openOverlay(panel, {
    onClose: () => {
      ticketSweepModalOpen = false;
      panel.remove();
    },
  });
  show(null);
  let job = null;
  try {
    job = await getJob();
  } catch { /* fall through to a fresh preview */ }
  // A preview the user closed before applying is still worth showing; any other finished job is stale unless a run just ended.
  if (job && (showExisting || job.phase === "previewing" || job.phase === "applying" || job.phase === "preview")) return refresh();
  return startPreview();
}
