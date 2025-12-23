import * as pty from 'node-pty';
import stripAnsi from 'strip-ansi';
import { execSync } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';

export interface UsageResult {
    sessionPercentage: number;
    sessionResetsAt: string;
    weeklyPercentage: number;
    weeklyResetsAt: string;
    sonnetPercentage: number;
    sonnetResetsAt: string;
}

function findClaudePath(): string {
    try {
        const result = execSync('which claude', { encoding: 'utf8' }).trim();
        if (result) {
            return result;
        }
    } catch {
    }
    return 'claude';
}

function ensureSpawnHelperExecutable(): void {
    if (process.platform === 'win32') {
        return;
    }

    try {
        const nodePtyPath = require.resolve('node-pty');
        const prebuildsDir = path.join(path.dirname(nodePtyPath), 'prebuilds');
        const arch = process.arch;
        const platformDir = path.join(prebuildsDir, `darwin-${arch}`);

        if (fs.existsSync(platformDir)) {
            const spawnHelper = path.join(platformDir, 'spawn-helper');
            if (fs.existsSync(spawnHelper)) {
                fs.chmodSync(spawnHelper, 0o755);
            }
        }
    } catch {
    }
}

export async function getUsage(): Promise<UsageResult | null> {
    return new Promise((resolve) => {
        const timeout = 10000;
        let output = '';
        let resolved = false;
        let timeoutId: NodeJS.Timeout;
        let ptyProcess: pty.IPty;

        const cleanup = (result: UsageResult | null) => {
            if (resolved) {
                return;
            }
            resolved = true;
            clearTimeout(timeoutId);
            try {
                ptyProcess?.kill();
            } catch {
            }
            resolve(result);
        };

        try {
            ensureSpawnHelperExecutable();

            const claudePath = findClaudePath();
            const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/bash';
            const quotedCommand = `"${claudePath}"`;

            ptyProcess = pty.spawn(shell, ['-l', '-c', quotedCommand], {
                name: 'xterm-256color',
                cols: 120,
                rows: 30,
                cwd: process.cwd(),
                env: { ...process.env, TERM: 'xterm-256color' } as { [key: string]: string },
            });
        } catch (error) {
            console.error('Failed to spawn claude PTY:', error);
            resolve(null);
            return;
        }

        timeoutId = setTimeout(() => {
            console.error('Claude usage check timed out after 10 seconds');
            cleanup(null);
        }, timeout);

        let promptReady = false;
        let usageSent = false;
        let usageDataReceived = false;

        ptyProcess.onData((data: string) => {
            output += data;
            const cleanOutput = stripAnsi(output);

            if (!promptReady && cleanOutput.includes('? for shortcuts')) {
                promptReady = true;
                setTimeout(() => {
                    if (!usageSent && !resolved) {
                        usageSent = true;
                        ptyProcess.write('/usage');
                        setTimeout(() => {
                            ptyProcess.write('\r');
                        }, 200);
                    }
                }, 1000);
            }

            if (usageSent && !usageDataReceived &&
                cleanOutput.includes('Current session') &&
                cleanOutput.includes('Current week (all models)') &&
                cleanOutput.includes('Extra usage')) {
                usageDataReceived = true;

                const result = parseUsageOutput(cleanOutput);

                ptyProcess.write('\x1b');
                setTimeout(() => {
                    ptyProcess.write('/exit\r');
                }, 200);

                setTimeout(() => {
                    cleanup(result);
                }, 500);
            }
        });

        ptyProcess.onExit(() => {
            if (!resolved) {
                const cleanOutput = stripAnsi(output);
                const result = parseUsageOutput(cleanOutput);
                cleanup(result);
            }
        });
    });
}

function parseUsageOutput(output: string): UsageResult | null {
    try {
        const sessionMatch = output.match(/Current session[^\d]*(\d+)%\s*used[^R]*Resets\s+([^\n\r]+)/i);
        const weeklyMatch = output.match(/Current week \(all models\)[^\d]*(\d+)%\s*used[^R]*Resets\s+([^\n\r]+)/i);
        const sonnetMatch = output.match(/Current week \(Sonnet only\)[^\d]*(\d+)%\s*used[^R]*Resets\s+([^\n\r]+)/i);

        if (sessionMatch || weeklyMatch || sonnetMatch) {
            return {
                sessionPercentage: sessionMatch ? parseFloat(sessionMatch[1]) : 0,
                sessionResetsAt: sessionMatch ? sessionMatch[2].trim() : 'unknown',
                weeklyPercentage: weeklyMatch ? parseFloat(weeklyMatch[1]) : 0,
                weeklyResetsAt: weeklyMatch ? weeklyMatch[2].trim() : 'unknown',
                sonnetPercentage: sonnetMatch ? parseFloat(sonnetMatch[1]) : 0,
                sonnetResetsAt: sonnetMatch ? sonnetMatch[2].trim() : 'unknown',
            };
        }

        return null;
    } catch (error) {
        console.error('Error parsing usage output:', error);
        return null;
    }
}
