// src/pr-comment.js — submit the configured "use a stack" comment as a review on a PR that
// targets a non-default branch without being in a native stack. A review (unlike a plain
// comment) clears the viewer's review request; --comment keeps it from blocking merge.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Buckets where the viewer is a reviewer rather than the author, the only place this
// comment makes sense.
const COMMENTABLE_BUCKETS = ["assigned", "reviewed"];

// The text is config, never code: this repository is public and the comment points at an
// internal URL.
export function resolveOffBaseComment(tabConfig, env = process.env) {
  const text = tabConfig?.offBaseComment || env.OFF_BASE_COMMENT || "";
  const trimmed = String(text).trim();
  return trimmed || null;
}

// The server decides eligibility from its own data rather than trusting the client, so a
// stale page can't comment on a PR that has since been retargeted or restacked.
export function findCommentablePr(data, url) {
  for (const bucket of COMMENTABLE_BUCKETS) {
    for (const group of data?.[bucket] || []) {
      const pr = group.prs?.find((p) => p.url === url);
      if (pr) return pr.offBase ? pr : null;
    }
  }
  return null;
}

export async function postOffBaseComment({ url, data, comment, exec = execFileAsync }) {
  if (!comment) return { ok: false, status: 400, error: "No off-base comment is configured" };
  if (typeof url !== "string" || !url) return { ok: false, status: 400, error: "url required" };
  if (!findCommentablePr(data, url)) {
    return { ok: false, status: 409, error: "This PR no longer targets a non-default base outside a stack" };
  }
  try {
    await exec("gh", ["pr", "review", url, "--comment", "--body", comment], { timeout: 30000 });
    return { ok: true, status: 200 };
  } catch (e) {
    return { ok: false, status: 502, error: (e.stderr || e.message || "gh pr review failed").toString().trim() };
  }
}
