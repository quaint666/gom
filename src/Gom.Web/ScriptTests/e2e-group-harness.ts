/** A server that keeps a group's key steps and judges them as the real one does, and members' devices with real keys. */
import { toBase64 } from '../Scripts/keys/crypto.js';
import { syncGroup, type GroupStep, type Note, type ServerGroup } from '../Scripts/e2e/group.js';
import { restartGroup } from '../Scripts/e2e/restart.js';
import * as mls from '../Scripts/e2e/mls.js';
import type { Person } from '../Scripts/e2e/trust.js';
import { CHAT, device, Server, type Device } from './e2e-harness.js';

/** Ids in the form the member list holds. */
export const ALICE = 'aaaaaaaa-0000-4000-8000-000000000001', BOB = 'bbbbbbbb-0000-4000-8000-000000000002',
  CAROL = 'cccccccc-0000-4000-8000-000000000003', DAN = 'dddddddd-0000-4000-8000-000000000004';
const PER_PERSON = 5;

interface Kept { suite: number; number: number; groupInfo: string; devices: string[]; people: string[]; renew: boolean }

export class Group {
  /** Accounts and their devices, members of the group or not. */
  readonly accounts = new Server();
  members = new Map<string, number>();
  chat: Kept | null = null;
  steps: (GroupStep & { number: number; by: string })[] = [];
  /** Everyone a step has listed, as the real server marks them. */
  private listed = new Set<string>();
  /** Set to have the server say every member lacks every key, listed or not and whenever they came in. */
  lacksAll = false;
  /** Devices not used for 30 days. */
  unused = new Set<string>();
  /** Set to have the server say a step is needed whatever it holds. */
  stale = false;
  /** When the newest step was made, as the server says; null: not said. */
  stepAt: string | null = null;
  /** What the server answers with in place of the truth, for a server that lies. */
  lie: Partial<ServerGroup> = {};

  person(id: string, member = true) {
    const who = this.accounts.person(id);
    if (member && !this.members.has(id)) this.join(id);
    return who;
  }
  /** Who has not set up keys yet. */
  unset(id: string): void {
    this.accounts.people.set(id, { id, accountKey: null, retiredKeys: [], devices: [] });
    this.join(id);
  }
  join(id: string): void {
    this.listed.delete(id);
    this.members.set(id, this.chat?.number ?? 0);
    if (this.chat) this.chat.renew = true;
  }
  leave(id: string): void {
    this.members.delete(id);
    if (this.chat) this.chat.renew = true;
  }

  private of(deviceId: string): Person { return [...this.accounts.people.values()].find((p) => p.devices.some((d) => d.id === deviceId))!; }
  private live(deviceId: string): boolean { return this.of(deviceId).devices.find((d) => d.id === deviceId)!.live; }
  private wanted(person: Person): Set<string> {
    const inKeys = this.chat?.devices ?? [];
    return new Set(person.devices.filter((d) => d.live && !this.unused.has(d.id))
      .sort((a, b) => Number(inKeys.includes(b.id)) - Number(inKeys.includes(a.id))).slice(0, PER_PERSON).map((d) => d.id));
  }

  /** As the real server: for those the last step lists, numbers since they joined that neither their backup nor the reader handed. */
  private lacks(reader: string, person: string): [number, number][] {
    const chat = this.chat;
    if (chat === null || reader === person || (!this.lacksAll && (!chat.people.includes(reader) || !chat.people.includes(person)))) return [];
    const has = new Set([...this.accounts.backups.get(person)?.get(CHAT)?.map((r) => r.number) ?? [],
      ...this.accounts.handed.filter((h) => h.to === person && h.from === reader).map((h) => h.number)]);
    const from = this.lacksAll ? 1 : this.members.get(person)! + 1;
    return Array.from({ length: Math.max(0, chat.number - from + 1) }, (_, i) => from + i).filter((n) => !has.has(n)).map((n) => [n, n]);
  }

  /** As the real server: the public keys of those no longer members. */
  former() {
    return [...this.accounts.people.values()].filter((p) => !this.members.has(p.id))
      .map(({ id, accountKey, retiredKeys, devices }) => ({ id, accountKey, retiredKeys, devices }));
  }

