import * as vscode from 'vscode';
import { getUsage, UsageResult } from './usage';
import { getCachedUsage, setCachedUsage, isCacheFresh } from './cache';

let statusBarItem: vscode.StatusBarItem;
let refreshTimeout: NodeJS.Timeout | undefined;
let lastFetchTime: Date | null = null;
let lastUsage: UsageResult | null = null;
let extensionContext: vscode.ExtensionContext;

function getRefreshIntervalMs(): number {
	const config = vscode.workspace.getConfiguration('claudeCodeUsage');
	const minutes = config.get<number>('refreshInterval', 15);
	return minutes * 60 * 1000;
}

function getProgressBar(percentage: number): string {
	const filled = Math.round(percentage / 5); // 20 segments total
	const empty = 20 - filled;
	return '█'.repeat(filled) + '░'.repeat(empty);
}

function getMiniBar(percentage: number): string {
	const filled = Math.round(percentage / 12.5);
	const empty = 8 - filled;
	return '▓'.repeat(filled) + '░'.repeat(empty);
}

export function activate(context: vscode.ExtensionContext) {
	console.log('Claude Code Usage extension is now active!');
	extensionContext = context;

	statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 101);
	statusBarItem.text = '$(claude-icon) Fetching Usage...';
	statusBarItem.tooltip = 'Claude Code Usage - Loading...';
	statusBarItem.command = 'claude-code-usage.showMenu';
	statusBarItem.show();
	context.subscriptions.push(statusBarItem);

	updateUsage();
	scheduleNextUpdate();

	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('claudeCodeUsage.refreshInterval')) {
				scheduleNextUpdate();
			}
			if (e.affectsConfiguration('claudeCodeUsage.labelFormat') ||
				e.affectsConfiguration('claudeCodeUsage.valueFormat') ||
				e.affectsConfiguration('claudeCodeUsage.showCurrentSession') ||
				e.affectsConfiguration('claudeCodeUsage.showWeekly') ||
				e.affectsConfiguration('claudeCodeUsage.showSonnet')) {
				if (lastUsage) {
					updateStatusBar(lastUsage);
				}
			}
		})
	);

	vscode.commands.executeCommand('setContext', 'claudeCodeUsage.statusBarActive', true);

	const refreshCommand = vscode.commands.registerCommand('claude-code-usage.refresh', () => {
		statusBarItem.text = '$(claude-icon) Fetching Usage...';
		forceRefresh();
	});
	context.subscriptions.push(refreshCommand);

	const toggleSessionCommand = vscode.commands.registerCommand('claude-code-usage.toggleCurrentSession', async () => {
		const config = vscode.workspace.getConfiguration('claudeCodeUsage');
		const current = config.get<boolean>('showCurrentSession', true);
		await config.update('showCurrentSession', !current, vscode.ConfigurationTarget.Global);
	});
	context.subscriptions.push(toggleSessionCommand);

	const toggleWeeklyCommand = vscode.commands.registerCommand('claude-code-usage.toggleWeekly', async () => {
		const config = vscode.workspace.getConfiguration('claudeCodeUsage');
		const current = config.get<boolean>('showWeekly', true);
		await config.update('showWeekly', !current, vscode.ConfigurationTarget.Global);
	});
	context.subscriptions.push(toggleWeeklyCommand);

	const showMenuCommand = vscode.commands.registerCommand('claude-code-usage.showMenu', async () => {
		const config = vscode.workspace.getConfiguration('claudeCodeUsage');
		const showSession = config.get<boolean>('showCurrentSession', true);
		const showWeekly = config.get<boolean>('showWeekly', true);
		const showSonnet = config.get<boolean>('showSonnet', false);

		const items: vscode.QuickPickItem[] = [
			{
				label: `$(${showSession ? 'check' : 'circle-outline'}) Show Current Session`,
				description: showSession ? 'Visible' : 'Hidden'
			},
			{
				label: `$(${showWeekly ? 'check' : 'circle-outline'}) Show Weekly (All Models)`,
				description: showWeekly ? 'Visible' : 'Hidden'
			},
			{
				label: `$(${showSonnet ? 'check' : 'circle-outline'}) Show Weekly (Sonnet Only)`,
				description: showSonnet ? 'Visible' : 'Hidden'
			},
			{ label: '', kind: vscode.QuickPickItemKind.Separator },
			{
				label: '$(link-external) View Usage on Claude.ai',
				description: ''
			},
			{
				label: '$(gear) Open Settings',
				description: ''
			}
		];

		const selected = await vscode.window.showQuickPick(items, {
			placeHolder: 'Claude Code Usage'
		});

		if (selected) {
			if (selected.label.includes('Current Session')) {
				await config.update('showCurrentSession', !showSession, vscode.ConfigurationTarget.Global);
			} else if (selected.label.includes('All Models')) {
				await config.update('showWeekly', !showWeekly, vscode.ConfigurationTarget.Global);
			} else if (selected.label.includes('Sonnet Only')) {
				await config.update('showSonnet', !showSonnet, vscode.ConfigurationTarget.Global);
			} else if (selected.label.includes('View Usage')) {
				vscode.env.openExternal(vscode.Uri.parse('https://claude.ai/settings/usage'));
			} else if (selected.label.includes('Settings')) {
				vscode.commands.executeCommand('workbench.action.openSettings', 'claudeCodeUsage');
			}
		}
	});
	context.subscriptions.push(showMenuCommand);
}

