/**
 * Handoff All (Subagent-powered) - Creates AI-generated handoff documents for
 * all recent pi sessions using parallel subagents.
 *
 * The /handoff-all command:
 * 1. Scans all pi sessions via SessionManager.listAll()
 * 2. Filters to recently modified sessions
 * 3. Injects a prompt that tells the current agent to spawn parallel subagents
 * 4. Each subagent reads its session file, inspects the project, and writes a
 *    comprehensive handoff .md (same format as the /skill:handoff)
 *
 * Respects the same output directory settings as the handoff skill:
 *   1. ~/.pi/agent/handoff-settings.json (outputDir field)
 *   2. {projectRoot}/handoffs/ (default fallback)
 *
 * Usage: drop in .pi/extensions/ or ~/.pi/agent/extensions/
 */

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";

interface HandoffSettings {
	outputDir?: string;
}

function getOutputDir(): string {
	const globalSettingsPath = path.join(os.homedir(), ".pi", "agent", "handoff-settings.json");
	if (existsSync(globalSettingsPath)) {
		try {
			const settings: HandoffSettings = JSON.parse(readFileSync(globalSettingsPath, "utf8"));
			if (settings.outputDir) return settings.outputDir;
		} catch { /* ignore */ }
	}
	// Fallback: OneDrive handoffs folder
	return "C:\\Users\\mengda\\OneDrive - University of Leeds\\00 - Handoffs";
}

function formatTimestamp(date: Date): string {
	return date.toISOString().replace(/:/g, "-").replace(/\..+/, "");
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("handoff-all", {
		description: "Create AI-generated handoff documents for all recent pi sessions (default: last 7 days)",
		handler: async (args: string, ctx: ExtensionCommandContext) => {
			const days = parseInt(args, 10) || 7;
			const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

			ctx.ui.notify(`Scanning all pi sessions (last ${days} days)...`, "info");

			const sessions = await SessionManager.listAll();
			const recent = sessions.filter(s => s.modified >= cutoff);

			if (recent.length === 0) {
				ctx.ui.notify(`No sessions found in the last ${days} days.`, "info");
				return;
			}

			// Sort by most recently modified first
			recent.sort((a, b) => b.modified.getTime() - a.modified.getTime());

			const outputDir = getOutputDir();
			const timestamp = formatTimestamp(new Date());
			const batchDir = path.join(outputDir, `batch-${timestamp}`);

			// Build the task list for the agent
			const sessionList = recent.map((s, i) => {
				const slug = (s.name || "session")
					.toLowerCase()
					.replace(/[^a-z0-9]+/g, "-")
					.replace(/^-|-$/g, "");

				return `Session ${i + 1}: id=${s.id}, cwd=${s.cwd}, sessionFile=${s.path}, slug=${slug}`;
			}).join("\n");

			const prompt = [
				`Create comprehensive handoff documents for the ${recent.length} pi sessions listed below.`,
				"",
				`**Output directory:** \`${batchDir}\``,
				"",
				"Use parallel subagents: spawn one fresh-context `delegate` agent per session (concurrency=4, async=false).",
				"",
				"**Each subagent must:**",
				"1. Read the session file (JSONL) to understand the conversation",
				"2. Navigate to the project directory",
				"3. Run `git status`, `git log --oneline -10`, `git stash list`",
				"4. Read the project README, package.json/Cargo.toml, or equivalent to understand what the project is",
				"5. Write a comprehensive handoff `.md` file following this exact format:",
				"",
				"```",
				"# Handoff: <session name or descriptive title>",
				"",
				"**Date:** YYYY-MM-DD",
				"**Session ID:** <id>",
				"**Project:** <cwd>",
				"**Branch:** <branch-name>",
				"**Session file:** <path>",
				"",
				"---",
				"",
				"## Project Overview",
				"Brief description of the project, tech stack, how to build/run it.",
				"",
				"## Current Task & Status",
				"What was being worked on (inferred from recent messages)",
				"Current state: ✅ done / 🔄 in progress / ❌ blocked",
				"Decisions made and rationale",
				"Open questions or unknowns",
				"",
				"## Active Files",
				"| File | Role |",
				"|------|------|",
				"| path/to/file.ts | description |",
				"",
				"## Git Status",
				"```",
				"<git status --short output>",
				"```",
				"",
				"### Recent Commits",
				"```",
				"<git log --oneline -10>",
				"```",
				"",
				"## Session Summary",
				"Condensed recap of the conversation and key decisions. Include any specific instructions or preferences the user expressed.",
				"",
				"## Next Steps",
				"- [ ] Concrete step 1",
				"- [ ] Concrete step 2",
				"",
				"## Environment Notes",
				"Non-standard setup, env vars, gotchas.",
				"```",
				"",
				"**Naming:** Use the pattern `YYYY-MM-DD_<slug>.md` where slug is inferred from the session name or first message.",
				"",
				"**Sessions to handoff:**",
				sessionList,
				"",
				"When all subagents finish, summarize: how many handoffs were created, which projects, and any that failed.",
			].join("\n");

			// Inject the prompt as a user message
			await ctx.sendUserMessage(prompt);

			ctx.ui.notify(
				`Queued handoff generation for ${recent.length} session(s). Agent will write to ${batchDir}`,
				"success"
			);
		},
	});
}
