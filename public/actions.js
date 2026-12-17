// public/actions.js — action definitions for the per-row drawer

const prActions = [
  {
    id: "discuss",
    label: "Discuss It",
    requires: "pr-discuss",
    description:
      "Gives a quick status (state, CI, reviews, recent activity, your role), then talks the PR " +
      "through with you. Doesn't change anything or run review or fix skills unless you ask.",
    prompt: (pr) => `/agent-triage:pr-discuss ${pr.url}`,
  },
  {
    id: "explain",
    label: "Explain it",
    requires: "pr-explain",
    prompt: (pr) => `/agent-triage:pr-explain ${pr.url}`,
  },
  {
    id: "review",
    label: "Review the PR",
    prompt: (pr) =>
      `Do a thorough review of this PR: ${pr.url}\n\n` +
      `Read the diff file by file, flag simplifications, quality issues, missing ` +
      `tests, and anything risky. If you have a tool for posting a structured ` +
      `review with inline comments, use it — otherwise just share your findings here.`,
  },
  {
    id: "autopilot",
    label: "Autopilot",
    onlyBuckets: ["mine"],
    requires: "pr-steward",
    description:
      "Watches this PR for up to 24 hours. Fixes CI failures caused by your changes, " +
      "resolves mechanical merge conflicts, and addresses blocker and major review " +
      "findings it's confident about, then pushes and replies on the threads. " +
      "Asks you when a finding or fix is ambiguous. Never merges and never marks the PR ready for review.",
    prompt: (pr) =>
      `/agent-triage:pr-steward ${pr.url}\n\n` +
      `Never merge the PR and never mark it ready for review.`,
  },
  {
    id: "offBaseComment",
    label: "Suggest a stack",
    onlyBuckets: ["assigned", "reviewed"],
    when: (pr, ctx) => Boolean(pr?.offBase && ctx?.offBaseComment),
    // Posts directly through the server instead of starting a Claude session; the drawer
    // confirms first, showing the configured text.
    post: { endpoint: "pulls/off-base-comment", confirmText: (ctx) => ctx.offBaseComment },
    description:
      "Submits a comment review on this PR suggesting a GitHub stack, since it targets a branch other than the default. " +
      "Submitting a review takes the PR off your review list until it's re-requested.",
  },
  {
    id: "taskPr",
    label: "Update PR description",
    prompt: (pr) =>
      `Use \`/task-pr\` to update this PR's description in my style: ${pr.url}\n\n` +
      `If the skill isn't installed, look at the diff and commits, draft a ` +
      `description with a short summary, Changes section if relevant, and ` +
      `Testing section (Local or unit tests). Don't include AI attribution.`,
  },
];

// `onlyBuckets` limits an action to PRs found in those pulls buckets (mine/assigned/reviewed/merged).
// `when(item, ctx)` further gates it on the item itself and the tab's resolved config.
function isActionAvailable(action, bucket, item, ctx) {
  if (action.onlyBuckets && !action.onlyBuckets.includes(bucket)) return false;
  return !action.when || Boolean(action.when(item, ctx));
}

const ticketActions = [
  {
    id: "discuss",
    label: "Discuss It",
    prompt: (ticket) =>
      `I want to discuss this ticket — I have questions or want to talk it through, ` +
      `not necessarily start work: ${ticket.key} - ${ticket.summary}\n\n${ticket.url}\n\n` +
      `Read the description and comments for context, then ask what I'd like to discuss. ` +
      `Don't start coding or run task skills unless I ask.`,
  },
  {
    id: "investigate",
    label: "Investigate and plan",
    prompt: (ticket) =>
      `Investigate this ticket and propose an implementation plan: ` +
      `${ticket.key} - ${ticket.summary}\n\n${ticket.url}\n\n` +
      `Read the description and comments, look at related code in the ` +
      `workspace, then sketch a plan: which files change, what tests are ` +
      `needed, and any open questions before starting. Don't start coding yet.`,
  },
  {
    id: "taskStart",
    label: "Start work on it",
    prompt: (ticket) =>
      `Use \`/task-start ${ticket.key}\` to begin work on this ticket.\n\n` +
      `If the skill isn't installed, create a feature branch named after the ` +
      `ticket, read the ticket details, set up commit context, and offer a ` +
      `brief implementation plan before coding. Ticket: ${ticket.url}`,
  },
];
