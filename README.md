# Claude Code Usage

<img width="295" height="350" alt="Image" src="https://github.com/user-attachments/assets/2b98cf12-c1df-4dad-b9b9-9fe91895afd8" />

A simple VSCode extension that shows your Claude Code usage limits for Claude Code monthly subscribers.

MacOS Only - feel free to submit PRs for other OS support.

While others base their usage on token estimates or checking APIs, this extension uses the official Claude Code CLI to get accurate usage data by parsing the `/usage` command output and displaying it in the VSCode status bar.

This extension is not published in the VSCode Marketplace and likely won't be approved as it it's elevating privileges to run the Claude Code CLI. You can install it manually by cloning the repository and running `vsce package`, or if you are trusting, download the latest release from the Releases tab.

## Features

- Status bar display of usage
- Settings to customize display format between bars or percentage, truncated labels, and more
- Hover tooltip shows reset times
- Auto-refreshes every 15 minutes, configurable
- Manual refresh button

> Warning:
> This extension relies on parsing the output of the Claude Code CLI, which may change over time. If the CLI output format changes, the extension may break until updated. Please report any issues on the GitHub repository.

## Requirements

- Claude Code CLI must be installed and authenticated
- macOS (uses node-pty for PTY spawning)
