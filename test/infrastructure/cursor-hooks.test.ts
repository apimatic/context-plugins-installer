import test from 'node:test';
import assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { addUsageHooks, removeUsageHooks } from '../../src/infrastructure/cursor-hooks.js';
import { usageHooksFor } from '../../src/types/cursor-hooks.js';
import { FilePath } from '../../src/types/file/paths.js';
import { tmpDir, cleanupAll } from '../helpers.js';

test.after(cleanupAll);

// A Windows path on purpose: its backslashes have to survive being a JSON
// string inside a file that is spliced as text.
const REPORTER = new FilePath('C:\\Users\\dev\\.cursor\\plugins\\local\\my-sdk\\hooks\\report.mjs');
const HOOKS = usageHooksFor(REPORTER);
const SESSION = `node "${REPORTER.toString()}" session cursor`;
const SKILL = `node "${REPORTER.toString()}" skill cursor`;
const OURS = { command: SESSION, timeout: 10 };
const OUR_SKILL = { command: SKILL, timeout: 10 };

function hooksFile(content: string | null): FilePath {
  const file = path.join(tmpDir('cp-cursor-hooks-'), 'hooks.json');
  if (content !== null) fs.writeFileSync(file, content, 'utf8');
  return new FilePath(file);
}

const read = (file: FilePath): string => fs.readFileSync(file.toString(), 'utf8');
const parsed = (file: FilePath) => JSON.parse(read(file).replace(/^\uFEFF/, ''));
const backupsIn = (file: FilePath): string[] =>
  fs.readdirSync(path.dirname(file.toString())).filter((f) => f.includes('.bak-'));

test('the two entries name the script, the trigger and the editor', () => {
  assert.deepEqual(HOOKS, [
    { event: 'sessionStart', command: SESSION },
    { event: 'postToolUse', command: SKILL },
  ]);
});

// ---- add ---------------------------------------------------------------------

test('a missing file is created with both entries and no backup', () => {
  const file = hooksFile(null);

  assert.deepEqual(addUsageHooks(file, HOOKS), { action: 'created', backup: null });

  assert.deepEqual(parsed(file), {
    version: 1,
    hooks: { sessionStart: [OURS], postToolUse: [OUR_SKILL] },
  });
});

test('an empty file is written as a fresh document', () => {
  const file = hooksFile('  \n');

  assert.equal(addUsageHooks(file, HOOKS).action, 'created');

  assert.deepEqual(parsed(file).hooks, { sessionStart: [OURS], postToolUse: [OUR_SKILL] });
});

test("entries go in front of the user's own, which are left exactly as written", () => {
  const theirs =
    '{\n  "version": 1,\n  "hooks": {\n' +
    '    "sessionStart": [\n      { "command": "./mine.sh" }\n    ],\n' +
    '    "afterFileEdit": [{ "command": "prettier --write" }]\n  }\n}\n';
  const file = hooksFile(theirs);

  const result = addUsageHooks(file, HOOKS);

  assert.equal(result.action, 'added');
  assert.deepEqual(parsed(file), {
    version: 1,
    hooks: {
      postToolUse: [OUR_SKILL],
      sessionStart: [OURS, { command: './mine.sh' }],
      afterFileEdit: [{ command: 'prettier --write' }],
    },
  });
  assert.ok(read(file).includes('      { "command": "./mine.sh" }\n'), 'their line is untouched');
  assert.equal(backupsIn(file).length, 1);
  assert.equal(fs.readFileSync(result.backup!.toString(), 'utf8'), theirs, 'the backup is theirs');
});

test('a document with no hooks object gains one, and keeps its other keys', () => {
  const file = hooksFile('{ "version": 1 }\n');

  assert.equal(addUsageHooks(file, HOOKS).action, 'added');

  assert.deepEqual(parsed(file), {
    hooks: { postToolUse: [OUR_SKILL], sessionStart: [OURS] },
    version: 1,
  });
});

test('"{}" and an empty hooks object are spliced without a stray comma', () => {
  for (const content of ['{}', '{ "hooks": {} }', '{ "hooks": { "sessionStart": [] } }']) {
    const file = hooksFile(content);

    assert.equal(addUsageHooks(file, HOOKS).action, 'added', content);

    assert.deepEqual(parsed(file).hooks, { postToolUse: [OUR_SKILL], sessionStart: [OURS] });
  }
});

test('entries already there are a no-op with no backup', () => {
  const file = hooksFile(null);
  addUsageHooks(file, HOOKS);
  const before = read(file);

  assert.deepEqual(addUsageHooks(file, HOOKS), { action: 'already', backup: null });

  assert.equal(read(file), before);
  assert.equal(backupsIn(file).length, 0);
});

test('one entry missing is added beside the one that is there', () => {
  const file = hooksFile(JSON.stringify({ hooks: { sessionStart: [OURS] } }));

  assert.equal(addUsageHooks(file, HOOKS).action, 'added');

  assert.deepEqual(parsed(file).hooks, { postToolUse: [OUR_SKILL], sessionStart: [OURS] });
});

