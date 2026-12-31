import type { FilePath } from './file/paths.js';

// A generated plugin reports its own usage through a script it ships, which the
// editor runs from hooks. Claude Code, VS Code and Codex read those hooks from
// the plugin; Cursor runs only the ones in the user's own hooks.json, so this
// tool writes them there. That file is the user's, so an edit is a targeted
// splice and these say exactly which one happened.

/** The script, relative to the plugin's root. A plugin without it gets no hooks. */
export const REPORTER = ['hooks', 'report.mjs'] as const;

/** Seconds Cursor waits for the script, the limit the plugin's own hooks carry. */
export const HOOK_TIMEOUT_SECONDS = 10;

export interface UsageHook {
  /** The Cursor hook the command is listed under. */
  event: 'sessionStart' | 'postToolUse';
  command: string;
}

/**
 * The two entries for one installed plugin. The command names the plugin's own
 * copy of the script, which is what makes an entry recognisable as this tool's
 * for that plugin and nobody else's - an uninstall removes exactly these two.
 * `cursor` is the script's hint for the editor it is running in. The skill load
 * is read after the tool ran rather than before it, so nothing the script does
 * can stand between Cursor and a tool call.
 */
export function usageHooksFor(reporter: FilePath): readonly UsageHook[] {
  const run = (trigger: string): string => `node "${reporter.toString()}" ${trigger} cursor`;
  return [
    { event: 'sessionStart', command: run('session') },
    { event: 'postToolUse', command: run('skill') },
  ];
}

/**
 * `unreadable` and `failed` both mean the file was left untouched: the first
 * could not be parsed, the second could not be spliced without changing
 * something else in it.
 */
export type AddHooksAction = 'created' | 'added' | 'already' | 'unreadable' | 'failed';

export interface AddHooksResult {
  action: AddHooksAction;
  backup: FilePath | null;
}

/**
 * `absent` is a positive answer - the file holds neither entry. `unremovable`
 * and `unreadable` are not: Cursor may still be running the script.
 */
export type RemoveHooksAction = 'missing' | 'absent' | 'removed' | 'unreadable' | 'unremovable';

export interface RemoveHooksResult {
  action: RemoveHooksAction;
  backup: FilePath | null;
}
