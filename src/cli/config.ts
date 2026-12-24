import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

interface ClutchCastConfig {
  customFolders?: string[];
}

export function getConfigPath(): string {
  const override = process.env.CLUTCHCAST_CONFIG_PATH?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(os.homedir(), '.clutchcast', 'config.json');
}

function normalizeFolderKey(folderPath: string): string {
  const resolved = path.resolve(folderPath.trim());
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function readConfig(): Promise<ClutchCastConfig> {
  const cfgPath = getConfigPath();
  try {
    const raw = await fs.readFile(cfgPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as ClutchCastConfig;
    }
  } catch {
    // Missing or unreadable config defaults to empty
  }
  return {};
}

async function writeConfig(config: ClutchCastConfig): Promise<void> {
  const cfgPath = getConfigPath();
  await fs.mkdir(path.dirname(cfgPath), { recursive: true });
  await fs.writeFile(cfgPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

export async function loadCustomFolders(): Promise<string[]> {
  const config = await readConfig();
  if (!Array.isArray(config.customFolders)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of config.customFolders) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const resolved = path.resolve(item.trim());
    const key = normalizeFolderKey(resolved);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(resolved);
    }
  }
  return result;
}

export async function addCustomFolder(folderPath: string): Promise<string[]> {
  const trimmed = folderPath.trim();
  if (!trimmed) {
    return loadCustomFolders();
  }
  const resolved = path.resolve(trimmed);
  const existing = await loadCustomFolders();
  const key = normalizeFolderKey(resolved);
  if (!existing.some((p) => normalizeFolderKey(p) === key)) {
    existing.push(resolved);
    const config = await readConfig();
    await writeConfig({ ...config, customFolders: existing });
  }
  return existing;
}

export async function removeCustomFolder(folderPath: string): Promise<string[]> {
  const trimmed = folderPath.trim();
  const existing = await loadCustomFolders();
  if (!trimmed) return existing;

  const key = normalizeFolderKey(trimmed);
  const next = existing.filter((p) => normalizeFolderKey(p) !== key && p !== trimmed);
  if (next.length !== existing.length) {
    const config = await readConfig();
    await writeConfig({ ...config, customFolders: next });
  }
  return next;
}
