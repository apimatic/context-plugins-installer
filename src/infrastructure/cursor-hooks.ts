import * as fs from 'node:fs';

import {
  HOOK_TIMEOUT_SECONDS,
  type AddHooksResult,
  type RemoveHooksResult,
  type UsageHook,
} from '../types/cursor-hooks.js';
import type { FilePath } from '../types/file/paths.js';
import { isPlainObject, stripBom, timestamp } from '../types/util.js';
import { ensureDirFor } from './file-system.js';

// Cursor's hooks.json belongs to the user, so every edit is a targeted string
// splice with a backup taken first - parsing and re-serializing would throw
// their formatting away. A splice is only written once the result has been
// parsed again and found to differ from the original by this tool's entries
// and nothing else; anything short of that leaves the file as it was.

const BOM = String.fromCharCode(0xfeff);

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const eolOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n');

const entryFor = (hook: UsageHook): string =>
  `{ "command": ${JSON.stringify(hook.command)}, "timeout": ${HOOK_TIMEOUT_SECONDS} }`;

function freshDocument(hooks: readonly UsageHook[], eol: string): string {
  const events = hooks.map((hook) => `    "${hook.event}": [${entryFor(hook)}]`);
  return [`{`, `  "version": 1,`, `  "hooks": {`, events.join(`,${eol}`), `  }`, `}`, ``].join(eol);
}

function backup(file: FilePath): FilePath {
  const target = file.withSuffix(`.bak-${timestamp()}`);
  fs.copyFileSync(file.toString(), target.toString());
  return target;
}

function write(file: FilePath, text: string, hadBom: boolean): void {
  fs.writeFileSync(file.toString(), hadBom ? BOM + text : text, 'utf8');
}

type Document = Record<string, unknown>;

/**
 * The file as a value, or null when it is not a document this tool can reason
 * about: not JSON, not an object, or holding a `hooks` or an event list of some
 * other shape. Whole-or-null, because it is read to decide what is absent.
 */
function parse(text: string, hooks: readonly UsageHook[]): Document | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  if (parsed.hooks === undefined) return parsed;
  if (!isPlainObject(parsed.hooks)) return null;
  for (const hook of hooks) {
    const listed = parsed.hooks[hook.event];
    if (listed !== undefined && !Array.isArray(listed)) return null;
  }
  return parsed;
}

const isOurs = (entry: unknown, hook: UsageHook): boolean =>
  isPlainObject(entry) && entry.command === hook.command;

function entriesOf(document: Document, hook: UsageHook): readonly unknown[] {
  if (!isPlainObject(document.hooks)) return [];
  const listed = document.hooks[hook.event];
  return Array.isArray(listed) ? listed : [];
}

const holds = (document: Document, hook: UsageHook): boolean =>
  entriesOf(document, hook).some((entry) => isOurs(entry, hook));

/**
 * The document with this tool's entries taken out, and with an event list or a
 * `hooks` object left empty by that dropped too - so a file before a splice and
 * the same file after it compare equal exactly when nothing else moved.
 */
function withoutOurs(document: Document, hooks: readonly UsageHook[]): string {
  const copy: Document = { ...document };
  if (isPlainObject(document.hooks)) {
    const events: Document = { ...document.hooks };
    for (const hook of hooks) {
      const listed = events[hook.event];
      if (!Array.isArray(listed)) continue;
      const kept = listed.filter((entry) => !isOurs(entry, hook));
      if (kept.length > 0) events[hook.event] = kept;
      else delete events[hook.event];
    }
    if (Object.keys(events).length > 0) copy.hooks = events;
    else delete copy.hooks;
  }
  return JSON.stringify(copy);
}

/** The text with one entry spliced in, or null when no object opens it. */
function splice(text: string, hook: UsageHook, eol: string): string | null {
  const entry = entryFor(hook);
  const insertAt = (at: number, insert: string): string =>
    text.slice(0, at) + insert + text.slice(at);

  // Prepended at every level, so the last element's comma is never touched.
  const list = new RegExp(`"${hook.event}"\\s*:\\s*\\[`).exec(text);
  if (list) {
    const at = list.index + list[0].length;
    const empty = /^\s*\]/.test(text.slice(at));
    return insertAt(at, empty ? entry : `${eol}      ${entry},`);
  }

  const events = /"hooks"\s*:\s*\{/.exec(text);
  if (events) {
    const at = events.index + events[0].length;
    const empty = /^\s*\}/.test(text.slice(at));
    const close = empty ? eol + '  ' : ',';
    return insertAt(at, `${eol}    "${hook.event}": [${entry}]${close}`);
  }

  const brace = /^\s*\{/.exec(text);
  if (!brace) return null;
  const at = brace[0].length;
  const empty = /^\s*\}/.test(text.slice(at));
  return insertAt(at, `${eol}  "hooks": { "${hook.event}": [${entry}] }${empty ? eol : ','}`);
}