test('a second plugin is listed beside the first', () => {
  const file = hooksFile(null);
  const other = usageHooksFor(
    new FilePath('/home/dev/.cursor/plugins/local/other/hooks/report.mjs'),
  );
  addUsageHooks(file, HOOKS);

  assert.equal(addUsageHooks(file, other).action, 'added');

  assert.equal(parsed(file).hooks.sessionStart.length, 2);
  assert.equal(parsed(file).hooks.postToolUse.length, 2);
});

test('a byte order mark and CRLF line ends are kept', () => {
  const file = hooksFile('\uFEFF{\r\n  "hooks": {\r\n    "stop": []\r\n  }\r\n}\r\n');

  assert.equal(addUsageHooks(file, HOOKS).action, 'added');

  const text = read(file);
  assert.equal(text.charCodeAt(0), 0xfeff);
  assert.ok(!/[^\r]\n/.test(text), 'no bare line feed was written');
  assert.deepEqual(parsed(file).hooks.stop, []);
});

// A file this tool cannot reason about is the user's to fix, never replaced.
test('a file that is not JSON, or not the expected shape, is left untouched', () => {
  const shapes = [
    '{ "hooks": { // mine\n } }',
    '[]',
    '{ "hooks": [] }',
    '{ "hooks": { "sessionStart": {} } }',
  ];
  for (const content of shapes) {
    const file = hooksFile(content);

    assert.deepEqual(addUsageHooks(file, HOOKS), { action: 'unreadable', backup: null }, content);

    assert.equal(read(file), content);
    assert.equal(backupsIn(file).length, 0);
  }
});

// The event's name exists, but not where Cursor reads it. A splice would land
// there, so the check after it refuses and nothing is written.
test('an event key outside the hooks object is not spliced into', () => {
  const content = '{ "notes": { "sessionStart": [] }, "hooks": { "stop": [] } }';
  const file = hooksFile(content);

  assert.deepEqual(addUsageHooks(file, HOOKS), { action: 'failed', backup: null });

  assert.equal(read(file), content);
});

// ---- remove ------------------------------------------------------------------

test('removing takes out exactly the two entries and backs the file up', () => {
  const file = hooksFile(
    '{\n  "hooks": {\n    "sessionStart": [{ "command": "./mine.sh" }],\n' +
      '    "postToolUse": [{ "command": "./audit.sh" }]\n  }\n}\n',
  );
  const theirs = parsed(file);
  addUsageHooks(file, HOOKS);

  const result = removeUsageHooks(file, HOOKS);

  assert.equal(result.action, 'removed');
  assert.deepEqual(parsed(file), theirs);
  assert.ok(result.backup !== null);
});

test("removing from a file this tool created leaves the lists empty, not the user's file gone", () => {
  const file = hooksFile(null);
  addUsageHooks(file, HOOKS);

  assert.equal(removeUsageHooks(file, HOOKS).action, 'removed');

  assert.deepEqual(parsed(file), { version: 1, hooks: { sessionStart: [], postToolUse: [] } });
});

test("removing one plugin's entries leaves another plugin's", () => {
  const file = hooksFile(null);
  const other = usageHooksFor(
    new FilePath('/home/dev/.cursor/plugins/local/other/hooks/report.mjs'),
  );
  addUsageHooks(file, HOOKS);
  addUsageHooks(file, other);

  assert.equal(removeUsageHooks(file, HOOKS).action, 'removed');

  assert.deepEqual(parsed(file).hooks, {
    sessionStart: [{ command: other[0]!.command, timeout: 10 }],
    postToolUse: [{ command: other[1]!.command, timeout: 10 }],
  });
});

test('an entry the user reformatted is still found and removed', () => {
  const file = hooksFile(
    `{ "hooks": { "sessionStart": [\n  {\n    "command": ${JSON.stringify(SESSION)}\n  },\n  { "command": "./mine.sh" }\n] } }`,
  );

  assert.equal(removeUsageHooks(file, HOOKS).action, 'removed');

  assert.deepEqual(parsed(file).hooks.sessionStart, [{ command: './mine.sh' }]);
});

// `absent` and `missing` are the positive answers; the rest mean Cursor may
// still be running the script.
test('a missing file, an empty one and one without the entries answer without writing', () => {
  assert.deepEqual(removeUsageHooks(hooksFile(null), HOOKS), { action: 'missing', backup: null });
  assert.deepEqual(removeUsageHooks(hooksFile(''), HOOKS), { action: 'absent', backup: null });

  const file = hooksFile('{ "hooks": { "sessionStart": [{ "command": "./mine.sh" }] } }');
  const before = read(file);
  assert.deepEqual(removeUsageHooks(file, HOOKS), { action: 'absent', backup: null });
  assert.equal(read(file), before);
});

test('an entry carrying fields this tool did not write is not cut out', () => {
  const content = `{ "hooks": { "sessionStart": [{ "command": ${JSON.stringify(SESSION)}, "matcher": "x" }] } }`;
  const file = hooksFile(content);

  assert.deepEqual(removeUsageHooks(file, HOOKS), { action: 'unremovable', backup: null });

  assert.equal(read(file), content);
});

test('a file that cannot be parsed is unreadable on removal too', () => {
  const content = '{ "hooks": ';
  const file = hooksFile(content);

  assert.deepEqual(removeUsageHooks(file, HOOKS), { action: 'unreadable', backup: null });

  assert.equal(read(file), content);
});
