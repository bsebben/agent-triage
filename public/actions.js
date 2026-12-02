// public/actions.js — action definitions for the per-row drawer

const prActions = [
  {
    id: "discuss",
    label: "Discuss It",
    prompt: (pr) =>
      `I want to discuss this PR — I have questions or want to talk it through, ` +
      `not necessarily take action yet: ${pr.url}\n\n` +
      `Load context first: read it with \`gh pr view ${pr.number}\` and the diff with ` +
      `\`gh pr diff ${pr.number}\`. The branch is \`${pr.branch}\` — you can inspect its ` +
      `code without checking it out (\`gh\`, \`git show origin/${pr.branch}:<file>\`), ` +
      `and only check it out if we decide the discussion calls for it (I may have other ` +
      `work on the current branch). Then ask what I'd like to discuss. ` +
      `Don't make changes or run review/fix skills unless I ask.`,
  },
  {
    id: "explain",
    label: "Explain it",
    requires: "pr-explain",
    prompt: (pr) => `/agent-triage:pr-explain ${pr.url}`,
  },
  {
    id: "status",
    label: "Status update",
    prompt: (pr) =>
      `Give me a quick status update on this PR: ${pr.url}\n\n` +
      `Don't review or analyze the code — just summarize the current state ` +
      `(open/draft/merged, CI, review status, recent activity, my role on it).\n\n` +
      `Then ask what I'd like to do next. Suggest options based on my role: ` +
      `if I'm the author, I might want to update the description, push fixes, ` +
      `address review comments, or mark ready for review; if I'm a reviewer, ` +
      `I might want to leave comments or run a review tool if I have one ` +
      `installed. Don't pick for me — list a few likely actions and wait.`,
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
function isActionAvailable(action, bucket) {
  return !action.onlyBuckets || action.onlyBuckets.includes(bucket);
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
