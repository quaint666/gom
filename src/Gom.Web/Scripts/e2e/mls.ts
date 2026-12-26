/**
 * The MLS steps of a chat's keys, with ts-mls pinned (docs/encryption.md §10). Signing is Ed25519 from @noble/curves, as Gom's
 * oldest browsers lack it in Web Crypto. A device's credential carries its account key's certificate, `accept` decides for
 * every device a step or a group brings whether it may be there, and `rules` (a one-to-one chat's unless a group's are given)
 * judge what the step or group does as a whole.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import {
  ciphersuites, clientStateDecoder, clientStateEncoder, contentTypes, createCommit, createGroup, createGroupInfoWithExternalPubAndRatchetTree, decode,
  defaultCapabilities, defaultCredentialTypes, defaultCryptoProvider, defaultExtensionTypes, defaultProposalTypes, encode, generateKeyPackageWithKey, joinGroup,
  joinGroupExternal, makeCustomExtension, mlsExporter, mlsMessageDecoder, mlsMessageEncoder, nodeTypes, privateKeyPackageDecoder, privateKeyPackageEncoder, processPublicMessage, isDefaultProposal,
  protocolVersions, wireformats,
  type AuthenticationService, type CiphersuiteImpl, type ClientState, type Credential, type GroupContextExtension, type MlsContext, type ProposalWithSender,
} from 'ts-mls';
import { fromBase64, toBase64, type Bytes } from '../keys/crypto.js';
import { decodeList, LIST } from './list.js';
import { direct, type Change, type Rules, type View } from './rules.js';
import type { Leaf } from './trust.js';

/** MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519 (draft-ietf-mls-pq-ciphersuites-09). Recorded with each chat. */
export const SUITE = 0x0010;
/** ts-mls's private suite with the same algorithms; only its number and its DeriveKeyPair differ from the draft's. */
const SAME_ALGORITHMS = ciphersuites.MLS_256_XWING_AES128GCM_SHA256_Ed25519;
/** draft-ietf-hpke-pq: SHAKE256(ikm || "HPKE-v1" || "KEM" 0x647a || len "DeriveKeyPair" || 32); ts-mls's X-Wing hashes ikm alone. */
const DERIVE_SUFFIX = new Uint8Array([
  ...new TextEncoder().encode('HPKE-v1KEM'), 0x64, 0x7a, 0, 13, ...new TextEncoder().encode('DeriveKeyPair'), 0, 32,
]);

export interface Self { userId: string; deviceId: string; deviceSecret: Bytes; devicePublic: Bytes; certificate: Bytes }
/** A device in the group: what its credential says, and its place in the tree. */
export interface Member extends Leaf { index: number }

let suite: Promise<CiphersuiteImpl> | undefined;
export function cipherSuite(): Promise<CiphersuiteImpl> {
  return suite ??= defaultCryptoProvider.getCiphersuiteImpl(SAME_ALGORITHMS).then((impl) => ({
    ...impl,
    id: SUITE as CiphersuiteImpl['id'],
    hpke: { ...impl.hpke, deriveKeyPair: (ikm: Uint8Array) => impl.hpke.deriveKeyPair(new Uint8Array([...ikm, ...DERIVE_SUFFIX])) },
    signature: {
      sign: async (key: Uint8Array, message: Uint8Array) => ed25519.sign(message, key),
      verify: async (key: Uint8Array, message: Uint8Array, signature: Uint8Array) => ed25519.verify(signature, message, key),
      keygen: async () => { const signKey = ed25519.utils.randomSecretKey(); return { signKey, publicKey: ed25519.getPublicKey(signKey) }; },
    },
  }));
}

const identity = (self: Self): Uint8Array =>
  new TextEncoder().encode(JSON.stringify({ u: self.userId, d: self.deviceId, c: toBase64(self.certificate) }));

/** Null for a credential Gom did not write. */
function leafOf(credential: Credential, publicKey: Uint8Array): Leaf | null {
  try {
    if (!('identity' in credential)) return null;
    const { u, d, c } = JSON.parse(new TextDecoder().decode(credential.identity)) as { u: unknown; d: unknown; c: unknown };
    if (typeof u !== 'string' || typeof d !== 'string' || typeof c !== 'string') return null;
    return { userId: u, deviceId: d, publicKey, certificate: fromBase64(c) };
  } catch {
    return null;
  }
}

