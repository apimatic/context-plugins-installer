import test from 'node:test';
import assert from 'node:assert';

import * as paths from '../../src/infrastructure/paths.js';
import type { PathOpts } from '../../src/types/env.js';

// The cross-platform table from the distribution plan, asserted from any host.
const WIN: PathOpts = {
  platform: 'win32',
  home: 'C:\\Users\\dev',
  env: { APPDATA: 'C:\\Users\\dev\\AppData\\Roaming' },
};
const MAC: PathOpts = { platform: 'darwin', home: '/Users/dev', env: {} };
const LINUX: PathOpts = { platform: 'linux', home: '/home/dev', env: {} };

test('VS Code user dir: Windows', () => {
  assert.equal(paths.vscodeUserDir(WIN).toString(), 'C:\\Users\\dev\\AppData\\Roaming\\Code\\User');
  assert.equal(
    paths.vscodeSettingsPath(WIN).toString(),
    'C:\\Users\\dev\\AppData\\Roaming\\Code\\User\\settings.json',
  );
});

test('VS Code user dir: macOS', () => {
  assert.equal(
    paths.vscodeUserDir(MAC).toString(),
    '/Users/dev/Library/Application Support/Code/User',
  );
});

test('VS Code user dir: Linux', () => {
  assert.equal(paths.vscodeUserDir(LINUX).toString(), '/home/dev/.config/Code/User');
});

test('VS Code user dir: Linux honours XDG_CONFIG_HOME', () => {
  assert.equal(
    paths.vscodeUserDir({ ...LINUX, env: { XDG_CONFIG_HOME: '/home/dev/xdg' } }).toString(),
    '/home/dev/xdg/Code/User',
  );
});

test('Windows falls back to the default APPDATA location when the variable is unset', () => {
  assert.equal(
    paths.vscodeUserDir({ ...WIN, env: {} }).toString(),
    'C:\\Users\\dev\\AppData\\Roaming\\Code\\User',
  );
});

test('Cursor local plugin dir is the same shape on all three platforms', () => {
  assert.equal(paths.cursorLocalDir(WIN).toString(), 'C:\\Users\\dev\\.cursor\\plugins\\local');
  assert.equal(paths.cursorLocalDir(MAC).toString(), '/Users/dev/.cursor/plugins/local');
  assert.equal(paths.cursorLocalDir(LINUX).toString(), '/home/dev/.cursor/plugins/local');
});

test("Cursor's hooks file is the user's own, under its root, and follows CP_CURSOR_DIR", () => {
  assert.equal(paths.cursorHooksFile(WIN).toString(), 'C:\\Users\\dev\\.cursor\\hooks.json');
  assert.equal(paths.cursorHooksFile(MAC).toString(), '/Users/dev/.cursor/hooks.json');
  assert.equal(paths.cursorHooksFile(LINUX).toString(), '/home/dev/.cursor/hooks.json');
  assert.equal(
    paths.cursorHooksFile({ ...LINUX, env: { CP_CURSOR_DIR: '/tmp/cursor' } }).toString(),
    '/tmp/cursor/hooks.json',
  );
});

test('Codex home is ~/.codex on all three platforms', () => {
  assert.equal(paths.codexHome(WIN).toString(), 'C:\\Users\\dev\\.codex');
  assert.equal(paths.codexHome(MAC).toString(), '/Users/dev/.codex');
  assert.equal(paths.codexHome(LINUX).toString(), '/home/dev/.codex');
});

// CODEX_HOME rather than a CP_* variable of our own: it is what the `codex`
// binary reads, so one override moves this program's view and the CLI's together.
test('Codex home honours CODEX_HOME, the variable the codex CLI itself reads', () => {
  assert.equal(paths.codexHome({ ...LINUX, env: { CODEX_HOME: '/tmp/cx' } }).toString(), '/tmp/cx');
  assert.equal(paths.codexHome({ ...WIN, env: { CODEX_HOME: 'D:\\cx' } }).toString(), 'D:\\cx');
  assert.equal(
    paths.codexHome({ ...LINUX, env: { CODEX_HOME: '' } }).toString(),
    '/home/dev/.codex',
  );
});

test('a Codex plugin is cached under plugins/cache/<marketplace>/<plugin>', () => {
  assert.equal(
    paths.codexPluginCacheDir('context-plugins', 'my-sdk', WIN).toString(),
    'C:\\Users\\dev\\.codex\\plugins\\cache\\context-plugins\\my-sdk',
  );
  assert.equal(
    paths.codexPluginCacheDir('context-plugins', 'my-sdk', LINUX).toString(),
    '/home/dev/.codex/plugins/cache/context-plugins/my-sdk',
  );
});

test('state dir, manifest, and VS Code store', () => {
  assert.equal(paths.stateDir(MAC).toString(), '/Users/dev/.context-plugins');
  assert.equal(paths.manifestPath(MAC).toString(), '/Users/dev/.context-plugins/installed.json');
  assert.equal(paths.vscodeStoreDir(MAC).toString(), '/Users/dev/.context-plugins/vscode');
  assert.equal(paths.stateDir(WIN).toString(), 'C:\\Users\\dev\\.context-plugins');
});

test('CP_STATE_DIR overrides the state dir', () => {
  assert.equal(
    paths.stateDir({ ...LINUX, env: { CP_STATE_DIR: '/tmp/state' } }).toString(),
    '/tmp/state',
  );
});

test('CP_VSCODE_USER_DIR and CP_CURSOR_DIR override detection targets', () => {
  assert.equal(
    paths.vscodeUserDir({ ...LINUX, env: { CP_VSCODE_USER_DIR: '/tmp/code' } }).toString(),
    '/tmp/code',
  );
  assert.equal(
    paths.cursorRoot({ ...LINUX, env: { CP_CURSOR_DIR: '/tmp/cursor' } }).toString(),
    '/tmp/cursor',
  );
});

test('telemetry state sits next to the manifest and follows CP_STATE_DIR', () => {
  assert.equal(paths.telemetryPath(LINUX).toString(), '/home/dev/.context-plugins/telemetry.json');
  assert.equal(
    paths.telemetryPath({ ...WIN, env: { ...WIN.env, CP_STATE_DIR: 'D:\\state' } }).toString(),
    'D:\\state\\telemetry.json',
  );
});