  read(after: number, reader: string): ServerGroup {
    const me = this.of(reader).id;
    const joined = this.members.get(me)!;
    const restart = this.steps.findLast((s) => s.number > joined && s.restart);
    const offered = this.steps.findLast((s) => s.number > Math.max(joined, restart?.number ?? 0) && s.added?.includes(reader) && s.welcome !== undefined);
    const chat = this.chat;
    return structuredClone({
      suite: chat?.suite ?? null, number: chat?.number ?? 0, groupInfo: chat?.groupInfo ?? null, from: joined + 1,
      stepAt: this.stepAt,
      stale: this.stale || (chat !== null && (chat.renew || chat.devices.some((d) => !this.live(d) || !this.members.has(this.of(d).id))
        || chat.people.some((p) => !this.members.has(p)))),
      steps: this.steps.filter((s) => s.number > Math.max(after, joined)),
      restart: restart === undefined ? null : { number: restart.number, device: restart.by },
      welcome: offered === undefined ? null : { number: offered.number, welcome: offered.welcome! },
      people: [...this.members.keys()].map((id) => {
        const person = this.accounts.people.get(id)!;
        const wanted = this.wanted(person);
        return { ...person, lacks: this.lacks(me, id), devices: person.devices.map((d) => ({ ...d, wanted: wanted.has(d.id) })) };
      }),
      ...this.lie,
    });
  }

  /** False: the number is taken. Throws where the real server answers that the step is not allowed. */
  step(number: number, step: GroupStep, sender: string): boolean {
    if (number !== (this.chat?.number ?? 0) + 1) return false;
    const me = this.of(sender).id;
    const chat = this.chat;
    const refuse = (why: string) => { throw new Error(`server: ${why}`); };
    if (!step.devices.includes(sender)) refuse('its maker is left out');
    if (step.restart) {
      const listed = [...this.members.keys()].filter((p) => this.listed.has(p) || chat!.people.includes(p));
      const may = listed.length > 0 ? listed : [...this.members.keys()];
      if (step.devices.length !== 1 || !may.includes(me) || !step.people.includes(me) || step.people.some((p) => !may.includes(p))) refuse('not to restart');
    } else if (chat !== null && !chat.people.includes(me)) refuse('not listed');
    else if (chat === null || chat.devices.includes(sender)) {
      if (!step.people.includes(me) || step.people.some((p) => !this.members.has(p)) || step.devices.some((d) => !step.people.includes(this.of(d).id)))
        refuse('people or devices');
    } else if (step.people.length !== chat.people.length || step.people.some((p) => !chat.people.includes(p))
      || step.devices.some((d) => d !== sender && !chat.devices.includes(d))) refuse('a joiner changed more than its place');
    for (const person of this.accounts.people.values())
      if (step.devices.filter((d) => this.live(d) && this.of(d).id === person.id).length > PER_PERSON) refuse('too many devices');
    for (const person of this.accounts.people.values())
      for (const d of person.devices) if (step.unusable?.includes(d.id)) delete d.keyPackage;
    this.chat = { suite: step.suite, number, groupInfo: step.groupInfo, devices: step.devices, people: step.people, renew: false };
    this.steps.push({ ...step, number, by: sender });
    for (const p of step.people) this.listed.add(p);
    return true;
  }

  /** A device of this person that has published its package, as every started device has. */
  async device(person: { id: string; accountSecret: Uint8Array<ArrayBuffer> }) {
    const d: Device = device(this.accounts, person);
    const mine = await mls.newPackage(d.self);
    this.accounts.people.get(person.id)!.devices.find((x) => x.id === d.self.deviceId)!.keyPackage = toBase64(mine.published);
    const notes: Note[] = [];
    const deps = {
      server: { read: async (_chat: string, after: number) => this.read(after, d.self.deviceId), step: async (_chat: string, number: number, step: GroupStep) => this.step(number, step, d.self.deviceId) },
      store: d.deps.store, self: d.self, mine, note: async (note: Note) => { notes.push(note); },
    };
    const sync = () => syncGroup(deps, CHAT);
    return { ...d, id: d.self.deviceId, mine, notes, sync, restart: () => restartGroup(deps, CHAT), server: deps.server };
  }
}