function scheduleNextUpdate(): void {
	if (refreshTimeout) {
		clearTimeout(refreshTimeout);
	}

	const cached = getCachedUsage(extensionContext);
	const ttlMs = getRefreshIntervalMs();

	let delayMs: number;
	if (cached && cached.fetchedAt) {
		const expiresAt = cached.fetchedAt + ttlMs;
		delayMs = Math.max(expiresAt - Date.now(), 1000);
	} else {
		delayMs = 1000;
	}

	refreshTimeout = setTimeout(async () => {
		await updateUsage();
		scheduleNextUpdate();
	}, delayMs);
}

async function forceRefresh(): Promise<void> {
	const ttlMs = getRefreshIntervalMs();
	const usage = await getUsage();

	if (usage) {
		await setCachedUsage(extensionContext, usage, ttlMs);
		lastUsage = usage;
		lastFetchTime = new Date();
		updateStatusBar(usage);
	} else {
		statusBarItem.text = '$(claude-icon) Session: --% | Weekly: --%';
		statusBarItem.tooltip = 'Claude Code Usage - Unable to fetch data';
	}

	scheduleNextUpdate();
}

async function updateUsage(): Promise<void> {
	try {
		const ttlMs = getRefreshIntervalMs();
		const cached = getCachedUsage(extensionContext);
		if (cached && isCacheFresh(cached)) {
			console.log('Claude Code Usage: Using cached data');
			lastUsage = cached.data;
			lastFetchTime = new Date(cached.fetchedAt);
			updateStatusBar(cached.data);
			return;
		}

		console.log('Claude Code Usage: Cache miss, fetching fresh data');
		const usage = await getUsage();
		if (usage) {
			await setCachedUsage(extensionContext, usage, ttlMs);
			lastUsage = usage;
			lastFetchTime = new Date();
			updateStatusBar(usage);
		} else {
			statusBarItem.text = '$(claude-icon) Session: --% | Weekly: --%';
			statusBarItem.tooltip = 'Claude Code Usage - Unable to fetch data';
		}
	} catch (error) {
		console.error('Error fetching Claude Code usage:', error);
		statusBarItem.text = '$(claude-icon) Error';
		statusBarItem.tooltip = 'Claude Code Usage - Error fetching data';
	}
}

