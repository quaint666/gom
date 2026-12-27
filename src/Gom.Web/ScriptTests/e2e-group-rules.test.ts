/** Gom's checks of a group's changes: each hostile one made for real with the MLS library, which takes most of them. */
import { readFileSync } from 'node:fs';
import {
  createCommit, defaultCapabilities, defaultCredentialTypes, defaultExtensionTypes,
  defaultKeyRetentionConfig, defaultLifetimeConfig, defaultPaddingConfig, defaultProposalTypes, encode, generateKeyPackageWithKey, joinGroupExternal,
  decode, makeCustomExtension, mlsMessageDecoder, mlsMessageEncoder, wireformats, type ClientState,
} from 'ts-mls';
import { describe, expect, it } from 'vitest';
import { certify, fromBase64, newIdentity, toBase64, type Bytes } from '../Scripts/keys/crypto.js';
import { decodeList, encodeList, LIST, type Entry, type MemberList } from '../Scripts/e2e/list.js';
import * as mls from '../Scripts/e2e/mls.js';
import { direct, group, inPlaceOf, listOf, type Change, type Known, type Rules, type View } from '../Scripts/e2e/rules.js';
import type { Leaf } from '../Scripts/e2e/trust.js';
import { ALICE, BOB, CAROL, DAN } from './e2e-group-harness.js';

const CHAT = 'group-1';
const any = () => true;

const accounts = new Map([ALICE, BOB, CAROL, DAN].map((id) => [id, newIdentity()]));
const keyOf = (id: string) => toBase64(accounts.get(id)!.accountPublic);
function self(userId: string, signer = userId): mls.Self {
  const { deviceId, deviceSecret, devicePublic } = newIdentity();
  return { userId, deviceId, deviceSecret, devicePublic, certificate: certify(accounts.get(signer)!.accountSecret, userId, deviceId, devicePublic) };
}
/** Everyone's account key as the server gives it, and nothing else. */
const known: Known = { keys: (id) => accounts.has(id) ? [keyOf(id)] : null, earlier: () => [] };
const rules = group(known);

const entry = (id: string, first = 1): [string, Entry] => [id, { key: keyOf(id), first }];
const members = (...ids: string[]): MemberList => ({ base: 0, people: new Map(ids.map((id) => entry(id))) });
const changed = (list: MemberList, change: (people: Map<string, Entry>) => void): MemberList => {
  const people = new Map(list.people);
  change(people);
  return { base: list.base, people };
};

/** Alice, who made the group, Bob who added himself and Carol who was added: each device's state. */
async function three() {
  const [a, b, c] = [self(ALICE), self(BOB), self(CAROL)];
  const list = members(ALICE, BOB, CAROL);
  let alice = await mls.create(a, CHAT, any, encodeList(list));
  const joined = await mls.join(b, CHAT, await mls.groupInfo(alice), any, rules);
  alice = await mls.apply(alice, joined.commit, any, rules);
  const mine = await mls.newPackage(c);
  const step = await mls.step(alice, [], [mine.published], any);
  const bob = await mls.apply(joined.state, step.commit, any, rules);
  const carol = await mls.welcomed(CHAT, step.welcome!, mine, any, rules);
  return { a, b, c, list, alice: step.state, bob, carol };
}

const indexOf = (state: ClientState, userId: string) => mls.members(state).find((m) => m.userId === userId)!.index;
const listStep = async (state: ClientState, list: MemberList, remove: number[] = [], add: Bytes[] = []) => (await mls.step(state, remove, add, any, encodeList(list))).commit;

