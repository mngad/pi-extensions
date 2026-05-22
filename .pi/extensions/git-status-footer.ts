/**
 * Git Status Footer - Shows detailed git status in the footer bar alongside
 * the default footer content (model, cwd, tokens, cost, context, etc.).
 *
 * Uses `ctx.ui.setStatus()` to augment the built-in footer rather than
 * `ctx.ui.setFooter()` which would replace it entirely.
 *
 * Displays:
 *   - Branch name
 *   - Dirty/clean indicator with staged/modified/untracked counts
 *   - Ahead/behind remote commit counts
 *   - Push status
 *   - Stash count
 *
 * Refreshes on branch change, turn end, startup, and after bash tool runs.
 *
 * Usage: pi -e ./git-status-footer.ts
 * Or drop in ~/.pi/agent/extensions/ for auto-discovery.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execSync } from "node:child_process";

interface GitStatus {
	branch: string;
	dirty: boolean;
	staged: number;     // Files staged for commit (M, A, D, R, C in index)
	modified: number;   // Unstaged modifications (M, D in worktree)
	untracked: number;  // Untracked files (??)
	ahead: number;      // Commits ahead of upstream
	behind: number;     // Commits behind upstream
	hasUpstream: boolean;
	hasStashes: number;
	conflicts: number;  // Unmerged paths
}

function getGitStatus(cwd: string): GitStatus | null {
	try {
		const branch = execSync("git rev-parse --abbrev-ref HEAD", { cwd, encoding: "utf8", timeout: 5000 }).trim();

		const porcelain = execSync("git status --porcelain -b", { cwd, encoding: "utf8", timeout: 5000 });
		const lines = porcelain.split("\n").filter(l => l.trim());

		let staged = 0, modified = 0, untracked = 0, conflicts = 0;

		for (const line of lines) {
			// Skip branch header line (starts with ##)
			if (line.startsWith("##")) continue;

			const index = line[0];
			const worktree = line[1];

			// Count index changes (staged)
			if (index !== " " && index !== "?") staged++;

			// Count worktree changes (unstaged modifications)
			if (worktree !== " ") modified++;

			// Count untracked
			if (index === "?" && worktree === "?") untracked++;

			// Conflicts (unmerged): both index and worktree show U, A, D differently
			if (index === "U" || worktree === "U" ||
				(index === "A" && worktree === "A") ||
				(index === "D" && worktree === "D")) {
				conflicts++;
			}
		}

		// Commits ahead/behind upstream
		let ahead = 0, behind = 0, hasUpstream = false;
		try {
			const revList = execSync("git rev-list --count --left-right @{upstream}...HEAD", {
				cwd, encoding: "utf8", timeout: 5000
			}).trim();
			const [behindStr, aheadStr] = revList.split("\t");
			ahead = parseInt(aheadStr, 10) || 0;
			behind = parseInt(behindStr, 10) || 0;
			hasUpstream = true;
		} catch {
			// No upstream configured
		}

		// Stash count
		let hasStashes = 0;
		try {
			const stashList = execSync("git stash list", { cwd, encoding: "utf8", timeout: 5000 }).trim();
			if (stashList) hasStashes = stashList.split("\n").length;
		} catch {
			// No stashes
		}

		return {
			branch,
			dirty: staged > 0 || modified > 0 || untracked > 0 || conflicts > 0,
			staged, modified, untracked,
			ahead, behind, hasUpstream,
			hasStashes,
			conflicts,
		};
	} catch {
		return null; // Not a git repo, or error
	}
}

function formatGitStatus(status: GitStatus): string {
	const parts: string[] = [];

	// Branch name
	parts.push(status.branch);

	// Dirty/clean status
	if (status.dirty) {
		const dirtyParts: string[] = [];
		if (status.staged > 0) dirtyParts.push(`S:${status.staged}`);
		if (status.modified > 0) dirtyParts.push(`M:${status.modified}`);
		if (status.untracked > 0) dirtyParts.push(`?:${status.untracked}`);
		if (status.conflicts > 0) {
			parts.push(` CONFLICT`);
		} else {
			parts.push(` [${dirtyParts.join(" ")}]`);
		}
	} else {
		parts.push(" ✓");
	}

	// Ahead/behind remote
	if (status.hasUpstream) {
		const remoteStatus: string[] = [];
		if (status.ahead > 0) remoteStatus.push(`↑${status.ahead}`);
		if (status.behind > 0) remoteStatus.push(`↓${status.behind}`);
		if (remoteStatus.length > 0) {
			parts.push(` ${remoteStatus.join(" ")}`);
		} else {
			parts.push(" ≡");
		}
	} else {
		parts.push(" ?");
	}

	// Stashes
	if (status.hasStashes > 0) {
		parts.push(` ⚑${status.hasStashes}`);
	}

	return parts.join("");
}

export default function (pi: ExtensionAPI) {
	let cwd: string = process.cwd();
	let ui: any = null;

	function refreshAndUpdate() {
		if (!ui) return;

		const status = getGitStatus(cwd);

		if (!status) {
			ui.setStatus("git", undefined);
			return;
		}

		const theme = ui.theme;

		if (theme) {
			// Use theme coloring when available (rich TUI rendering)
			const coloredParts: string[] = [];
			coloredParts.push(theme.fg("accent", status.branch));

			if (status.dirty) {
				const dirtyParts: string[] = [];
				if (status.staged > 0) dirtyParts.push(`S:${status.staged}`);
				if (status.modified > 0) dirtyParts.push(`M:${status.modified}`);
				if (status.untracked > 0) dirtyParts.push(`?:${status.untracked}`);
				if (status.conflicts > 0) {
					coloredParts.push(theme.fg("error", " CONFLICT"));
				} else {
					coloredParts.push(theme.fg("warning", ` [${dirtyParts.join(" ")}]`));
				}
			} else {
				coloredParts.push(theme.fg("success", " ✓"));
			}

			if (status.hasUpstream) {
				const remoteParts: string[] = [];
				if (status.ahead > 0) remoteParts.push(`↑${status.ahead}`);
				if (status.behind > 0) remoteParts.push(`↓${status.behind}`);
				if (remoteParts.length > 0) {
					const color = status.behind > 0 ? "warning" : "dim";
					coloredParts.push(theme.fg(color, ` ${remoteParts.join(" ")}`));
				} else {
					coloredParts.push(theme.fg("dim", " ≡"));
				}
			} else {
				coloredParts.push(theme.fg("dim", " ?"));
			}

			if (status.hasStashes > 0) {
				coloredParts.push(theme.fg("dim", ` ⚑${status.hasStashes}`));
			}

			ui.setStatus("git", coloredParts.join(""));
		} else {
			ui.setStatus("git", formatGitStatus(status));
		}
	}

	pi.on("session_start", async (_event, ctx) => {
		ui = ctx.ui;
		cwd = ctx.cwd ?? process.cwd();
		refreshAndUpdate();
	});

	// Refresh after each turn (files may have changed)
	pi.on("turn_end", async (_event) => {
		refreshAndUpdate();
	});

	// Refresh on tool result too (for real-time updates after git commands)
	pi.on("tool_execution_end", async (event) => {
		if (event.toolName === "bash") {
			refreshAndUpdate();
		}
	});
}
