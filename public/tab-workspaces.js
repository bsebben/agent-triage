// public/tab-workspaces.js

const collapsedGroups = new Set(["Dismissed"]);
// Groups we force-opened because they hold the active tab, so we know to
// collapse them back once the active tab moves elsewhere. A group the user
// expanded manually is never added here, so tabbing away leaves it alone.
const autoExpandedGroups = new Set();
// Groups the user collapsed after we auto-expanded them. Suppresses further
// auto-expanding while they still hold the active tab, so the click sticks.
const userCollapsedActiveGroups = new Set();
const refreshingWorkspaces = new Set();
// Key of the pill whose popover is open: "repo:<root>" or "ws:<workspaceId>".
let openPin = null;
let refreshAllInFlight = false;

function saveCollapseState() {
  const headers = queue.querySelectorAll(".group-header");
  headers.forEach((header) => {
    const title = header.querySelector("span:nth-child(2)")?.textContent || "";
    const items = header.nextElementSibling;
    if (items && items.classList.contains("collapsed")) {
      collapsedGroups.add(title);
    } else {
      collapsedGroups.delete(title);
    }
  });
}

// Expands the group containing the active tab if it's collapsed, and
// collapses back any group we auto-expanded for a now-inactive tab.
function expandActiveGroup() {
  // The Dismissed drawer is collapsed by default and stays that way —
  // dismissing the card you're focused on shouldn't pop it open.
  const activeGroup = state.groups.find((g) => g.items.some((i) => i.workspaceSelected));
  const activeTitle = activeGroup ? activeGroup.title || "Unknown" : null;

  // A group we opened that now reads as collapsed was collapsed by the user:
  // honor it and stop tracking it as ours.
  for (const title of [...autoExpandedGroups]) {
    if (collapsedGroups.has(title)) {
      autoExpandedGroups.delete(title);
      userCollapsedActiveGroups.add(title);
    }
  }

  for (const title of [...userCollapsedActiveGroups]) {
    if (title !== activeTitle) userCollapsedActiveGroups.delete(title);
  }

  for (const title of [...autoExpandedGroups]) {
    if (title === activeTitle) continue;
    collapsedGroups.add(title);
    autoExpandedGroups.delete(title);
  }

  if (activeTitle && collapsedGroups.has(activeTitle) && !userCollapsedActiveGroups.has(activeTitle)) {
    collapsedGroups.delete(activeTitle);
    autoExpandedGroups.add(activeTitle);
  }
}

const PIN_SHAPE = `<path d="M9.8 1.5a.7.7 0 0 1 .5.2l4 4a.7.7 0 0 1-.2 1.1l-1.4.6-2.2 2.2.2 2.3a.7.7 0 0 1-.2.6l-.7.7a.7.7 0 0 1-1 0L6.2 10.6l-3.5 3.5-.8-.8 3.5-3.5-2.8-2.8a.7.7 0 0 1 0-1l.7-.7a.7.7 0 0 1 .6-.2l2.3.2 2.2-2.2.6-1.4a.7.7 0 0 1 .6-.4z" fill="currentColor"/>`;

function renderGroupActions(g, disabledAttr = "", afterClick = "") {
  const dir = escapeHtml(g.directory || "");
  const pinRepoBtn = g.repoRoot
    ? `<button class="btn-group-add btn-group-pin" data-repo-root="${escapeHtml(g.repoRoot)}" onclick="${afterClick}pinRepo(this.dataset.repoRoot)" data-tip="Pin repo"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-label="Pin repo">${PIN_SHAPE}</svg></button>`
    : "";
  return `<span class="group-actions" onclick="event.stopPropagation()">
          ${pinRepoBtn}
          <button class="btn-group-add btn-new-session" data-cwd="${dir}" onclick="${afterClick}newSession(this.dataset.cwd, event.shiftKey)" data-tip="New Session" data-tip-dangerous="New Session (dangerously)"${disabledAttr}>${claudeIcon()}</button>
          <button class="btn-group-add" data-cwd="${dir}" onclick="${afterClick}newWorkspace(this.dataset.cwd)" data-tip="New Terminal"${disabledAttr}>&gt;_</button>
        </span>`;
}