async function context(accept: (leaf: Leaf) => boolean): Promise<MlsContext> {
  const authService: AuthenticationService = {
    batchSize: 32,
    validateCredentialBatch: async (batches) => {
      const ok = batches.flat().every(({ credential, signaturePublicKey }) => {
        const leaf = leafOf(credential, signaturePublicKey);
        return leaf !== null && accept(leaf);
      });
      return ok ? { kind: 'ok' } : { kind: 'error', error: 'a device that is not its person’s' };
    },
  };
  return { cipherSuite: await cipherSuite(), authService };
}

const DAY = 86_400n;

async function keyPackage(self: Self) {
  const credential: Credential = { credentialType: defaultCredentialTypes.basic, identity: identity(self) };
  const defaults = defaultCapabilities();
  // Every device can be in a group: a group requires the member list's extension of each.
  const capabilities = { ...defaults, ciphersuites: [...defaults.ciphersuites, SUITE], extensions: [...defaults.extensions, LIST] };
  // No GREASE in the package's own extensions: OpenMLS refuses a package with an extension its capabilities do not list.
  // 83 days in all: OpenMLS allows no more than 84. It starts a day back, for a clock that is behind.
  const now = BigInt(Math.floor(Date.now() / 1000));
  return generateKeyPackageWithKey({
    lifetime: { notBefore: now - DAY, notAfter: now + 82n * DAY },
    extensions: [],
    capabilities, credential, signatureKeyPair: { signKey: self.deviceSecret, publicKey: self.devicePublic }, cipherSuite: await cipherSuite(),
  });
}

/** The server could offer another chat's group as this one's: its id is the chat it was made for. */
function ofChat(groupId: Uint8Array, chat: string): void {
  if (new TextDecoder().decode(groupId) !== chat) throw new Error('another chat’s group');
}

/** What a group's context holds: the member list, and that every device must know it. */
const listExtensions = (list: Bytes): GroupContextExtension[] => [
  { extensionType: defaultExtensionTypes.required_capabilities, extensionData: { extensionTypes: [LIST], proposalTypes: [], credentialTypes: [] } },
  makeCustomExtension({ extensionType: LIST, extensionData: list }),
];

/** A group of this device alone: step 1. `list`: a group chat's member list; a one-to-one chat has none. */
export async function create(self: Self, chat: string, accept: (leaf: Leaf) => boolean, list?: Bytes): Promise<ClientState> {
  const mine = await keyPackage(self);
  return createGroup({
    context: await context(accept), groupId: new TextEncoder().encode(chat), keyPackage: mine.publicPackage, privateKeyPackage: mine.privatePackage,
    ...(list === undefined ? {} : { extensions: listExtensions(list) }),
  });
}

function viewOf(state: ClientState): View {
  return { extensions: state.groupContext.extensions, members: members(state), epoch: Number(state.groupContext.epoch) };
}

function readInfo(chat: string, info: Bytes) {
  const message = decode(mlsMessageDecoder, info);
  if (message === undefined || message.wireformat !== wireformats.mls_group_info) throw new Error('not group information');
  ofChat(message.groupInfo.groupContext.groupId, chat);
  return message.groupInfo;
}

/** What group information says the group's context holds, before anything is joined or checked against its members. */
export const infoExtensions = (chat: string, info: Bytes): GroupContextExtension[] => readInfo(chat, info).groupContext.extensions;

/** What another device needs to add itself. */
export async function groupInfo(state: ClientState): Promise<Bytes> {
  const info = await createGroupInfoWithExternalPubAndRatchetTree(state, [], await cipherSuite());
  return encode(mlsMessageEncoder, { version: protocolVersions.mls10, wireformat: wireformats.mls_group_info, groupInfo: info }) as Bytes;
}

/**
 * This device adds itself from what the server holds (an external commit). One that is in the group already, as when its welcome
 * is gone, takes its old place out in the same commit (`resync`). Throws when the group does not check out.
 */
