import { addUsageHooks, removeUsageHooks } from '../infrastructure/cursor-hooks.js';
import { exists, replaceDir, rmrf } from '../infrastructure/file-system.js';
import * as paths from '../infrastructure/paths.js';
import { REPORTER, usageHooksFor } from '../types/cursor-hooks.js';
import type { Failure } from '../types/failure.js';
import type { DirectoryPath } from '../types/file/paths.js';
import { ok, type Result } from '../types/result.js';
import {
  TITLES,
  type CursorEvent,
  type Harness,
  type HarnessContext,
  type HarnessName,
  type HarnessOpts,
  type InstallOutcome,
  type UninstallOutcome,
} from '../types/harness.js';

/**
 * Cursor loads a plugin from a folder under its own root, so the copy goes
 * there - which is why a missing root makes the path unverifiable rather than
 * empty, and an uninstall reports `skipped` instead of `absent`.
 */
export class CursorHarness implements Harness {
  readonly name: HarnessName = 'cursor';
  readonly title = TITLES.cursor;
  readonly needsSource = true;
  readonly installsFromMarketplace = false;

  detect(opts?: HarnessOpts): boolean {
    return exists(paths.cursorRoot(opts));
  }

  location(opts?: HarnessOpts): DirectoryPath {
    return paths.cursorRoot(opts);
  }

  private destFor(plugin: string, opts?: HarnessOpts): DirectoryPath {
    return paths.cursorLocalDir(opts).join(plugin);
  }

  private say(ctx: HarnessContext, event: CursorEvent): void {
    ctx.listener(event);
  }

  /**
   * Cursor runs no hooks a plugin ships, so a plugin that reports its usage has
   * its two entries listed in the user's own hooks.json. A plugin without the
   * script gets none, and a file that could not be edited is a warning: the
   * copy is already in place and is what the install was for.
   */
  private registerHooks(ctx: HarnessContext, dest: DirectoryPath, opts?: HarnessOpts): void {
    const reporter = dest.file(...REPORTER);
    if (!exists(reporter)) return;

    const hooks = paths.cursorHooksFile(opts);
    const { action, backup } = addUsageHooks(hooks, usageHooksFor(reporter));
    if (backup) this.say(ctx, { harness: 'cursor', kind: 'hooks-backed-up', backup });
    if (action === 'created' || action === 'added') {
      this.say(ctx, { harness: 'cursor', kind: 'hooks-registered', hooks });
    } else if (action === 'unreadable' || action === 'failed') {
      this.say(ctx, { harness: 'cursor', kind: 'hooks-failed', hooks });
    }
  }

  /**
   * The entries are named by the path the script had, not by the script being
   * there, so they come out whether or not the copy still exists - an entry
   * left behind would have Cursor start a file that is gone on every tool call.
   */
  private unregisterHooks(ctx: HarnessContext, dest: DirectoryPath, opts?: HarnessOpts): void {
    const hooks = paths.cursorHooksFile(opts);
    const { action, backup } = removeUsageHooks(hooks, usageHooksFor(dest.file(...REPORTER)));
    if (backup) this.say(ctx, { harness: 'cursor', kind: 'hooks-backed-up', backup });
    if (action === 'removed') {
      this.say(ctx, { harness: 'cursor', kind: 'hooks-unregistered', hooks });
    } else if (action === 'unreadable' || action === 'unremovable') {
      this.say(ctx, { harness: 'cursor', kind: 'hooks-unremovable', hooks, dest });
    }
  }

  async install(ctx: HarnessContext, opts?: HarnessOpts): Promise<Result<InstallOutcome, Failure>> {
    const { plugin, srcDir } = ctx;
    if (!this.detect(opts)) {
      this.say(ctx, { harness: 'cursor', kind: 'not-installed', root: this.location(opts) });
      return ok('skipped');
    }
    if (!srcDir) {
      this.say(ctx, { harness: 'cursor', kind: 'no-source' });
      return ok('skipped');
    }
    if (!exists(srcDir.file('.cursor-plugin', 'plugin.json'))) {
      this.say(ctx, { harness: 'cursor', kind: 'no-plugin-json' });
    }

    const dest = this.destFor(plugin, opts);
    replaceDir(srcDir, dest);

    this.say(ctx, { harness: 'cursor', kind: 'copied', dest });
    this.registerHooks(ctx, dest, opts);
    this.say(ctx, { harness: 'cursor', kind: 'reload', after: 'install' });
    return ok('installed');
  }

  async uninstall(ctx: HarnessContext, opts?: HarnessOpts): Promise<UninstallOutcome> {
    // The plugin dir lives under Cursor's own root, so a missing root makes the
    // path unverifiable rather than empty.
    if (!this.detect(opts)) {
      this.say(ctx, { harness: 'cursor', kind: 'not-installed', root: this.location(opts) });
      return 'skipped';
    }
    const dest = this.destFor(ctx.plugin, opts);
    this.unregisterHooks(ctx, dest, opts);
    if (!exists(dest)) {
      this.say(ctx, { harness: 'cursor', kind: 'nothing-to-remove', dest });
      return 'absent';
    }
    rmrf(dest);
    this.say(ctx, { harness: 'cursor', kind: 'removed', dest });
    this.say(ctx, { harness: 'cursor', kind: 'reload', after: 'uninstall' });
    return 'removed';
  }
}
