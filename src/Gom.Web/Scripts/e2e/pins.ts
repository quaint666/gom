/**
 * Pinned keys and verified marks that follow the person (E2E-60): kept on this device, and on the server sealed under the backup
 * key, one row for each other person. The server can hold back or return an older row, so rows are merged and never just taken:
 * each mark, unmark and approval counts up, and the higher count wins.
 */
import type { Api } from '../api.js';
import { fromBase64, toBase64, type Identity } from '../keys/crypto.js';
import type { Box } from '../keys/store.js';
import { framed } from './envelope.js';
import { pinName as name } from './opening.js';
import type { Pin } from './trust.js';

const NONCE = 12;
const peerName = (chat: string) => `peer:${chat}`;
/** What is shared: a waiting key is each device's to find again. */
const shared = ({ key, verified, earlier, mark = 0, chat }: Pin) => JSON.stringify({ key, verified, earlier, mark, chat });

export function merge(local: Pin | undefined, remote: Pin): Pin {
  if (local === undefined) return remote;
  const [mine, theirs] = [local.mark ?? 0, remote.mark ?? 0];
  const newer = theirs > mine || (theirs === mine && remote.earlier.includes(local.key)) ? remote : local;
  const earlier = [...new Set([...local.earlier, ...remote.earlier, local.key, remote.key])].filter((key) => key !== newer.key);
  const chat = local.chat ?? remote.chat;
  return { ...newer, earlier, ...(chat === undefined ? {} : { chat }) };
}

export function createPins(deps: { api: Pick<Api, 'keptPins' | 'keepPin'>; identity: Identity; userId: string; box: Box }) {
  const { api, identity, userId, box } = deps;
  /** Each row as the server last had it, as far as this device knows. */
  const there = new Map<string, string>();
  let first: Promise<void> | undefined;

  const backupKey = () => crypto.subtle.importKey('raw', identity.backupKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const bound = (person: string) => framed('gom/pin/v1', userId, person);

  async function seal(person: string, pin: Pin): Promise<string> {
    const nonce = crypto.getRandomValues(new Uint8Array(NONCE));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: bound(person) }, await backupKey(), new TextEncoder().encode(shared(pin))));
    return toBase64(new Uint8Array([...nonce, ...sealed]));
  }

  /** Sends what the server does not have yet; one not sent is tried again at the next chance. */
  async function send(person: string, pin: Pin): Promise<void> {
    const plain = shared(pin);
    // A row about oneself is worth keeping only for the keys had before.
    if ((person === userId && pin.earlier.length === 0) || there.get(person) === plain) return;
    const sent = await api.keepPin(person, { accountKey: toBase64(identity.accountPublic), sealed: await seal(person, pin) });
    if (sent.ok) there.set(person, plain);
  }

  /** Takes in what the person's other devices have kept, and says who it is about. */
  async function follow(): Promise<string[]> {
    const rows = await api.keptPins();
    if (!rows.ok) return [];
    const key = await backupKey();
    there.clear();
    for (const { about, sealed } of rows.data.pins) {
      const whole = fromBase64(sealed);
      try {
        const opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: whole.slice(0, NONCE), additionalData: bound(about) }, key, whole.slice(NONCE));
        const remote = JSON.parse(new TextDecoder().decode(opened)) as Pin;
        there.set(about, shared(remote));
        await box.put(name(about), merge(await box.get<Pin>(name(about)), remote));
        // Who the other one of that chat is, as another of the person's devices first saw it (E2E-70).
        if (remote.chat !== undefined && await box.get(peerName(remote.chat)) === undefined) await box.put(peerName(remote.chat), about);
      } catch { /* changed, or not sealed under this key: passed over */ }
    }
    return rows.data.pins.map((row) => row.about);
  }

  /** The others' rows are read before the first one is used, so a new device does not trust the server first. */
  const ready = () => first ??= follow().then(() => undefined, () => { first = undefined; });

  return {
    follow,
    seal,
    async pin(person: string): Promise<Pin | undefined> {
      await ready();
      return box.get<Pin>(name(person));
    },
    async peer(chat: string): Promise<string | undefined> {
      await ready();
      return box.get<string>(peerName(chat));
    },
    savePeer: (chat: string, person: string): Promise<void> => box.put(peerName(chat), person),
    async save(person: string, pin: Pin): Promise<void> {
      await box.put(name(person), pin);
      await send(person, pin).catch(() => undefined);
    },
  };
}