export async function join(self: Self, chat: string, info: Bytes, accept: (leaf: Leaf) => boolean, rules: Rules = direct): Promise<{ state: ClientState; commit: Bytes; resync: boolean }> {
  const groupInfo = readInfo(chat, info);
  const mine = await keyPackage(self);
  const external = async (resync: boolean) => joinGroupExternal({
    context: await context(accept), groupInfo, keyPackage: mine.publicPackage, privateKeys: mine.privatePackage, resync,
  });
  const places = (state: ClientState) => members(state).filter((m) => toBase64(new Uint8Array(m.publicKey)) === toBase64(self.devicePublic)).length;
  // The library cannot be asked whether this device is in the tree, only to add it: a second place says it was.
  let joined = await external(false);
  const resync = places(joined.newState) > 1;
  if (resync) joined = await external(true);
  rules.offered(viewOf(joined.newState));
  return { state: joined.newState, commit: encode(mlsMessageEncoder, joined.commit) as Bytes, resync };
}

/** What this device publishes so others can add it while it is away, and the private half it keeps. */
export interface Package {
  published: Bytes; secret: Bytes;
  /** When it was made, and those it replaced that a welcome may still be for. */
  made?: number; older?: Package[];
}

export async function newPackage(self: Self): Promise<Package> {
  const mine = await keyPackage(self);
  return {
    published: encode(mlsMessageEncoder, { version: protocolVersions.mls10, wireformat: wireformats.mls_key_package, keyPackage: mine.publicPackage }) as Bytes,
    secret: encode(privateKeyPackageEncoder, mine.privatePackage) as Bytes,
  };
}

function publishedPackage(bytes: Bytes) {
  const message = decode(mlsMessageDecoder, bytes);
  if (message === undefined || message.wireformat !== wireformats.mls_key_package) throw new Error('not a key package');
  return message.keyPackage;
}

/** Whether a published package can be added to a group: one made before groups cannot. */
export function fitsGroups(published: Bytes): boolean {
  try {
    return publishedPackage(published).leafNode.capabilities.extensions.includes(LIST as never);
  } catch {
    return false;
  }
}

/** Whose a published package says it is; null when it is not one Gom wrote. */
export function packageLeaf(published: Bytes): Leaf | null {
  try {
    const { leafNode } = publishedPackage(published);
    return leafOf(leafNode.credential, leafNode.signaturePublicKey);
  } catch {
    return null;
  }
}

/**
 * A step of a device already in the group: new keys, without the devices at `remove` and with those of the packages in `add`, and
 * with `list` in place of the group's when given. `welcome` is what the added ones join with.
 */
export async function step(state: ClientState, remove: number[], add: Bytes[], accept: (leaf: Leaf) => boolean, list?: Bytes): Promise<{ state: ClientState; commit: Bytes; welcome: Bytes | null }> {
  const { newState, commit, welcome } = await createCommit({
    context: await context(accept), state, wireAsPublicMessage: true, ratchetTreeExtension: true,
    extraProposals: [
      ...remove.map((removed) => ({ proposalType: defaultProposalTypes.remove, remove: { removed } }) as const),
      ...add.map((published) => ({ proposalType: defaultProposalTypes.add, add: { keyPackage: publishedPackage(published) } }) as const),
      ...(list === undefined ? [] : [{ proposalType: defaultProposalTypes.group_context_extensions, groupContextExtensions: { extensions: listExtensions(list) } } as const]),
    ],
  });
  return {
    state: newState, commit: encode(mlsMessageEncoder, commit) as Bytes,
    welcome: add.length === 0 || welcome === undefined ? null : encode(mlsMessageEncoder, welcome) as Bytes,
  };
}

/** Joins at the step that added this device. Throws when the welcome is not for this package or a device in it is not accepted. */
export async function welcomed(chat: string, welcome: Bytes, mine: Package, accept: (leaf: Leaf) => boolean, rules: Rules = direct): Promise<ClientState> {
  const message = decode(mlsMessageDecoder, welcome);
  const privateKeys = decode(privateKeyPackageDecoder, mine.secret);
  if (message === undefined || message.wireformat !== wireformats.mls_welcome || privateKeys === undefined) throw new Error('not a welcome');
  const state = await joinGroup({ context: await context(accept), welcome: message.welcome, keyPackage: publishedPackage(mine.published), privateKeys });
  ofChat(state.groupContext.groupId, chat);
  rules.offered(viewOf(state));
  return state;
}

/**
 * Another device's step. Throws when it is not a commit, does not follow this state, brings a device that is not accepted or does
 * what the rules do not allow, also when it takes this device out. ts-mls would keep a proposal for this device's next step to
 * carry, which a device that never saw it cannot follow.
 */
