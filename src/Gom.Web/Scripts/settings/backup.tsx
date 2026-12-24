import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { say } from '../say.js';

/** Where a new backup code waits while sign-in or a reset moves on to Settings; read once, then gone. */
const KEY = 'gom.backup-code';

export const keepBackupCode = (code: string): void => { sessionStorage.setItem(KEY, code); };

export function takeBackupCode(): string | null {
  const code = sessionStorage.getItem(KEY);
  if (code !== null) sessionStorage.removeItem(KEY);
  return code;
}

/** The new backup code, shown this once: in groups of four, to copy or write down. */
export function BackupCodeCard({ code, done }: { code: string; done: () => void }) {
  const [copied, setCopied] = useState('');
  const card = useRef<HTMLDivElement>(null);
  // It may appear far from the button that made it.
  useLayoutEffect(() => { card.current?.scrollIntoView?.({ block: 'center' }); }, [code]);
  const grouped = code.replace(/(.{4})/g, '$1 ').trim();
  async function copy(): Promise<void> {
    try { await navigator.clipboard.writeText(grouped); setCopied(say.friends.copied); } catch { setCopied(say.friends.copyFailed); }
  }
  return (
    <div class="card" data-backup-code="" data-shown-once="" ref={card}>
      <h3>{say.settings.backupTitle}</h3>
      <p class="key"><code>{grouped}</code></p>
      <p class="hint">{say.settings.backupNote}</p>
      <button class="btn secondary" type="button" data-backup-copy="" onClick={() => void copy()}>{say.settings.backupCopy}</button>
      <button class="btn" type="button" data-backup-done="" onClick={done}>{say.settings.backupDone}</button>
      <p class="hint" role="status">{copied}</p>
    </div>
  );
}