function renderWorkspaces() {
  const { groups, dismissed, recentGroups } = state;
  const pinned = state.pinned || [];
  const pinnedRepos = state.pinnedRepos || [];
  const atLimit = isAtWorkspaceLimit();

  saveCollapseState();
  expandActiveGroup();

  // The poll rebuilds the DOM, so carry the popover's scroll across it.
  const priorPopover = queue.querySelector(".pin-popover");
  const popoverScroll = priorPopover && priorPopover.dataset.pin === openPin ? priorPopover.scrollTop : 0;

  let html = workspaceLimitBanner();

  const disabledAttr = atLimit ? " disabled" : "";
  const refreshAllDisabled = refreshAllInFlight ? " disabled" : "";
  const refreshAllLabel = refreshAllInFlight ? "&#x21bb; Refreshing&hellip;" : "&#x21bb; Refresh All";
  html += `<div class="tab-toolbar">
    <button class="btn-new-workspace btn-new-session" onclick="newSession(undefined, event.shiftKey)" data-tip="New Session" data-tip-dangerous="New Session (dangerously)"${disabledAttr}>${claudeIcon()}</button>
    <button class="btn-new-workspace" onclick="newWorkspace()" data-tip="New Terminal"${disabledAttr}>&gt;_</button>
    <button class="btn-new-workspace btn-refresh-all" onclick="refreshAllSessions(event.shiftKey)" data-tip="Refresh All Sessions" data-tip-dangerous="Refresh All (convert all to dangerous)"${refreshAllDisabled}>${refreshAllLabel}</button>
    ${renderRecentMenu(recentGroups, disabledAttr)}
  </div>`;

  if (groups.length === 0 && pinned.length === 0 && pinnedRepos.length === 0 && !state.host && (!dismissed || dismissed.length === 0)) {
    queue.innerHTML = html + `<div class="empty-state">No agent activity detected</div>`;
    return;
  }

  html += renderPinnedStrip(pinned, pinnedRepos);

  html += groups
    .map(
      (g) => {
        const title = g.title || "Unknown";
        const isCollapsed = collapsedGroups.has(title);
        const actions = renderGroupActions(g, disabledAttr);
        return `<div class="group">
      <div class="group-header" onclick="toggleGroup(this)">
        <span class="chevron${isCollapsed ? " collapsed" : ""}">\u25bc</span> <span>${escapeHtml(title)}</span>
        <span class="count">(${g.items.length})</span>
        ${actions}
      </div>
      <div class="group-items${isCollapsed ? " collapsed" : ""}">${g.items.map((i) => renderCard(i)).join("")}</div>
    </div>`;
      }
    )
    .join("");

  const hostControl = renderHostControl(state.host);
  if (dismissed && dismissed.length > 0) {
    const dismissedCollapsed = collapsedGroups.has("Dismissed");
    html += `<div class="dismissed-drawer-spacer"></div>
    <div class="group dismissed-group dismissed-drawer">
      <div class="group-header" onclick="toggleGroup(this)">
        <span class="chevron${dismissedCollapsed ? " collapsed" : ""}">\u25bc</span> <span>Dismissed</span>
        <span class="count">(${dismissed.length})</span>
        ${hostControl}
      </div>
      <div class="group-items${dismissedCollapsed ? " collapsed" : ""}">${dismissed.map((i) => renderCard(i, { isDismissed: true })).join("")}</div>
    </div>`;
  } else if (hostControl) {
    html += `<div class="dismissed-drawer-spacer"></div><div class="host-bar">${hostControl}</div>`;
  }

  queue.innerHTML = html;
  const popover = queue.querySelector(".pin-popover");
  if (popover) popover.scrollTop = popoverScroll;
}

let recentMenuOpen = false;