export async function apply(state: ClientState, commit: Bytes, accept: (leaf: Leaf) => boolean, rules: Rules = direct): Promise<ClientState> {
  const message = decode(mlsMessageDecoder, commit);
  if (message === undefined || message.wireformat !== wireformats.mls_public_message
    || message.publicMessage.content.contentType !== contentTypes.commit) throw new Error('not a step');
  const { content } = message.publicMessage;
  const before = viewOf(state);
  // What the commit does is read from the commit: the state of a device it takes out is left partly as it was.
  let seen: { committer: number | undefined; proposals: ProposalWithSender[] } | undefined;
  const { newState } = await processPublicMessage({
    context: await context(accept), state, publicMessage: message.publicMessage,
    callback: (incoming) => {
      if (incoming.kind === 'commit') seen = { committer: incoming.senderLeafIndex, proposals: incoming.proposals };
      return 'accept';
    },
  });
  if (seen === undefined) throw new Error('not a step');
  rules.step(changeOf(before, members(state), content.commit.path?.leafNode, seen));
  return newState;
}

function changeOf(before: View, held: Member[], path: { credential: Credential; signaturePublicKey: Uint8Array } | undefined,
  { committer, proposals }: { committer: number | undefined; proposals: ProposalWithSender[] }): Change {
  const leaf = (node: { credential: Credential; signaturePublicKey: Uint8Array }): Leaf => {
    const read = leafOf(node.credential, node.signaturePublicKey);
    if (read === null) throw new Error('a device Gom did not write');
    return read;
  };
  const all = proposals.map(({ proposal }) => proposal);
  const gone = new Set<number>();
  const added: Leaf[] = [];
  let extensions = before.extensions;
  for (const proposal of all) {
    if (!isDefaultProposal(proposal)) continue;
    if (proposal.proposalType === defaultProposalTypes.remove) gone.add(proposal.remove.removed);
    if (proposal.proposalType === defaultProposalTypes.add) added.push(leaf(proposal.add.keyPackage.leafNode));
    if (proposal.proposalType === defaultProposalTypes.group_context_extensions) extensions = proposal.groupContextExtensions.extensions;
  }
  const kept: Leaf[] = held.filter((m) => !gone.has(m.index) && (path === undefined || m.index !== committer));
  const own = path === undefined ? null : leaf(path);
  return {
    before, external: committer === undefined, joiner: committer === undefined ? own : null, committer: held.find((m) => m.index === committer) ?? null,
    proposals: all.map((p) => p.proposalType), removed: held.filter((m) => gone.has(m.index)),
    after: { extensions, members: [...kept, ...added, ...(own === null ? [] : [own])], epoch: before.epoch + 1 },
  };
}

/** The devices in the group. */
export function members(state: ClientState): Member[] {
  return state.ratchetTree.flatMap((node, at) => {
    if (node === undefined || node.nodeType !== nodeTypes.leaf) return [];
    const leaf = leafOf(node.leaf.credential, node.leaf.signaturePublicKey);
    // A leaf sits at every second place of the tree.
    return leaf === null ? [] : [{ ...leaf, index: at / 2 }];
  });
}

/** Still in the group: a step may take this device out. */
export const active = (state: ClientState): boolean => state.groupActiveState.kind === 'active';

/**
 * The number messages are sealed under: the server's step number, the first being 1. A group's list says what its epochs count on
 * from, which is not 0 once its keys have been started again.
 */
export function keyNumber(state: ClientState): number {
  const list = state.groupContext.extensions.find((e) => e.extensionType === LIST);
  return (list === undefined ? 0 : decodeList(list.extensionData as Uint8Array).base) + Number(state.groupContext.epoch) + 1;
}

export async function contentKey(state: ClientState, chat: string): Promise<Bytes> {
  return await mlsExporter(state.keySchedule.exporterSecret, 'gom content key', new TextEncoder().encode(chat), 32, await cipherSuite()) as Bytes;
}

export const saveState = (state: ClientState): Bytes => encode(clientStateEncoder, state) as Bytes;

export function loadState(saved: Bytes): ClientState {
  const state = decode(clientStateDecoder, saved);
  if (state === undefined) throw new Error('the saved group cannot be read');
  return state;
}
