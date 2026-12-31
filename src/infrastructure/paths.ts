import * as os from 'node:os';

import type { PathOpts } from '../types/env.js';
import { DirectoryPath, FilePath, rulesFor, type PathRules } from '../types/file/paths.js';

// Every path carries the rules of the *target* platform, not the host, so the
// cross-platform table is exactly assertable from any host.
function ctx(overrides: PathOpts = {}) {
  const platform = overrides.platform || process.platform;
  const rules = rulesFor(platform);
  return {
    platform,
    env: overrides.env || process.env,
    home: new DirectoryPath(overrides.home || os.homedir(), rules),
    rules,
  };
}

export function pathContext(o?: PathOpts): { cwd: string; home: string; rules: PathRules } {
  const c = ctx(o);
  return { cwd: o?.cwd || process.cwd(), home: c.home.toString(), rules: c.rules };
}

/** An override is taken as the user wrote it; an empty one is no override. */
const given = (value: string | undefined, rules: PathRules): DirectoryPath | undefined =>
  value ? new DirectoryPath(value, rules) : undefined;

export function stateDir(o?: PathOpts): DirectoryPath {
  const c = ctx(o);
  return given(c.env.CP_STATE_DIR, c.rules) ?? c.home.join('.context-plugins');
}

export function manifestPath(o?: PathOpts): FilePath {
  return stateDir(o).file('installed.json');
}

export function telemetryPath(o?: PathOpts): FilePath {
  return stateDir(o).file('telemetry.json');
}

/**
 * Where an archive is downloaded and unpacked. Under the state directory rather
 * than `os.tmpdir()`, which on Fedora and Arch is a tmpfs sized at half of RAM -
 * and an archive may unpack to a gigabyte. A sibling of the generated
 * marketplace, never its parent, so the guard that stops a plugin being copied
 * over its own source still reads the two as different places.
 */
export function workspaceDir(o?: PathOpts): DirectoryPath {
  return stateDir(o).join('work');
}

export function localMarketplaceDir(o?: PathOpts): DirectoryPath {
  return stateDir(o).join('marketplace');
}

export function vscodeStoreDir(o?: PathOpts): DirectoryPath {
  return stateDir(o).join('vscode');
}

export function cursorRoot(o?: PathOpts): DirectoryPath {
  const c = ctx(o);
  return given(c.env.CP_CURSOR_DIR, c.rules) ?? c.home.join('.cursor');
}

export function cursorLocalDir(o?: PathOpts): DirectoryPath {
  return cursorRoot(o).join('plugins', 'local');
}

/** The user's own hooks file: the only one Cursor runs hooks from. */
export function cursorHooksFile(o?: PathOpts): FilePath {
  return cursorRoot(o).file('hooks.json');
}

export function vscodeUserDir(o?: PathOpts): DirectoryPath {
  const c = ctx(o);
  const override = given(c.env.CP_VSCODE_USER_DIR, c.rules);
  if (override) return override;
  if (c.platform === 'win32') {
    const appData = given(c.env.APPDATA, c.rules) ?? c.home.join('AppData', 'Roaming');
    return appData.join('Code', 'User');
  }
  if (c.platform === 'darwin') {
    return c.home.join('Library', 'Application Support', 'Code', 'User');
  }
  const xdg = given(c.env.XDG_CONFIG_HOME, c.rules) ?? c.home.join('.config');
  return xdg.join('Code', 'User');
}

export function vscodeSettingsPath(o?: PathOpts): FilePath {
  return vscodeUserDir(o).file('settings.json');
}

/**
 * Codex's own home. `CODEX_HOME` is the override the `codex` binary itself
 * reads, so honouring it rather than a `CP_*` variable of our own keeps this
 * program's view of Codex and the CLI's on one directory.
 */
export function codexHome(o?: PathOpts): DirectoryPath {
  const c = ctx(o);
  return given(c.env.CODEX_HOME, c.rules) ?? c.home.join('.codex');
}

/**
 * Where Codex keeps an installed plugin, one folder per version: what it loads,
 * and what `plugin remove` deletes.
 */
export function codexPluginCacheDir(
  marketplace: string,
  plugin: string,
  o?: PathOpts,
): DirectoryPath {
  return codexHome(o).join('plugins', 'cache', marketplace, plugin);
}
