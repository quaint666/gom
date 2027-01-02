/** One person's browser replacing its keys, over the harness's server. */
import type { Failure, Result, Sealed } from '../Scripts/api.js';
import { beginReplace, type ReplaceApi } from '../Scripts/e2e/replace.js';
import { toBase64 } from '../Scripts/keys/crypto.js';
import { CHAT, Server, session, sessionApi, type Owner } from './e2e-harness.js';
import { browser, no, ok } from './keys-fake.js';

/** A message as `from` wrote it. */
export interface Said { meta: { sender: string; clientId: string }; sealed: Sealed }
export type Device = ReturnType<typeof session>;
type Body = Parameters<ReplaceApi['replaceKeys']>[0];

/** The replacement as the server takes it, over the harness's server (its own rules are tested on the server). */
function take(server: Server, who: Owner, body: Body): Result<{ backupCode?: string } | undefined> {
  const person = server.people.get(who.id)!;
  if (body.replaces !== person.accountKey) return no('keys_changed');
  const held = [...who.backup].flatMap(([chat, rows]) => rows.map((r) => `${chat}:${r.number}`))
    .concat(server.handed.filter((h) => h.to === who.id).map((h) => `${CHAT}:${h.number}`));
  const said = new Set([...body.keys, ...body.unreadable].map((k) => `${k.conversation}:${k.number}`));
  if (held.some((k) => !said.has(k))) return no('keys_behind');
  server.people.set(who.id, {
    ...person, accountKey: body.accountKey, retiredKeys: [...person.retiredKeys, { publicKey: person.accountKey! }],
    encryptionKey: body.encryptionKey, encryptionCertificate: body.encryptionCertificate,
    devices: [...person.devices.map((d) => ({ ...d, live: false })), { ...body.device, live: true }],
  });
  who.backup.clear();
  for (const { conversation, number, sealed } of body.keys) who.backup.set(conversation, [...who.backup.get(conversation) ?? [], { number, sealed }]);
  server.handed = server.handed.filter((h) => h.to !== who.id);
  server.pins.set(who.id, new Map(body.pins.map((p) => [p.about, p.sealed])));
  return ok(undefined);
}

/** One person's browser with its keys, as Settings has it when "A device was lost or stolen" is chosen. */
export async function browserOf(server: Server, who: Owner, device: Device, stored: Said[] = []) {
  const kept = browser();
  const store = { ...kept.store, chats: () => device.kept };
  await store.save({ userId: who.id, identity: device.identity });
  const sent: Body[] = [];
  let answer: ((real: () => Result<{ backupCode?: string } | undefined>) => Result<{ backupCode?: string } | undefined> | Failure) | undefined;
  const serverKey = () => server.people.get(who.id)!.accountKey;
  const api: ReplaceApi = {
    ...sessionApi(server, who.backup, { device: device.id, person: who.id }),
    keys: async (id) => ok({
      accountKey: serverKey(), backup: { wrappedKey: '', data: '', version: 1, updatedAt: '' },
      device: server.people.get(who.id)!.devices.some((d) => d.id === id && d.live) ? 'known' : 'unknown',
    }),
    setUpKeys: async () => no('keys_exist'),
    joinDevice: async () => ok(undefined),
    startOverKeys: async () => no('keys_changed'),
    newBackup: async () => no('keys_changed'),
    conversations: async () => ok([{ id: CHAT, kind: 'direct' } as never]),
    history: async () => ok({
      messages: stored.map((m, i) => ({ id: `id-${i}`, seq: i + 1, clientId: m.meta.clientId, sender: { id: m.meta.sender }, sealed: { ...m.sealed, replyTo: null } }) as never),
      hasMore: false, lastSeq: stored.length,
    }),
    // A page of one, so that more than one page is read.
    allContentKeys: async (after) => {
      const rows = [...who.backup].flatMap(([conversation, keys]) => keys.map((k) => ({ conversation, ...k }))).sort((a, b) => a.number - b.number);
      const left = after === undefined ? rows : rows.filter((r) => r.number > after.number);
      return ok({ keys: left.slice(0, 1), more: left.length > 1 });
    },
    allHandovers: async (after) => {
      const rows = server.handed.filter((h) => h.to === who.id && h.number > (after?.number ?? 0)).sort((a, b) => a.number - b.number)
        .map(({ to: _, ...h }) => ({ conversation: CHAT, ...h }));
      // As the server pages them: never between two rows of one number.
      const page = rows.filter((r) => r.number === rows[0]?.number);
      return ok({ keys: page, more: rows.length > page.length });
    },
    replaceKeys: async (body) => {
      sent.push(structuredClone(body));
      const real = () => take(server, who, body);
      return answer === undefined ? real() : answer(real);
    },
  };
  return {
    api, store, sent,
    answers: (how: typeof answer) => { answer = how; },
    begin: () => beginReplace({ api, store }, who.id),
    async replace(password = 'right', newPassword = 'new') {
      const next = await beginReplace({ api, store }, who.id);
      if (!('finish' in next)) return next;
      return next.finish(password, newPassword);
    },
    /** Another device of theirs afterwards, given the new keys, with nothing kept. */
    async another(): Promise<Device> {
      const { identity } = (await store.load(who.id))!;
      const again = session(server, { ...who, accountSecret: identity.accountSecret, accountKey: toBase64(identity.accountPublic), backupKey: identity.backupKey });
      await again.start();
      return again;
    },
  };
}
