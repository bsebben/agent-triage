// public/new-session-modal.js — prompt overlay shown before starting a Claude session

let newSessionModalOpen = false;

function buildNewSessionBody(cwd, prompt, dangerous) {
  const body = { command: "claude" };
  if (cwd) body.cwd = cwd;
  if (dangerous) body.dangerous = true;
  const trimmed = (prompt || "").trim();
  if (trimmed) body.prompt = trimmed;
  return body;
}

function newSessionModalPath(cwd) {
  return (cwd || "").replace(/\/+$/, "");
}

function openNewSessionModal(cwd, dangerous, onSubmit) {
  if (newSessionModalOpen) return;
  newSessionModalOpen = true;

  const path = newSessionModalPath(cwd);
  const panel = document.createElement("div");
  panel.className = "modal-panel new-session-modal";
  panel.innerHTML = `
    <div class="modal-header">
      <span class="modal-title">New Session</span>
      <button class="modal-close" aria-label="Close">&times;</button>
    </div>
    <div class="modal-body">
      ${path ? `<div class="new-session-path" title="${escapeHtml(path)}">${escapeHtml(path)}</div>` : ""}
      <textarea class="new-session-prompt" rows="6" placeholder="Starting prompt (optional). Enter starts the session, Shift+Enter adds a new line. Leave empty to start without a prompt."></textarea>
      <label class="new-session-dangerous">
        <input type="checkbox"${dangerous ? " checked" : ""}> Skip permission prompts (dangerous)
      </label>
    </div>`;

  const textarea = panel.querySelector(".new-session-prompt");
  const checkbox = panel.querySelector("input[type=checkbox]");

  const close = openOverlay(panel, {
    onClose: () => {
      newSessionModalOpen = false;
      panel.remove();
    },
  });

  const submit = () => {
    const body = buildNewSessionBody(cwd, textarea.value, checkbox.checked);
    close();
    onSubmit(body);
  };

  textarea.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    submit();
  });
  panel.querySelector(".modal-close").addEventListener("click", close);
  requestAnimationFrame(() => textarea.focus());
}
