/**
 * Passing earlier keys on, both ways (docs/encryption.md §7): a member's device seals to another the keys they have no copy of,
 * and takes what was handed to it. In a group only between those its keys list, and never a key from before the receiver's first
 * number (E2E-86). A handed key is a claim: it is kept only once it opens something of its number, and every one handed for that
 * number is tried, so that one member's wrong key does not stand in another's way.
 */
import { fromBase64, toBase64, type Bytes, type Identity } from '../keys/crypto.js';
import type { Box } from '../keys/store.js';
import type { ChatStore } from './chat.js';
import { givable, openKey, sealKey } from './handover.js';
import type { MemberList } from './list.js';
import { contentName, type Kept } from './opening.js';
import type { Person } from './trust.js';
import type { SessionApi } from './session.js';

/** The most keys one request hands over, as the server takes them. */
const AT_ONCE = 100;
const absentName = (chat: string, person: string) => `absent:${chat}:${person}`;

/** What the server says a person lacks, a one-to-one chat's as numbers and a group's as ranges, from `first` on. */
function numbers(lacks: Person['lacks'], first: number): number[] {
  return (lacks ?? []).flatMap((part) => {
    const [from, to] = typeof part === 'number' ? [part, part] : part;
    return Array.from({ length: Math.max(0, to - Math.max(from, first) + 1) }, (_, i) => Math.max(from, first) + i);
  });
}

export function createHanding(deps: {
  api: Pick<SessionApi, 'handKeys' | 'handovers'>; identity: Identity; userId: string; box: Box; store: Pick<ChatStore, 'keep' | 'pin'>;
  /** The keys of this chat in the person's backup, brought here. */
  fromBackup(chat: string): Promise<void>;
  /** The key of a device of someone who is in the chat now; null otherwise: what one who has left handed over is not taken. */
  signer(chat: string, from: string, device: string): Promise<Bytes | null>;
  /** Earlier keys of this chat were handed to this person: the others are told (E2E-11). */
  given?: ((chat: string, person: string) => unknown) | undefined;
}) {
  const { api, identity, userId, box, store } = deps;
  const asked = new Map<string, ReturnType<SessionApi['handovers']>>();

  /** Gives each the keys they have no other way to (E2E-56). `list`: a group's. What is not sent is tried again next time. */
  async function give(chat: string, people: Person[], list?: MemberList): Promise<void> {
    for (const person of people) {
      const entry = list?.people.get(person.id);
      if (person.id === userId || (list !== undefined && entry === undefined)) continue;
      // Remembered, to say so once they have come and been given the keys.
      if (!person.accountKey) { await box.put(absentName(chat, person.id), true); continue; }
      const lacks = numbers(person.lacks, entry?.first ?? 1);
      if (lacks.length === 0) continue;
      const pin = await store.pin(person.id);
      // In a group only under the account key its list holds (E2E-82).
      if (entry !== undefined && entry.key !== pin?.key) continue;
      const recipient = givable(person, pin, fromBase64);
      if (recipient === null) continue;
      // A device that joined since holds only the newer ones itself: the rest are in the person's backup.
      for (const number of lacks) if (await box.get(contentName(chat, number)) === undefined) { await deps.fromBackup(chat); break; }
      const keys: { number: number; sealed: string; signature: string }[] = [];
      for (const number of lacks) {
        const kept = await box.get<Kept>(contentName(chat, number));
        if (kept === undefined) continue;
        const out = await sealKey(recipient, { chat, to: person.id, number }, kept.key, identity.deviceSecret);
        keys.push({ number, sealed: toBase64(out.sealed), signature: toBase64(out.signature) });
        if (keys.length === AT_ONCE) break;
      }
      if (keys.length === 0) continue;
      const sent = await api.handKeys(chat, { to: person.id, accountKey: person.accountKey, keys });
      if (sent.ok && await box.get<boolean>(absentName(chat, person.id)) === true) {
        await box.put(absentName(chat, person.id), false);
        await deps.given?.(chat, person.id);
      }
    }
  }

  /** The first key handed to this person for that number that `fits` what it is wanted for, kept; null: none does. */
  async function take(chat: string, number: number, fits: (key: Bytes) => Promise<boolean>): Promise<Bytes | null> {
    // Many messages are opened at once: they share one request.
    let now = asked.get(chat);
    if (now === undefined) asked.set(chat, now = api.handovers(chat).finally(() => asked.delete(chat)));
    const rows = await now;
    if (!rows.ok) return null;
    for (const row of rows.data.keys) {
      if (row.number !== number) continue;
      const signer = await deps.signer(chat, row.from, row.device);
      if (signer === null) continue;
      let key: Bytes | null;
      // One that cannot even be read is passed over like one that does not open: the next may be good.
      try { key = await openKey(identity.accountSecret, { chat, to: userId, number }, fromBase64(row.sealed), fromBase64(row.signature), signer); }
      catch { continue; }
      if (key === null || !await fits(key)) continue;
      await store.keep(chat, number, key);
      return key;
    }
    return null;
  }

  return { give, take };
}