const context = async (clientConfig?: object) => ({
  cipherSuite: await mls.cipherSuite(), authService: { batchSize: 32, validateCredentialBatch: async () => ({ kind: 'ok' as const }) },
  ...(clientConfig === undefined ? {} : { clientConfig: clientConfig as never }),
});
const required = (extensionTypes: number[]) => ({ extensionType: defaultExtensionTypes.required_capabilities, extensionData: { extensionTypes, proposalTypes: [], credentialTypes: [] } });
const custom = (list: MemberList) => makeCustomExtension({ extensionType: LIST, extensionData: encodeList(list) });
/** A step that puts these extensions into the group's context, which Gom's own code never makes. */
async function contextStep(state: ClientState, extensions: unknown[]) {
  const { commit } = await createCommit({
    context: await context(), state, wireAsPublicMessage: true,
    extraProposals: [{ proposalType: defaultProposalTypes.group_context_extensions, groupContextExtensions: { extensions: extensions as never } }],
  });
  return encode(mlsMessageEncoder, commit) as Bytes;
}
const takenBy = (state: ClientState, commit: Bytes, with_: Rules = rules) => mls.apply(state, commit, any, with_);

describe('a group’s steps', () => {
  it('E2E-81: an honest change of the list is taken, and gives everyone the same list', async () => {
    const { alice, bob, list } = await three();
    const dan = await mls.newPackage(self(DAN));
    const now = changed(list, (p) => p.set(...entry(DAN, 4)));
    const taken = await takenBy(bob, await listStep(alice, now, [], [dan.published]));
    expect(listOf(taken.groupContext.extensions)).toEqual(now);
    expect(mls.keyNumber(taken)).toBe(4);
  });

  it('E2E-81: a list that changes what it may not is refused', async () => {
    const { alice, bob, list } = await three();
    const cases: [MemberList, RegExp][] = [
      [changed(list, (p) => p.set(BOB, { key: keyOf(BOB), first: 9 })), /first number changed/],
      [{ ...list, base: 5 }, /number base changed/],
      [changed(list, (p) => p.set(...entry(DAN, 1))), /first number is not this step’s/],
      [changed(list, (p) => p.delete(CAROL)), /person not listed/],
      [changed(list, (p) => p.set(BOB, { key: null, first: 1 })), /taken away/],
      [changed(list, (p) => p.set(BOB, { key: toBase64(newIdentity().accountPublic), first: 1 })), /nobody gave/],
      // Given by the server, but Bob's device is certified under the other one.
      [changed(list, (p) => p.set(BOB, { key: keyOf(DAN), first: 1 })), /nobody gave/],
    ];
    for (const [now, why] of cases) await expect(takenBy(bob, await listStep(alice, now))).rejects.toThrow(why);
  });

  it('E2E-81: anything else put into or taken out of the group is refused', async () => {
    const { alice, bob, list } = await three();
    const cases: [unknown[], RegExp][] = [
      [[custom(list)], /not a group’s extensions/],
      [[required([LIST])], /./],
      [[required([]), custom(list)], /required capabilities/],
      [[required([LIST]), custom(list), { extensionType: defaultExtensionTypes.external_senders, extensionData: [] }], /not a group’s extensions/],
    ];
    for (const [extensions, why] of cases) {
      // The library may refuse to make one itself; what it makes must not be taken.
      const commit = await contextStep(alice, extensions).catch(() => null);
      if (commit !== null) await expect(takenBy(bob, commit)).rejects.toThrow(why);
    }
  });

  it('E2E-81: a member’s step that does more than add, remove and replace the list is refused', async () => {
    const { alice, bob } = await three();
    const reinit = { groupId: new TextEncoder().encode('other'), version: 1, cipherSuite: mls.SUITE, extensions: [] };
    const { commit } = await createCommit({
      context: await context(), state: alice, wireAsPublicMessage: true,
      extraProposals: [{ proposalType: defaultProposalTypes.reinit, reinit: reinit as never }],
    });
    await expect(takenBy(bob, encode(mlsMessageEncoder, commit) as Bytes)).rejects.toThrow(/nothing but add/);
  });

  it('E2E-81: a welcome into a group that does not check out is not joined', async () => {
    const [a, b] = [self(ALICE), self(BOB)];
    const alice = await mls.create(a, CHAT, any, encodeList(members(ALICE)));
    const mine = await mls.newPackage(b);
    // Bob is added and never listed.
    const { welcome } = await mls.step(alice, [], [mine.published], any);
    await expect(mls.welcomed(CHAT, welcome!, mine, any, rules)).rejects.toThrow(/not listed/);
  });

  it('E2E-81: a device of someone not listed, or not certified under the listed key, is refused', async () => {
    const { alice, bob } = await three();
    for (const [device, why] of [[self(DAN), /not listed/], [self(BOB, DAN), /not certified/]] as const) {
      const { published } = await mls.newPackage(device);
      await expect(takenBy(bob, (await mls.step(alice, [], [published], any)).commit)).rejects.toThrow(why);
    }
    const unlisted = await mls.join(self(DAN), CHAT, await mls.groupInfo(alice), any, { offered: () => undefined, step: () => undefined });
    await expect(takenBy(bob, unlisted.commit)).rejects.toThrow(/not listed/);
  });

  it('E2E-82: once a key was replaced, a device already there may stay under the earlier one, and no other may come in under it', async () => {
    const { b, alice, carol, list } = await three();
    const fresh = newIdentity();
    const now = changed(list, (p) => p.set(BOB, { key: toBase64(fresh.accountPublic), first: 1 }));
    const replaced = group({ keys: (id) => (id === BOB ? [now.people.get(BOB)!.key!, keyOf(BOB)] : known.keys(id)), earlier: (id) => (id === BOB ? [keyOf(BOB)] : []) });
    // Bob's device is taken out by a later step; this one only names his new key.
    expect(listOf((await takenBy(carol, await listStep(alice, now), replaced)).groupContext.extensions)).toEqual(now);
    // A second device of his under the earlier key, and one that takes the place and the id of the one there.
    const second = (await mls.newPackage(self(BOB))).published;
    const { devicePublic, deviceSecret } = newIdentity();
    const posing = { ...b, devicePublic, deviceSecret, certificate: certify(accounts.get(BOB)!.accountSecret, BOB, b.deviceId, devicePublic) };
    const inPlace = (await mls.newPackage(posing)).published;
    await expect(takenBy(carol, await listStep(alice, now, [], [second]), replaced)).rejects.toThrow(/not certified/);
    await expect(takenBy(carol, await listStep(alice, now, [indexOf(alice, BOB)], [inPlace]), replaced)).rejects.toThrow(/not certified/);
    // Under the new one it may.
    const own = newIdentity();
    const his = { userId: BOB, deviceId: own.deviceId, deviceSecret: own.deviceSecret, devicePublic: own.devicePublic, certificate: certify(fresh.accountSecret, BOB, own.deviceId, own.devicePublic) };
    await expect(takenBy(carol, await listStep(alice, now, [], [(await mls.newPackage(his)).published]), replaced)).resolves.toBeDefined();
  });

  it('E2E-81: what the group requires of its devices is the list and nothing beside it', () => {
    const list = custom(members(ALICE));
    const needing = (extensionTypes: number[], proposalTypes: number[], credentialTypes: number[]) =>
      () => listOf([{ extensionType: defaultExtensionTypes.required_capabilities, extensionData: { extensionTypes, proposalTypes, credentialTypes } }, list] as never);
    expect(needing([LIST], [], [])()).toEqual(members(ALICE));
    for (const [e, p, c] of [[[], [], []], [[LIST, 1], [], []], [[1], [], []], [[LIST], [1], []], [[LIST], [], [1]]] as const)
      expect(needing([...e], [...p], [...c])).toThrow(/required capabilities/);
  });

  it('E2E-81: a step that also takes the checking device out is checked all the same', async () => {
    const { alice, bob, list } = await three();
    const now = changed(list, (p) => { p.delete(BOB); p.set(CAROL, { key: keyOf(CAROL), first: 9 }); });
    await expect(takenBy(bob, await listStep(alice, now, [indexOf(alice, BOB)]))).rejects.toThrow(/first number changed/);
    const honest = changed(list, (p) => p.delete(BOB));
    expect(mls.active(await takenBy(bob, await listStep(alice, honest, [indexOf(alice, BOB)])))).toBe(false);
  });

  /** `joiner` adding itself to `alice`'s group, taking out the place of `gone`'s device. */
  async function removing(state: ClientState, joiner: mls.Self, gone: string): Promise<Bytes> {
    const info = decode(mlsMessageDecoder, await mls.groupInfo(state))!;
    if (info.wireformat !== wireformats.mls_group_info) throw new Error('not group information');
    const credential = { credentialType: defaultCredentialTypes.basic, identity: new TextEncoder().encode(JSON.stringify({ u: joiner.userId, d: joiner.deviceId, c: toBase64(joiner.certificate) })) };
    const defaults = defaultCapabilities();
    const mine = await generateKeyPackageWithKey({
      credential, signatureKeyPair: { signKey: joiner.deviceSecret, publicKey: joiner.devicePublic }, cipherSuite: await mls.cipherSuite(),
      capabilities: { ...defaults, ciphersuites: [mls.SUITE as never], extensions: [LIST as never] },
    });
    // The library's resync takes out whichever place it is told is this device's.
    const theirs = (leaf: { credential: { identity?: Uint8Array } }) => new TextDecoder().decode(leaf.credential.identity).includes(gone);
    const config = {
      keyPackageEqualityConfig: { compareKeyPackages: () => false, compareKeyPackageToLeafNode: (_: unknown, leaf: never) => theirs(leaf) },
      keyRetentionConfig: defaultKeyRetentionConfig, lifetimeConfig: defaultLifetimeConfig, paddingConfig: defaultPaddingConfig,
    };
    const { commit } = await joinGroupExternal({
      context: await context(config), groupInfo: info.groupInfo, keyPackage: mine.publicPackage, privateKeys: mine.privatePackage, resync: true,
    });
    return encode(mlsMessageEncoder, commit) as Bytes;
  }

  it('E2E-81: a device adding itself cannot take out another person’s device', async () => {
    const { alice, bob } = await three();
    await expect(takenBy(bob, await removing(alice, self(BOB), CAROL))).rejects.toThrow(/removed another’s/);
  });

  it('E2E-84: a device the group information does not list is refused by its own check of what it joined', async () => {
    const { alice } = await three();
    await expect(mls.join(self(DAN), CHAT, await mls.groupInfo(alice), any, rules)).rejects.toThrow(/not listed/);
  });

  it('E2E-89: a device that is in the group already adds itself in its old place', async () => {
    const { alice, b } = await three();
    const again = await mls.join(b, CHAT, await mls.groupInfo(alice), any, rules);
    expect(again.resync).toBe(true);
    const taken = await takenBy(alice, again.commit);
    expect(mls.members(taken).map((m) => m.index)).toEqual(mls.members(alice).map((m) => m.index));
    const first = await mls.join(self(BOB), CHAT, await mls.groupInfo(taken), any, rules);
    expect(first.resync).toBe(false);
  });

  it('E2E-89: in a one-to-one chat too, a device adding itself cannot take out the other person’s device', async () => {
    const [a, b] = [self(ALICE), self(BOB)];
    const made = await mls.create(a, CHAT, any);
    const joined = await mls.join(b, CHAT, await mls.groupInfo(made), any);
    const alice = await mls.apply(made, joined.commit, any);
    await expect(takenBy(joined.state, await removing(alice, self(BOB), ALICE), direct)).rejects.toThrow(/removed another’s/);
  });

  it('E2E-101: a one-to-one chat’s group takes nothing into its context', async () => {
    const [a, b] = [self(ALICE), self(BOB)];
    const alice = await mls.create(a, CHAT, any);
    const joined = await mls.join(b, CHAT, await mls.groupInfo(alice), any);
    const both = await mls.apply(alice, joined.commit, any);
    const commit = await contextStep(both, [required([LIST]), custom({ base: 100, people: new Map() })]);
    await expect(takenBy(joined.state, commit, direct)).rejects.toThrow(/one-to-one/);
    const listed = await mls.create(a, CHAT, any, encodeList(members(ALICE, BOB)));
    await expect(mls.join(b, CHAT, await mls.groupInfo(listed), any)).rejects.toThrow(/one-to-one/);
  });

  it('E2E-101: a one-to-one chat’s list may say only what its numbers carry on from: nobody in it, and not nothing', async () => {
    const [a, b] = [self(ALICE), self(BOB)];
    const offered = async (list: MemberList) => mls.join(b, CHAT, await mls.groupInfo(await mls.create(a, CHAT, any, encodeList(list))), any);
    await expect(offered({ base: 7, people: new Map() })).resolves.toBeDefined();
    await expect(offered({ base: 7, people: members(ALICE).people })).rejects.toThrow(/one-to-one/);
    await expect(offered({ base: 0, people: new Map() })).rejects.toThrow(/one-to-one/);
  });
});