function renderRecentMenu(recentGroups, disabledAttr) {
  if (!recentGroups || recentGroups.length === 0) return "";
  const rows = recentGroups
    .map((g) => {
      const title = g.title || "Unknown";
      const dir = g.directory || "";
      const ago = g.lastSeenAt ? `<span class="recent-ago">${timeAgo(g.lastSeenAt)}</span>` : "";
      return `<div class="recent-row">
        <span class="recent-row-title" title="${escapeHtml(dir)}">${escapeHtml(title)}</span>${ago}
        ${renderGroupActions(g, disabledAttr, "closeRecentMenu();").replace('class="group-actions"', 'class="recent-row-actions"')}
      </div>`;
    })
    .join("");
  return `<span class="recent-menu">
    <button class="btn-new-workspace${recentMenuOpen ? " active" : ""}" onclick="toggleRecentMenu(event)">Recent &#9662;</button>
    ${recentMenuOpen ? `<div class="recent-dropdown">${rows}</div>` : ""}
  </span>`;
}

function toggleRecentMenu(event) {
  event.stopPropagation();
  recentMenuOpen = !recentMenuOpen;
  render();
}

function closeRecentMenu() {
  recentMenuOpen = false;
  render();
}

// The dashboard's own host workspace: focus-only, since closing or renaming it
// from here would kill the terminal serving this page.
function renderHostControl(host) {
  if (!host) return "";
  const selected = host.workspaceSelected ? " selected" : "";
  return `<button class="host-control${selected}" type="button" data-workspace-id="${escapeHtml(host.workspaceId)}" title="agent triage host workspace" onclick="event.stopPropagation();focusAgent(this.dataset.workspaceId)">Agent Triage Host</button>`;
}

function renderPinnedStrip(pinned, pinnedRepos = []) {
  if (pinned.length === 0 && pinnedRepos.length === 0) return "";
  const openRepo = pinnedRepos.find((g) => openPin === `repo:${g.repoRoot}`);
  const openWorkspace = pinned.find((i) => openPin === `ws:${i.workspaceId}`);
  if (!openRepo && !openWorkspace) openPin = null;
  const groupPills = pinnedRepos
    .map((g) => {
      const open = g === openRepo ? " open" : "";
      const active = g.items.some((i) => i.workspaceSelected) ? " active" : "";
      const empty = g.items.length === 0 ? " empty" : "";
      const awaiting = g.awaiting > 0;
      const dot = awaiting ? `<span class="pin-badge" aria-hidden="true"></span>` : "";
      const label = awaiting ? `${g.repoRoot} (waiting on you)` : g.repoRoot;
      const badge = g.attention > 0 ? `<span class="pin-attention">${g.attention}</span>` : "";
      return `<button class="pin-pill pin-group-pill${open}${active}${empty}${awaiting ? " awaiting" : ""}" type="button" data-repo-root="${escapeHtml(g.repoRoot)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-expanded="${open ? "true" : "false"}" onclick="togglePinnedRepo(this.dataset.repoRoot)">${dot}${escapeHtml(g.title)} · ${g.items.length}${badge}</button>`;
    })
    .join("");
  const pills = pinned
    .map((i) => {
      const title = i.workspaceTitle || "Unknown";
      const open = i === openWorkspace ? " open" : "";
      const active = i.workspaceSelected ? " active" : "";
      const awaiting = i.awaiting && !i.workspaceSelected;
      const badge = awaiting ? `<span class="pin-badge" aria-hidden="true"></span>` : "";
      const label = awaiting ? `${title} (waiting on you)` : title;
      return `<button class="pin-pill${open}${active}${awaiting ? " awaiting" : ""}" type="button" data-workspace-id="${escapeHtml(i.workspaceId)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-expanded="${open ? "true" : "false"}" onclick="togglePinnedWorkspace(this.dataset.workspaceId)">${badge}<span class="pin-title">${escapeHtml(title)}</span></button>`;
    })
    .join("");
  const disabledAttr = isAtWorkspaceLimit() ? " disabled" : "";
  let popover = "";
  if (openRepo) {
    const g = openRepo;
    const cwd = escapeHtml(g.repoRoot);
    popover = `<div class="pin-popover" data-pin="${escapeHtml(openPin)}" role="dialog" aria-label="${escapeHtml(g.title)}">
      <div class="pin-group-header"><span class="pin-group-title" title="${cwd}">${escapeHtml(g.title)}</span>
        <span class="group-actions">
          <button class="btn-group-add btn-new-session" data-cwd="${cwd}" onclick="newSession(this.dataset.cwd, event.shiftKey)" data-tip="New Session" data-tip-dangerous="New Session (dangerously)"${disabledAttr}>${claudeIcon()}</button>
          <button class="btn-group-add" data-cwd="${cwd}" onclick="newWorkspace(this.dataset.cwd)" data-tip="New Terminal"${disabledAttr}>&gt;_</button>
        </span>
        <button class="pin-group-unpin" type="button" data-repo-root="${cwd}" onclick="unpinRepo(this.dataset.repoRoot)">Unpin repo</button>
      </div>
      ${g.items.length === 0 ? `<div class="pin-group-empty">No open workspaces</div>` : g.items.map((i) => renderCard(i, { isGroupMember: true })).join("")}
    </div>`;
  } else if (openWorkspace) {
    popover = `<div class="pin-popover" data-pin="${escapeHtml(openPin)}" role="dialog" aria-label="${escapeHtml(openWorkspace.workspaceTitle || "Unknown")}">${renderCard(openWorkspace, { isPinned: true })}</div>`;
  }
  const scrim = popover ? `<div class="pin-scrim" onclick="closePinnedPopover()"></div>` : "";
  return `<div class="pinned-strip${popover ? " has-open" : ""}">
    ${scrim}
    <div class="pin-anchor">
      <div class="pin-pills"><span class="pin-label">Pinned</span>${groupPills}${pills}</div>
      ${popover}
    </div>
  </div>`;
}

