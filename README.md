# Agentic Scheduler

A desktop app (Electron + React + Tailwind) that keeps a coding agent (Claude Code or Codex) working on a repository while you are away. It is built around the usage windows of these subscriptions: runs go back to back until a deadline, wait while the usage limit is reached, and continue once it resets.

Each run starts one agent process as the orchestrator. It picks the next item from the project's plan file or tracker, works on it on a branch, and writes a report when the item is done. When a run is interrupted, the next one picks the work up again.

<p align="center">
  <img src="assets/screen.png" />
</p>

The app is useful when your usage would otherwise go unused while you are at work or asleep. The recommended way of working is to prepare the work first, either yourself or together with the agent in the Plan tab, and then leave the app to work through it. Branches are never merged automatically; you review and merge them yourself.

## How it works

- **Continuous mode.** Pick a deadline on the Dashboard and start. Runs follow each other, pause over usage limits and stop at the deadline, when nothing is left, or after repeated failures. It can also start on its own every day, for example from 22:00 to 08:00.
- **Planning.** Write the plan by hand, or describe what you want in the agentic chat. The agent can only read until you approve its proposal.
- **Handover.** When a run is interrupted, the next one can start with a short handoff note, resume the same session, or compact that session first and then resume it.
- **Staying alive.** The app checks the setup before every run, keeps running in the tray, can start at login, and picks a campaign up again after a restart.

All progress lives in the target repository as branches and commits. The app keeps only its settings and run history in Electron's `userData` directory, and its own files in a `.agentic-scheduler/` folder inside the repository. The plan file always exists there, even when the agentic planner or an MCP client wrote the plan, so you can read it while a run is going; editing it and the agentic chat are locked until the run ends. By default the app writes a `.gitignore` containing `*` into the plan's folder so Git leaves its contents alone; you can turn that off in Settings.

## Running the application

On Windows x64, run the setup EXE and open **Agentic Scheduler** from the Start menu. The installer includes Electron. To run tasks, install Git and sign in to at least one supported agent CLI (Claude Code or Codex).

To build the installer on Windows, run `npm ci` and `npm run dist:win`. The setup EXE is written to `dist/`.

To run from source, use these commands.

```bash
npm install
npm run dev       # development with hot reload
npm run start     # builds, then starts the built app
```

Choose the repository at the top of the side panel; `sample-target/` works for a first test. Then start continuous mode on the Dashboard, or use **Run once** for a single run.

## MCP server

Other agents can drive the app through its MCP server on `http://127.0.0.1:7317/mcp`. Settings shows the port, the access token and ready-to-paste snippets for Claude Code, Codex and JSON configs.

## Current limitations

- Runs use bypassed permissions so the agent can work unattended with full tool access. Work happens on branches, never on your main branch.
- Only one run executes at a time.
- Run history is stored as JSON.