interface Vectors {
  list: { base: number; people: [string, string | null, number][]; hex: string };
  refusedLists: { says: string; hex: string }[];
  chat: string; accounts: [string, string][];
  groupInfos: { says: string; taken: boolean; info: string }[];
  inPlace: {
    accounts: [string, string][]; group: string; direct: string;
    cases: {
      says: string; taken: boolean; group: boolean;
      held: { number: number; list: { base: number; people: [string, number][] } | null };
      restart: { number: number; by: string } | null;
    }[];
  };
}
const vectors = JSON.parse(readFileSync('../../tests/vectors/group-keys.json', 'utf8')) as Vectors;
const hex = (text: string) => new Uint8Array(text.match(/../g)!.map((b) => Number.parseInt(b, 16)));

describe('the vectors every client shares', () => {
  // no requirement: the bytes the Android app must agree with (docs/encryption.md §10)
  it('writes and reads the member list byte for byte', () => {
    const list: MemberList = {
      base: vectors.list.base,
      people: new Map(vectors.list.people.map(([id, key, first]) => [id, { key: key === null ? null : toBase64(hex(key)), first }])),
    };
    expect(Array.from(encodeList(list), (b) => b.toString(16).padStart(2, '0')).join('')).toBe(vectors.list.hex);
    expect(decodeList(hex(vectors.list.hex))).toEqual(list);
    for (const refused of vectors.refusedLists) expect(() => decodeList(hex(refused.hex)), refused.says).toThrow();
  });

  it('E2E-81: joins the shared group information that checks out and no other', async () => {
    const given = new Map(vectors.accounts);
    const shared = group({ keys: (id) => given.has(id) ? [given.get(id)!] : null, earlier: () => [] });
    for (const { says, taken, info } of vectors.groupInfos) {
      // The joiner is nobody in the vectors' list, so only what was there is judged.
      const offered: Rules = {
        offered: (view) => shared.offered({ ...view, members: view.members.filter((m) => m.userId !== DAN) }),
        step: shared.step,
      };
      const joined = mls.join(self(DAN), vectors.chat, fromBase64(info), any, offered);
      if (taken) await expect(joined, says).resolves.toBeDefined(); else await expect(joined, says).rejects.toThrow();
    }
  });

  it('E2E-89: takes keys offered in place of held ones, or refuses them, as the shared vectors say', async () => {
    const { accounts: theirs, cases, ...infos } = vectors.inPlace;
    const given = new Map(theirs);
    const shared = group({ keys: (id) => given.has(id) ? [given.get(id)!] : null, earlier: () => [] });
    for (const { says, taken, group: inGroup, held, restart } of cases) {
      // What a held group's context was: the two extensions, or none in a chat never started again.
      const extensions = held.list === null ? [] : [required([LIST]), custom({
        base: held.list.base, people: new Map(held.list.people.map(([id, first]) => [id, { key: given.get(id)!, first }])),
      })];
      const judged = inPlaceOf(inGroup ? shared : direct, { extensions: extensions as never, number: held.number },
        restart !== null && restart.number > held.number ? restart : undefined, inGroup);
      const offered: Rules = {
        offered: (view) => judged.offered({ ...view, members: view.members.filter((m) => m.userId !== DAN) }),
        step: judged.step,
      };
      const joined = mls.join(self(DAN), vectors.chat, fromBase64(inGroup ? infos.group : infos.direct), any, offered);
      if (taken) await expect(joined, says).resolves.toBeDefined(); else await expect(joined, says).rejects.toThrow();
    }
  });
});

