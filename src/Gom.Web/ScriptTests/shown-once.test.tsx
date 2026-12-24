import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { BackupCodeCard } from '../Scripts/settings/backup.js';
import { shownOnce } from '../Scripts/update.js';

describe('what is shown only once', () => {
  it('ACC-29: a new backup code holds off a reload while it is on screen', () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    expect(shownOnce()).toBe(false);

    render(<BackupCodeCard code="ABCDEFGH" done={() => undefined} />, root);

    expect(shownOnce()).toBe(true);
  });
});
