/**
 * Passing a file on from or into an encrypted chat (E2E-97). The server can copy only what it can read, for a chat it can read: here
 * this device fetches the file (opening a sealed one) and sends it up again, made ready and sealed as one picked for that chat is.
 */
import type { Api, Attachment, Failure, HeldAttachment, Result } from '../api.js';
import { fromBase64, type Bytes } from '../keys/crypto.js';
import { openBlob } from './blob.js';

export interface PassDeps {
  api: Api;
  /** What goes there is sealed. A failure where nothing says what kind of chat it is. */
  isSealed(conversation: string): Promise<boolean | Failure>;
  /** Sends a file into a conversation as one the person picked, sealing it where that chat is encrypted. */
  upload(conversation: string, file: File, poster: Blob | null): Promise<Result<Attachment>>;
}

export function createPass(deps: PassDeps) {
  const { api } = deps;
  /** The files of the messages and lists this page has read, by id: what is passed on is one of them. */
  const known = new Map<string, HeldAttachment>();

  /** Its bytes, or its small version's, as they were before any sealing. */
  async function bytes(source: HeldAttachment, small: boolean): Promise<Result<Bytes>> {
    if (!('sealed' in source)) return api.sealedBytes(source.id, small);
    const part = small ? source.sealed?.t : source.sealed;
    const got = part ? await api.sealedBytes(source.id, small) : null;
    if (got !== null && !got.ok) return got;
    const plain = got === null ? null : await openBlob(got.data, fromBase64(part!.k), fromBase64(part!.sha), part!.n);
    return plain === null ? { ok: false, status: 409, error: 'invalid_attachment' } : { ok: true, data: plain };
  }

  return {
    saw(files: readonly HeldAttachment[] | null | undefined): void { for (const file of files ?? []) known.set(file.id, file); },
    copy: async (conversation: string, from: string): Promise<Result<Attachment>> => {
      const source = known.get(from);
      // Readable into readable: the server copies it.
      if (source === undefined) return api.copyAttachment(conversation, from);
      const seals = await deps.isSealed(conversation);
      if (typeof seals !== 'boolean') return seals;
      if (!seals && !('sealed' in source)) return api.copyAttachment(conversation, from);
      const main = await bytes(source, false);
      if (!main.ok) return main;
      // A video's still picture goes with it; without one it is passed on all the same.
      const poster = source.kind === 'video' ? await bytes(source, true) : null;
      return deps.upload(conversation, new File([main.data], source.name), poster?.ok ? new Blob([poster.data]) : null);
    },
  };
}
