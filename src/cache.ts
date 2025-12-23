import * as vscode from 'vscode';
import { UsageResult } from './usage';

const CACHE_KEY = 'claudeCodeUsage.cachedData';

export interface CachedUsageData {
    data: UsageResult;
    fetchedAt: number;  // Unix timestamp (ms)
    ttlMs: number;      // TTL in milliseconds
}

export function getCachedUsage(context: vscode.ExtensionContext): CachedUsageData | null {
    return context.globalState.get<CachedUsageData>(CACHE_KEY) || null;
}

export function isCacheFresh(cached: CachedUsageData | null): boolean {
    if (!cached) {
        return false;
    }
    const age = Date.now() - cached.fetchedAt;
    return age < cached.ttlMs;
}

export async function setCachedUsage(
    context: vscode.ExtensionContext,
    data: UsageResult,
    ttlMs: number
): Promise<void> {
    const entry: CachedUsageData = {
        data,
        fetchedAt: Date.now(),
        ttlMs
    };
    await context.globalState.update(CACHE_KEY, entry);
}

export async function clearCache(context: vscode.ExtensionContext): Promise<void> {
    await context.globalState.update(CACHE_KEY, undefined);
}
