/**
 * The keys of people who have left a group, for checking what they said there and nothing else (E2E-36). They are kept here,
 * apart from the chat's people, so that nothing is ever sealed, added or listed by them, and they are never pinned: one this
 * device had not pinned is vouched for by the server alone, and their messages say so (E2E-63).
 */
import type { Person } from './trust.js';
import type { SessionApi } from './session.js';

export function createFormer(api: Pick<SessionApi, 'formerKeys'>) {
  const known = new Map<string, Person[]>();
  const asked = new Map<string, Promise<void>>();
  const find = (chat: string, id: string) => known.get(chat)?.find((p) => p.id === id);

  function read(chat: string): Promise<void> {
    let now = asked.get(chat);
    if (now === undefined) {
      now = api.formerKeys(chat).then((answer) => {
        if (!answer.ok) return;
        known.set(chat, answer.data.former.map((p) => ({
          id: p.id, accountKey: null,
          // Their key of the day is only the server's word too, so it is judged as a replaced one is.
          retiredKeys: [...p.retiredKeys, ...(p.accountKey === null ? [] : [{ publicKey: p.accountKey }])],
          devices: p.devices.map((d) => ({ id: d.id, publicKey: d.publicKey, certificate: d.certificate, live: false })),
        })));
      }).finally(() => asked.delete(chat));
      asked.set(chat, now);
    }
    return now;
  }

  return {
    has: (chat: string, id: string): boolean => find(chat, id) !== undefined,
    /** Asked again for one not known yet, or a device of theirs that is not. */
    async person(chat: string, id: string, device: string): Promise<Person | null> {
      if (!find(chat, id)?.devices.some((d) => d.id === device)) await read(chat);
      return find(chat, id) ?? null;
    },
  };
}