function updateStatusBar(usage: UsageResult): void {
	const config = vscode.workspace.getConfiguration('claudeCodeUsage');
	const labelFormat = config.get<string>('labelFormat', 'full');
	const valueFormat = config.get<string>('valueFormat', 'percentage');
	const showSession = config.get<boolean>('showCurrentSession', true);
	const showWeekly = config.get<boolean>('showWeekly', true);
	const showSonnet = config.get<boolean>('showSonnet', false);

	const sessionLabel = labelFormat === 'compact' ? 'S' : 'Session';
	const weeklyLabel = labelFormat === 'compact' ? 'W' : 'Weekly';
	const sonnetLabel = labelFormat === 'compact' ? 'So' : 'Sonnet';

	let sessionValue: string;
	let weeklyValue: string;
	let sonnetValue: string;

	if (valueFormat === 'bar') {
		sessionValue = getMiniBar(usage.sessionPercentage);
		weeklyValue = getMiniBar(usage.weeklyPercentage);
		sonnetValue = getMiniBar(usage.sonnetPercentage);
	} else {
		sessionValue = `${usage.sessionPercentage}%`;
		weeklyValue = `${usage.weeklyPercentage}%`;
		sonnetValue = `${usage.sonnetPercentage}%`;
	}

	const parts: string[] = [];
	if (showSession) {
		parts.push(`${sessionLabel}: ${sessionValue}`);
	}
	if (showWeekly) {
		parts.push(`${weeklyLabel}: ${weeklyValue}`);
	}
	if (showSonnet) {
		parts.push(`${sonnetLabel}: ${sonnetValue}`);
	}

	if (parts.length === 0) {
		statusBarItem.text = `$(claude-icon)`;
	} else {
		statusBarItem.text = `$(claude-icon) ${parts.join(' | ')}`;
	}

	const timeStr = lastFetchTime!.toLocaleTimeString('en-US', {
		hour: 'numeric',
		minute: '2-digit',
		hour12: true
	});

	const intervalMs = getRefreshIntervalMs();
	const nextRefreshTime = new Date(lastFetchTime!.getTime() + intervalMs);
	const nextRefreshStr = nextRefreshTime.toLocaleTimeString('en-US', {
		hour: 'numeric',
		minute: '2-digit',
		hour12: true
	});

	const sessionBar = getProgressBar(usage.sessionPercentage);
	const weeklyBar = getProgressBar(usage.weeklyPercentage);
	const sonnetBar = getProgressBar(usage.sonnetPercentage);

	const tooltip = new vscode.MarkdownString();
	tooltip.appendMarkdown(`**Claude Code Usage**\n\n`);
	tooltip.appendMarkdown(`**Current Session**\n\n`);
	tooltip.appendMarkdown(`${sessionBar} ${usage.sessionPercentage}%\n\n`);
	tooltip.appendMarkdown(`Resets ${usage.sessionResetsAt}\n\n`);
	tooltip.appendMarkdown(`---\n\n`);
	tooltip.appendMarkdown(`**Current Week (all models)**\n\n`);
	tooltip.appendMarkdown(`${weeklyBar} ${usage.weeklyPercentage}%\n\n`);
	tooltip.appendMarkdown(`Resets ${usage.weeklyResetsAt}\n\n`);
	tooltip.appendMarkdown(`---\n\n`);
	tooltip.appendMarkdown(`**Current Week (Sonnet only)**\n\n`);
	tooltip.appendMarkdown(`${sonnetBar} ${usage.sonnetPercentage}%\n\n`);
	tooltip.appendMarkdown(`Resets ${usage.sonnetResetsAt}\n\n`);
	tooltip.appendMarkdown(`---\n\n`);
	tooltip.appendMarkdown(`*As of ${timeStr} (next refresh at ${nextRefreshStr})*`);

	statusBarItem.tooltip = tooltip;
}

export function deactivate() {
	if (refreshTimeout) {
		clearTimeout(refreshTimeout);
	}
}