/** Steps the MLS library will not make, put to the rules as they would see them. */
describe('the rules on steps the library does not make', () => {
  const leaf = (userId: string, signer = userId): Leaf => {
    const me = self(userId, signer);
    return { userId, deviceId: me.deviceId, publicKey: me.devicePublic, certificate: me.certificate };
  };
  const context = (list: MemberList) => [required([LIST]), custom(list)] as never;
  const view = (list: MemberList | null, devices: Leaf[], epoch = 1): View => ({ extensions: list === null ? [] : context(list), members: devices, epoch });
  const step = (before: View, after: View, change: Partial<Change> = {}): Change =>
    ({ before, after, external: false, joiner: null, committer: null, proposals: [], removed: [], ...change });

  it('E2E-89: a device joining by itself takes out one old place of its own, not two', () => {
    const list = members(ALICE, BOB);
    const [alice, one, two, joiner] = [leaf(ALICE), leaf(BOB), leaf(BOB), leaf(BOB)];
    const joining = (removed: Leaf[]) => rules.step(step(view(list, [alice, one, two]), view(list, [alice, joiner]), { external: true, joiner, removed }));
    expect(() => joining([one])).not.toThrow();
    expect(() => joining([one, two])).toThrow();
  });

  it('E2E-101: a one-to-one chat’s step that names somebody in its context is refused', () => {
    const devices = [leaf(ALICE), leaf(BOB)];
    const named = view(members(ALICE), devices);
    expect(() => direct.step(step(view(null, devices), view(null, devices)))).not.toThrow();
    expect(() => direct.step(step(named, named))).toThrow();
  });

  it('E2E-89: what is offered in place of held keys is judged as any offer is', () => {
    const list = members(ALICE, BOB);
    const judged = inPlaceOf(rules, { extensions: context(list), number: 1 }, undefined, true);
    expect(() => judged.offered(view(list, [leaf(ALICE), leaf(BOB)]))).not.toThrow();
    expect(() => judged.offered(view(list, [leaf(ALICE), leaf(CAROL)]))).toThrow();
  });

  it('E2E-89: a new start next after the held number brings nobody new', () => {
    const offered = (first: number): View => view({ base: 3, people: new Map([entry(ALICE), entry(BOB), entry(CAROL, first)]) }, [leaf(ALICE), leaf(BOB)]);
    const judged = inPlaceOf(rules, { extensions: context(members(ALICE, BOB)), number: 3 }, { number: 4, by: ALICE }, true);
    expect(() => judged.offered(offered(4))).toThrow();
    expect(() => judged.offered(offered(5))).not.toThrow();
  });

  it('E2E-44: a device offered under an earlier account key is taken where it was already there', () => {
    const list = members(ALICE, BOB);
    const replaced = group({ keys: known.keys, earlier: (id) => (id === BOB ? [keyOf(DAN)] : []) });
    expect(() => replaced.offered(view(list, [leaf(ALICE), leaf(BOB, DAN)]))).not.toThrow();
    expect(() => rules.offered(view(list, [leaf(ALICE), leaf(BOB, DAN)]))).toThrow();
  });

  it('E2E-82: a step that leaves a listed key alone is taken though the server now gives another', () => {
    const list = members(ALICE, BOB);
    const devices = [leaf(ALICE), leaf(BOB)];
    const moved = group({ keys: (id) => (id === BOB ? [keyOf(DAN)] : known.keys(id)), earlier: () => [] });
    expect(() => moved.step(step(view(list, devices), view(list, devices, 2)))).not.toThrow();
  });
});

