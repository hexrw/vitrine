// Claude Code's own slash commands, for the chat's / menu (docs/chat.md, "Writing"): as Claude Code
// 2.1.346 lists them for a session (the Agent SDK's supportedCommands(), read with an empty
// settings folder), its own skills among them, the ones for its servers left out; then the ones
// the SDK leaves out because they open a screen of their own in a terminal (its /help's Commands
// tab). The session's skills come from the Skills page's reader (lib/composer.ts,
// sessionCommands). Plain data. A command typed by hand that is in no list is still sent as typed.

export interface SlashCommand {
  /** What follows the slash. */
  name: string;
  description: string;
  /** What it takes after its name, as Claude Code writes it. */
  hint?: string;
  /**
   * Typed alone, it opens a screen of its own in the terminal (a list, a form, a picker), which the
   * chat cannot draw: the chat says so and offers the terminal (lib/screen-notice.ts). Checked
   * with Claude Code 2.1.346 for each (tests/claude-screens/).
   */
  screen?: boolean;
}

/**
 * What a session through the Agent SDK offers while it has not said its own commands (it sleeps, or
 * no turn ran yet): the ones every such session takes.
 */
export const SDK_COMMANDS: readonly string[] = ['compact', 'clear', 'context'];

export const BUILT_IN_COMMANDS: readonly SlashCommand[] = [
  {
    name: 'compact',
    description: 'Free up context by summarizing the conversation so far',
    hint: '<optional custom summarization instructions>',
  },
  {
    name: 'clear',
    description:
      'Start a new session with empty context; loops carry over, and the old one stays in /resume',
    hint: '[name]',
  },
  { name: 'goal', description: 'Set a goal — keep working until the condition is met' },
  {
    name: 'usage',
    description: "Show session cost, plan usage, and what's contributing to your limits",
    screen: true,
  },
  {
    name: 'code-review',
    description:
      'Review the current diff, or a PR number/branch/path target, for correctness bugs (plus, from medium up on most models, broken CLAUDE.md rules; for cleanups, see /simplify) at the effort level given first, before any target (low|medium|high|xhigh|max: from few high-confidence findings to many, some uncertain); with no level given, it reuses the level you typed last. Pass --comment to post findings as inline PR comments, or --fix to apply them to the working tree after the review. Pass --max-findings <n> to report up to n findings, or --max-findings all for every finding. The choice stays until you pass --max-findings default.',
    hint: '[low|medium|high|xhigh|max] [--fix] [--comment] [<pr#>|<branch>|<path>] [--max-findings <n>|all]',
  },
  { name: 'context', description: 'Show current context usage' },
  {
    name: 'loop',
    description:
      'Run a prompt or slash command on a recurring interval (e.g. /loop 5m /foo). Omit the interval to let the model self-pace.',
    hint: '[interval] [prompt]',
  },
  {
    name: 'reload-skills',
    description: 'Pick up skills added or changed on disk during this session',
  },
  {
    name: 'deep-research',
    description:
      'Deep research harness — fan-out web searches, fetch sources, adversarially verify claims, synthesize a cited report. (dynamic workflow)',
  },
  {
    name: 'design',
    description: 'Grant or revoke Claude agent access to your Design projects',
    hint: 'consent | revoke',
  },
  {
    name: 'design-sync',
    description:
      'Sync a React design system to Claude Design. Bundles the real component code (from Storybook or a bare package) and uploads it. Use when the user runs /design-sync or says "sync my design system to Claude Design."',
    hint: '[<project hint, e.g. "Acme DS">]',
  },
  {
    name: 'dataviz',
    description:
      'Use this skill whenever you are about to create ANY chart, graph, plot, dashboard, or data visualization, in ANY output medium — an HTML or React artifact, inline SVG, plotting code in any library (matplotlib, plotly, d3, Recharts, …), an image/PNG you will render and upload, or a chart shared into Slack. Read it BEFORE writing the first line of chart code, choosing chart colors, building a stat tile / meter / KPI row, or laying out a dashboard. When the destination is a first-party document connector (host-designated, never self-described) that renders live charts, hand it the rows (inline, or as an uploaded data file the chart cites) rather than a rendered PNG/SVG — a picture of a chart loses hover, data inspection and per-value comments. Produces visualizations that read as one system — elegant, accessible, consistent in light and dark — using a brand-neutral placeholder palette you swap for your own. Teaches a design-system-agnostic method: a form heuristic, a color formula with a runnable validator, mark specs, and interaction rules. A validated default palette is documented in `references/palette.md` — swap that file\'s values for your brand\'s. Triggers on: "chart", "graph", "plot", "data viz", "visualization", "dashboard", "analytics", "visualize data", "categorical colors", "sequential / diverging palette", "stat tile", "sparkline", "heatmap", "legend", "axis", "tooltip", "chart colors", "color by series".',
  },
  {
    name: 'update-config',
    description:
      'Use this skill to configure the Claude Code harness via settings.json. Automated behaviors ("from now on when X", "each time X", "whenever X", "before/after X") require hooks configured in settings.json - the harness executes these, not Claude, so memory/preferences cannot fulfill them. Also use for: permissions ("allow X", "add permission", "move permission to"), env vars ("set X=Y"), hook troubleshooting, or any changes to settings.json/settings.local.json files. Examples: "allow npm commands", "add bq permission to global settings", "move permission to user settings", "set DEBUG=true", "when claude stops show X". For simple settings like theme/model, suggest the /config command.',
  },
  {
    name: 'verify',
    description:
      "Verify that a code change actually does what it's supposed to by exercising it end-to-end and observing behavior — drive the affected flow, not just tests or typecheck. Run before committing nontrivial changes; bootstraps this repo's project verify skill if none exists yet. Don't invoke it on a diff that only touches tests, docs, or other code with no runtime surface to drive (a change to product source always has one) — there's nothing to observe.",
  },
  {
    name: 'debug',
    description: 'Enable debug logging for this session and help diagnose issues',
    hint: '[issue description]',
  },
  {
    name: 'simplify',
    description:
      'Review the changed code for reuse, simplification, efficiency, and altitude cleanups, then apply the fixes. Quality only — it does not hunt for bugs; use /code-review for that.',
    hint: '[<target>]',
  },
  {
    name: 'batch',
    description:
      'Research and plan a large-scale change, then execute it in parallel across 5–30 isolated worktree agents that each open a PR.',
    hint: '<instruction>',
  },
  {
    name: 'fewer-permission-prompts',
    description:
      'Scan your transcripts for common read-only Bash and MCP tool calls, then add a prioritized allowlist to project .claude/settings.json to reduce permission prompts.',
  },
  {
    name: 'doctor',
    description:
      "Health-check the user's Claude Code setup and fix issues: diagnose installation health — what the `claude doctor` terminal diagnostics cover — from local data (duplicate or leftover installs, PATH, unparseable settings files, broken or colliding agent definitions, skills whose frontmatter fails to parse); find unused skills, MCP servers, and plugins versus their context cost and disable dead weight; deduplicate local CLAUDE.md files against checked-in ones; trim checked-in CLAUDE.md files by cutting content a session could derive from the codebase (directory layouts, tech-stack lists, architecture overviews) while keeping gotchas, rationale, and non-standard conventions; migrate always-loaded CLAUDE.md guidance into lazy skills and nested CLAUDE.md files; flag slow hooks and context-heavy extensions; check the installed version is current; make auto mode the default permission mode; and pre-approve frequently denied read-only commands. Use when the user asks for a doctor run, checkup, audit, tune-up, or cleanup of their Claude Code setup or configuration.",
    hint: '[prompt-audit [<path>]]',
  },
  {
    name: 'claude-api',
    description:
      "Reference for the Claude API / Anthropic SDK — model ids, pricing, params, streaming, tool use, MCP, agents, caching, token counting, model migration.\nTRIGGER — read FIRST, before you answer, run a command or open a file (already started? read it now); don't skip because it \"looks like a one-liner\" — whenever: the prompt names Claude/Anthropic in any form (Claude, Anthropic, Fable, Opus, Sonnet, Haiku, `anthropic`, `@anthropic-ai`, `claude-*`, `us.anthropic.*`, `[1m]`, `agent_01…`); the user asks about an LLM (pricing/model choice/limits/caching) — never answer from memory; OR the task is LLM-shaped with provider unstated (agent/MCP/tool-definition/multi-agent/RAG/LLM-judge/computer-use; generate/summarize/extract/classify/rewrite/converse over NL; debugging refusals/cutoffs/streaming/tool-calls/tokens).\nSKIP only when another provider is being worked on (overrides all triggers): OpenAI/GPT/Gemini/Llama/Mistral/Cohere/Ollama named in the query; OR `grep -rE 'openai|langchain_openai|google.generativeai|genai|mistralai|cohere|ollama'` over the project hits (run this grep FIRST if no provider named — don't Read the file; if nothing hits, load this skill).",
  },
  {
    name: 'workflow-authoring',
    description:
      'Reference for writing a Workflow tool script (script API and gotchas, resume, quality patterns, worked examples). Load before authoring a script for a workflow the user already opted into; it does not itself authorize running one.',
  },
  {
    name: 'run',
    description:
      "Launch and drive this project's app to see a change working. Use when asked to run, start, or screenshot the app, or to confirm a change works in the real app (not just tests). First looks for a project skill that already covers launching the app; otherwise falls back to built-in patterns per project type (CLI, server, TUI, Electron, browser-driven, library).",
  },
  {
    name: 'run-skill-generator',
    description:
      "Author or improve the run-<unit> skill - a per-project skill that tells agents how to build, launch, and drive this project's app. Use when the user asks to set up the project, get it running, write run instructions, or verify build/run steps work from a clean environment.",
  },
  {
    name: 'plugin-authoring',
    description:
      "Make a mod: a change to Claude's own interface or behaviour, such as a theme, a panel or pane that stays beside the chat and updates, a band, status line, toast, slash command, or hook on tool calls. Use to make, change or debug a mod or its hooks module.",
  },
  {
    name: 'agents',
    description: '(removed) Ask Claude to create/manage subagents, or edit .claude/agents/',
  },
  {
    name: 'auto-mode-setup',
    description: 'Teach auto mode about your environment, plus optional rule tweaks',
    hint: '[--request-id <uuid>] (--wizard posture=… scope=… depth=… --propose | --expect-sha256 <64-hex> --apply-file <path>)',
  },
  {
    name: 'autocompact',
    description: 'Set how full the context gets before auto-summarizing',
    hint: '[auto|<tokens>]',
  },
  {
    name: 'color',
    description: 'Set the prompt bar color for this session',
    hint: '[red|blue|green|yellow|purple|orange|pink|cyan|default]',
  },
  { name: 'config', description: 'Set a setting by key', hint: 'key=value', screen: true },
  { name: 'output-style', description: 'List output styles or switch to one', hint: '[style]' },
  {
    name: 'effort',
    description: "Set the model's effort level",
    hint: '<low|medium|high|xhigh|max|auto|ultracode [on|off]>',
  },
  { name: 'fast', description: 'Toggle fast mode (Opus 5.5)', hint: '[on|off]' },
  {
    name: 'focus',
    description: 'Toggle focus view: just your prompt, summary, and response',
    hint: '[on|off]',
  },
  { name: 'init', description: 'Initialize a new CLAUDE.md file with codebase documentation' },
  {
    name: 'mcp',
    description: 'Manage MCP servers',
    hint: '[reconnect|enable|disable [<server>|all]]',
    screen: true,
  },
  { name: 'model', description: 'Set the AI model for Claude Code', hint: '<model>', screen: true },
  {
    name: 'reload-plugins',
    description: 'Activate pending plugin changes in the current session',
    hint: '[--force]',
  },
  { name: 'rename', description: 'Rename the current conversation', hint: '[name]' },
  {
    name: 'security-review',
    description: 'Complete a security review of the pending changes on the current branch',
  },
  { name: 'insights', description: 'Generate a report analyzing your Claude Code sessions' },
  { name: 'recap', description: 'Generate a one-line session recap now' },
  {
    name: 'list-agents',
    description: 'List subagents, teammates, and other Claude sessions you can message',
  },
  // Left out by the SDK: each opens a screen of its own in a terminal.
  { name: 'help', description: 'Show help and available commands', screen: true },
  {
    name: 'status',
    description:
      'Show Claude Code status including version, model, account, API connectivity, and tool statuses',
    screen: true,
  },
  {
    name: 'resume',
    description: 'Resume a conversation',
    hint: '[conversation id or search term]',
    screen: true,
  },
  { name: 'permissions', description: 'Manage allow & deny tool permission rules', screen: true },
  { name: 'hooks', description: 'Manage hook configurations for tool events', screen: true },
  { name: 'login', description: 'Sign in with your Anthropic account', screen: true },
  { name: 'theme', description: 'Change the theme', screen: true },
  {
    name: 'export',
    description: 'Export the current conversation to a file or clipboard',
    hint: '[filename]',
    screen: true,
  },
  {
    name: 'rewind',
    description: 'Restore the code and/or conversation to a previous point',
    screen: true,
  },
  { name: 'memory', description: 'Edit Claude memory files', screen: true },
  { name: 'ide', description: 'Manage IDE integrations and show status', screen: true },
  { name: 'plugin', description: 'Manage Claude Code plugins', screen: true },
  { name: 'add-dir', description: 'Add a new working directory', hint: '<path>', screen: true },
  {
    name: 'stats',
    description: 'Show your Claude Code usage statistics and activity',
    screen: true,
  },
];