function togglePinnedRepo(repoRoot) {
  openPin = openPin === `repo:${repoRoot}` ? null : `repo:${repoRoot}`;
  render();
}

function togglePinnedWorkspace(workspaceId) {
  const key = `ws:${workspaceId}`;
  openPin = openPin === key ? null : key;
  render();
  if (openPin === key) focusAgent(workspaceId);
}

function closePinnedPopover() {
  if (!openPin) return;
  openPin = null;
  render();
}

// Optimistic close for a group member, ahead of the next poll.
function dropPinnedRepoMember(pinnedRepos, workspaceId) {
  return pinnedRepos.map((g) => {
    const items = g.items.filter((i) => i.workspaceId !== workspaceId);
    const attention = items.filter((i) => i.category !== "running" && i.category !== "terminal").length;
    return { ...g, items, attention };
  });
}

function categoryIcon(cat) {
  const icons = { permission: "\u{1f512}", idle: "\u{2713}", running: "\u{27f3}", refreshing: "\u{21bb}", terminal: ">_" };
  return icons[cat] || "?";
}

const GENERIC_BODIES = [
  "claude is waiting for your input",
  "claude code needs your approval",
];

function isGenericBody(body) {
  return GENERIC_BODIES.includes(body.toLowerCase().trim());
}

