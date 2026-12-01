// public/skill-requirements.js — gate for actions that need a bundled skill (see src/skills.js)
//
// ensureSkill resolves false after opening the install dialog: installing must not start a session as a side effect.

async function ensureSkill(id) {
  let skill;
  try {
    const res = await fetch("/api/skills");
    if (!res.ok) return true;
    skill = (await res.json()).find((s) => s.id === id);
  } catch {
    // A failed status check must not strand the action behind a dialog.
    return true;
  }
  if (!skill || skill.installed) return true;
  openSkillDialog(skill);
  return false;
}

function renderSkillManualCommands(skill) {
  return `
    <p>Or run these in a terminal:</p>
    <pre class="skill-commands">${skill.manualCommands.map(escapeHtml).join("\n")}</pre>`;
}

function openSkillDialog(skill) {
  const outdated = skill.state === "outdated";
  const verb = outdated ? "Update" : "Install";
  const panel = document.createElement("div");
  panel.className = "modal-panel";
  const body = (inner) => {
    panel.querySelector(".modal-body").innerHTML = inner;
  };
  panel.innerHTML = `
    <div class="modal-header">
      <span class="modal-title">${verb} ${escapeHtml(skill.name)}?</span>
      <button class="modal-close" type="button" aria-label="Close">&times;</button>
    </div>
    <div class="modal-body"></div>
  `;

  let close = null;
  const closeDialog = () => close?.();
  panel.querySelector(".modal-close").addEventListener("click", closeDialog);

  const showPrompt = () => {
    body(`
      <p>${escapeHtml(skill.description)}</p>
      <p>${
        outdated
          ? `This action needs the <strong>${escapeHtml(skill.name)}</strong> Claude Code skill, which your installed plugin predates. Updating runs these commands to pull the latest plugin:`
          : `This action needs the <strong>${escapeHtml(skill.name)}</strong> Claude Code skill. Installing runs these commands and adds a plugin to your Claude Code setup:`
      }</p>
      <pre class="skill-commands">${skill.manualCommands.map(escapeHtml).join("\n")}</pre>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button class="btn" type="button" data-action="cancel">Cancel</button>
        <button class="btn primary" type="button" data-action="install">${verb}</button>
      </div>`);
    panel.querySelector('[data-action="cancel"]').addEventListener("click", closeDialog);
    panel.querySelector('[data-action="install"]').addEventListener("click", install);
  };

  const install = async () => {
    body(`<p>${outdated ? "Updating" : "Installing"}…</p>`);
    let result;
    try {
      const res = await fetch(`/api/skills/${encodeURIComponent(skill.id)}/install`, { method: "POST" });
      result = await res.json();
    } catch (e) {
      result = { ok: false, error: e.message, manualCommands: skill.manualCommands };
    }
    if (result.installed) {
      body(`
        <p>${escapeHtml(skill.name)} is installed. Click the action again to start it.</p>
        <div style="display:flex;justify-content:flex-end;margin-top:12px">
          <button class="btn primary" type="button" data-action="done">Done</button>
        </div>`);
      panel.querySelector('[data-action="done"]').addEventListener("click", closeDialog);
      return;
    }
    body(`
      <p>${verb} failed: ${escapeHtml(result.error || "the plugin installed but isn't enabled")}</p>
      ${renderSkillManualCommands({ manualCommands: result.manualCommands || skill.manualCommands })}
      <div style="display:flex;justify-content:flex-end;margin-top:12px">
        <button class="btn" type="button" data-action="done">Close</button>
      </div>`);
    panel.querySelector('[data-action="done"]').addEventListener("click", closeDialog);
  };

  showPrompt();
  close = openOverlay(panel, { onClose: () => panel.remove() });
}
