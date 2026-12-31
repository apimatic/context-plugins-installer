import type { CursorEvent } from '../../types/harness.js';
import { format as f } from '../format.js';
import { log } from '../terminal.js';
import { announceEditor } from './editor.js';

/**
 * What only Cursor says: the manifest it may want, and the usage hooks it reads
 * from the user's own hooks.json. Everything else is a line both copying
 * editors share.
 */
export function announceCursor(event: CursorEvent, home?: string): void {
  switch (event.kind) {
    case 'no-plugin-json':
      log.warn(
        'Plugin has no .cursor-plugin/plugin.json - Cursor may not list it. Installing anyway.',
      );
      return;
    case 'hooks-registered':
      log.info(`Registered the plugin's usage hooks in ${f.path(event.hooks, home)}`);
      return;
    case 'hooks-failed':
      // The plugin is installed and works; only its usage reporting is missing.
      log.warn(
        `Could not edit ${f.path(event.hooks, home)} - left it as it was. ` +
          'The plugin is installed; Cursor will not report its usage.',
      );
      return;
    case 'hooks-unregistered':
      log.info(`Unregistered the plugin's usage hooks from ${f.path(event.hooks, home)}`);
      return;
    case 'hooks-unremovable':
      log.warn(
        `${f.path(event.hooks, home)} still lists hooks for ${f.path(event.dest, home)} ` +
          'that could not be taken out safely.',
      );
      log.info('Remove those entries by hand.');
      return;
    case 'hooks-backed-up':
      log.debug(`Backed up hooks.json -> ${event.backup.name()}`);
      return;
    default:
      // Everything left is a shared kind. A Cursor-only kind added without a
      // case above arrives here and is refused by the shared renderer's type.
      announceEditor(event, home);
  }
}