function renderCard(item, { isDismissed = false, isPinned = false, isGroupMember = false } = {}) {
  const selectedClass = item.workspaceSelected ? " selected" : "";

  const cardTitle = item.workspaceTitle || "Unknown";
  const subtitle = item.gitBranch || null;

  // The host is where this dashboard's own server is running — closing,
  // dismissing, refreshing, or renaming it from here doesn't make sense (in
  // close's case, it'd kill the terminal serving this page). Focus-to-select
  // is the only action that stays.
  const editLink = item.isHost
    ? ""
    : `<a class="card-edit" data-workspace-id="${escapeHtml(item.workspaceId)}" data-title="${escapeHtml(cardTitle)}" onclick="event.stopPropagation();startRename(this,this.dataset.workspaceId,this.dataset.title)">&#9998;</a>`;

  const EYE_SHAPE = `<path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z"/><circle cx="8" cy="8" r="2"/>`;
  const SLASH = `<path d="M2 2l12 12"/>`;
  const iconLink = (label, fn, shapes) =>
    `<a class="card-icon-btn" data-tip="${label}" onclick="event.stopPropagation();${fn}('${item.id}')"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-label="${label}">${shapes}</svg></a>`;
  const pinBtn = iconLink("Pin", "pin", PIN_SHAPE);
  const dismissBtn = item.isHost
    ? ""
    : isPinned
      ? iconLink("Unpin", "unpin", PIN_SHAPE + SLASH)
      : isDismissed
        ? iconLink("Restore", "restore", EYE_SHAPE)
        : isGroupMember
          ? iconLink("Dismiss", "dismiss", EYE_SHAPE + SLASH)
          : pinBtn + iconLink("Dismiss", "dismiss", EYE_SHAPE + SLASH);

  const closeBtn = item.isHost
    ? ""
    : `<a class="card-close" data-tip="Close" onclick="event.stopPropagation();closeWorkspace('${item.workspaceId}')"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" xmlns="http://www.w3.org/2000/svg" aria-label="Close"><circle cx="8" cy="8" r="6.5"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5"/></svg></a>`;

  if (isDismissed) {
    return `<div class="card card-dismissed" data-workspace-id="${escapeHtml(item.workspaceId)}">
    <span class="card-dismissed-text"><span class="card-title">${escapeHtml(cardTitle)}</span>${subtitle ? `<span class="card-dismissed-branch">${escapeHtml(subtitle)}</span>` : ""}${item.createdAt ? `<span class="card-dismissed-age">${timeAgo(item.createdAt)}</span>` : ""}</span>
    <span class="card-actions-right">${dismissBtn}${closeBtn}</span>
  </div>`;
  }

  const serverRefreshing = (state.refreshing || []).includes(item.workspaceId);
  const isRefreshable = !item.isHost && !isDismissed && item.category !== "terminal";
  const refreshing = refreshingWorkspaces.has(item.workspaceId) || refreshAllInFlight || serverRefreshing;
  const refreshBtn = isRefreshable
    ? `<a class="card-refresh${refreshing ? " refreshing" : ""}" data-tip="Refresh session" data-tip-dangerous="Refresh session (convert to dangerous)" onclick="event.stopPropagation();refreshOneSession('${item.workspaceId}', event.shiftKey)"${refreshing ? " style=\"pointer-events:none\"" : ""}>&#x21bb;</a>`
    : "";

  const displayCategory = refreshing ? "refreshing" : item.category;
  const bypassClass = item.bypassPermissions ? " bypass" : "";
  const bypassTip = item.bypassPermissions ? ` title="Running with --dangerously-skip-permissions"` : "";
  const worktreePill = item.isWorktree
    ? `<span class="card-worktree" title="Worktree of ${escapeHtml(item.repoRoot || "")}">&#9095; ${escapeHtml(item.worktreeName || "")}</span>`
    : "";
  const links = renderWorkspaceLinks(findWorkspaceLinks(item, { pulls: state.pulls, tickets: state.tickets }));
  return `<div class="card${selectedClass}${bypassClass} cat-${escapeHtml(displayCategory)}" data-workspace-id="${item.workspaceId}"${bypassTip} onclick="cardClick(event,'${item.workspaceId}')">
    <div class="card-title-row"><span class="card-title-group"><span class="card-title">${escapeHtml(cardTitle)}</span>${editLink}</span><span class="card-actions-col"><span class="card-actions-right">${refreshBtn}${dismissBtn}${closeBtn}</span>${item.createdAt ? `<span class="card-time">\u{1f559} ${timeAgo(item.createdAt)}</span>` : ""}</span></div>
    <div class="card-content">
      <div class="card-header">
        <span class="card-category ${escapeHtml(displayCategory)}"><span class="card-icon">${categoryIcon(displayCategory)}</span> ${escapeHtml(displayCategory)}</span>
      </div>
    ${subtitle || worktreePill || links ? `<div class="card-subtitle"><span class="card-subtitle-text">${worktreePill}${worktreePill && subtitle ? " / " : ""}${subtitle ? escapeHtml(subtitle) : ""}</span>${links}</div>` : ""}
    ${item.body && !isGenericBody(item.body) ? `<div class="card-body">${escapeHtml(item.body)}</div>` : ""}
    </div>
  </div>`;
}