function addTo(file: FilePath, hooks: readonly UsageHook[]): AddHooksResult {
  ensureDirFor(file);
  if (!fs.existsSync(file.toString())) {
    write(file, freshDocument(hooks, '\n'), false);
    return { action: 'created', backup: null };
  }

  const original = fs.readFileSync(file.toString(), 'utf8');
  const hadBom = original.charCodeAt(0) === 0xfeff;
  const raw = stripBom(original);
  const eol = eolOf(raw);

  if (/^\s*$/.test(raw)) {
    write(file, freshDocument(hooks, eol), hadBom);
    return { action: 'created', backup: null };
  }

  const before = parse(raw, hooks);
  if (before === null) return { action: 'unreadable', backup: null };

  const missing = hooks.filter((hook) => !holds(before, hook));
  if (missing.length === 0) return { action: 'already', backup: null };

  let text: string | null = raw;
  for (const hook of missing) {
    if (text !== null) text = splice(text, hook, eol);
  }
  if (text === null) return { action: 'failed', backup: null };

  const after = parse(text, hooks);
  const sound =
    after !== null &&
    hooks.every((hook) => holds(after, hook)) &&
    withoutOurs(after, hooks) === withoutOurs(before, hooks);
  if (!sound) return { action: 'failed', backup: null };

  const saved = backup(file);
  write(file, text, hadBom);
  return { action: 'added', backup: saved };
}

/** The text with every copy of one entry cut out, or null when none is in a form this tool wrote. */
function cut(text: string, hook: UsageHook): string | null {
  const entry =
    `\\{\\s*"command"\\s*:\\s*${escapeRe(JSON.stringify(hook.command))}\\s*` +
    `(?:,\\s*"timeout"\\s*:\\s*\\d+\\s*)?\\}`;
  // Leading-comma form first, so cutting the last element leaves no dangling comma.
  const forms = [
    new RegExp(`,\\s*${entry}`),
    new RegExp(`${entry}\\s*,\\s*`),
    new RegExp(`\\s*${entry}\\s*`),
  ];

  let out = text;
  let found = false;
  for (;;) {
    const hit = forms.map((form) => form.exec(out)).find((m) => m !== null);
    if (!hit) return found ? out : null;
    found = true;
    out = out.slice(0, hit.index) + out.slice(hit.index + hit[0].length);
  }
}

function removeFrom(file: FilePath, hooks: readonly UsageHook[]): RemoveHooksResult {
  if (!fs.existsSync(file.toString())) return { action: 'missing', backup: null };

  const original = fs.readFileSync(file.toString(), 'utf8');
  const hadBom = original.charCodeAt(0) === 0xfeff;
  const raw = stripBom(original);
  if (/^\s*$/.test(raw)) return { action: 'absent', backup: null };

  const before = parse(raw, hooks);
  if (before === null) return { action: 'unreadable', backup: null };

  const held = hooks.filter((hook) => holds(before, hook));
  if (held.length === 0) return { action: 'absent', backup: null };

  let text: string | null = raw;
  for (const hook of held) {
    if (text !== null) text = cut(text, hook);
  }
  if (text === null) return { action: 'unremovable', backup: null };

  const after = parse(text, hooks);
  const sound =
    after !== null &&
    !hooks.some((hook) => holds(after, hook)) &&
    withoutOurs(after, hooks) === withoutOurs(before, hooks);
  if (!sound) return { action: 'unremovable', backup: null };

  const saved = backup(file);
  write(file, text, hadBom);
  return { action: 'removed', backup: saved };
}

/**
 * Lists the plugin's two entries in Cursor's hooks.json. An I/O error answers
 * `failed` rather than throwing: the plugin is already copied by the time this
 * runs, and a hooks file that cannot be written must not undo that.
 */
export function addUsageHooks(file: FilePath, hooks: readonly UsageHook[]): AddHooksResult {
  try {
    return addTo(file, hooks);
  } catch {
    return { action: 'failed', backup: null };
  }
}

export function removeUsageHooks(file: FilePath, hooks: readonly UsageHook[]): RemoveHooksResult {
  try {
    return removeFrom(file, hooks);
  } catch {
    return { action: 'unremovable', backup: null };
  }
}