// The card is only hidden once cmux has actually closed the workspace. Hiding it first made a
// refused close look successful, then the card came back on the next poll.
async function closeWorkspace(workspaceId, { force = false } = {}) {
  let res;
  try {
    res = await apiPost("close", force ? { workspaceId, force: true } : { workspaceId });
  } catch {
    showToast("Couldn't close the workspace: the dashboard server didn't respond", 5000);
    return;
  }

  if (res.code === "running_process") {
    if (confirm("This workspace has a running process.\n\nClose it anyway? Anything running in it will be stopped.")) {
      await closeWorkspace(workspaceId, { force: true });
    }
    return;
  }
  if (res.error) {
    showToast(`Couldn't close the workspace: ${res.error}`, 5000);
    return;
  }

  recentCloses.set(workspaceId, Date.now() + 15000);
  applyCloses();
  render();
}

async function focusAgent(workspaceId) {
  document.querySelectorAll(".card").forEach((c) => c.classList.remove("selected"));
  const card = document.querySelector(`.card[data-workspace-id="${workspaceId}"]`);
  if (card) card.classList.add("selected");
  await apiPost("focus", { workspaceId });
}

function startRename(editLink, workspaceId, currentName) {
  const titleSpan = editLink.closest(".card-title-group").querySelector(".card-title");
  const input = document.createElement("input");
  input.type = "text";
  input.className = "rename-input";
  input.value = currentName;
  titleSpan.replaceWith(input);
  editLink.style.display = "none";
  renaming = true;
  input.focus();
  input.select();

  let done = false;
  async function finish(newName) {
    if (done) return;
    done = true;
    renaming = false;
    if (newName) {
      const res = await apiPost("rename", { workspaceId, title: newName });
      if (!res.error) {
        recentRenames.set(workspaceId, { title: newName, expiresAt: Date.now() + 15000 });
        applyRenames();
      }
    }
    render();
  }

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); finish(input.value.trim()); }
    if (e.key === "Escape") { e.preventDefault(); finish(null); }
  });
  input.addEventListener("blur", () => finish(input.value.trim()));
}

function cardClick(event, workspaceId) {
  const tag = event.target.tagName;
  if (tag === "BUTTON" || tag === "INPUT") return;
  focusAgent(workspaceId);
}

async function dismiss(id) {
  await apiPost("dismiss", { id });
}

async function restore(id) {
  await apiPost("restore", { id });
}

async function pin(id) {
  await apiPost("pin", { id });
}

async function unpin(id) {
  await apiPost("unpin", { id });
}

async function pinRepo(repoRoot) {
  await apiPost("pin-repo", { repoRoot });
}

async function unpinRepo(repoRoot) {
  await apiPost("unpin-repo", { repoRoot });
}

async function refreshOneSession(workspaceId, dangerous) {
  if (refreshingWorkspaces.has(workspaceId) || refreshAllInFlight) return;
  refreshingWorkspaces.add(workspaceId);
  render();
  const body = { workspaceId };
  if (dangerous) body.dangerous = true;
  try {
    const result = await apiPost("refresh-session", body);
    if (!result.ok) showToast(result.error || "Refresh failed");
  } catch {
    showToast("Refresh failed");
  } finally {
    refreshingWorkspaces.delete(workspaceId);
    render();
  }
}

async function refreshAllSessions(dangerous) {
  if (refreshAllInFlight) return;
  refreshAllInFlight = true;
  render();
  try {
    const result = await apiPost("refresh-all", dangerous ? { dangerous: true } : {});
    const results = result.results || [];
    const ok = results.filter((r) => r.ok).length;
    const failed = results.filter((r) => !r.ok).length;
    if (failed === 0 && ok > 0) {
      showToast(`Refreshed ${ok} session${ok === 1 ? "" : "s"}`);
    } else if (failed > 0 && ok > 0) {
      showToast(`Refreshed ${ok}/${ok + failed} sessions \u2014 ${failed} failed`);
    } else if (failed > 0 && ok === 0) {
      showToast(`All ${failed} refresh${failed === 1 ? "" : "es"} failed`);
    } else {
      showToast("No sessions to refresh");
    }
  } catch {
    showToast("Refresh All failed");
  } finally {
    refreshAllInFlight = false;
    render();
  }
}
