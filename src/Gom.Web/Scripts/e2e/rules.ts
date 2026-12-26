/**
 * Gom's own checks of every change to a chat's keys, and of every group a device is offered (docs/encryption.md §4). The MLS
 * library accepts far more than Gom does: it checks signatures and the tree, not who may change what. Each check throws, and
 * nothing of what it refused is kept. Another client must refuse the same (docs/encryption.md §10).
 */
import { defaultExtensionTypes, defaultProposalTypes, type GroupContextExtension } from 'ts-mls';
import { toBase64 } from '../keys/crypto.js';
import { decodeList, LIST, type MemberList } from './list.js';
import { vouchedBy, type Leaf } from './trust.js';

/** A group as a step leaves it, or as it is offered. */
export interface View { extensions: GroupContextExtension[]; members: Leaf[]; epoch: number }
/** One commit, seen before it is taken. `external`: a device adding itself; `joiner` is then its leaf. */
export interface Change {
  before: View; after: View; external: boolean; joiner: Leaf | null;
  /** The member's device that made it; null for a device adding itself. */
  committer: Leaf | null;
  proposals: number[]; removed: Leaf[];
}
export interface Rules {
  /** A welcome or group information: there is no state before it to compare with. */
  offered(view: View): void;
  step(change: Change): void;
}

/** A one-to-one chat's group holds nothing beside its members. */
const bare = (view: View): void => {
  if (view.extensions.length !== 0) throw new Error('a one-to-one chat’s group holds no extensions');
};
export const direct: Rules = { offered: bare, step: ({ after }) => bare(after) };

/** The group's list, when its context holds exactly `required_capabilities`, naming the list alone, and the list. */
export function listOf(extensions: GroupContextExtension[]): MemberList {
  const required = extensions.find((e) => e.extensionType === defaultExtensionTypes.required_capabilities);
  const list = extensions.find((e) => e.extensionType === LIST);
  if (extensions.length !== 2 || required === undefined || list === undefined) throw new Error('not a group’s extensions');
  const { extensionTypes, proposalTypes, credentialTypes } = required.extensionData as { extensionTypes: number[]; proposalTypes: number[]; credentialTypes: number[] };
  if (extensionTypes.length !== 1 || extensionTypes[0] !== LIST || proposalTypes.length !== 0 || credentialTypes.length !== 0)
    throw new Error('not a group’s required capabilities');
  return decodeList(list.extensionData as Uint8Array);
}

/** What this device goes by for a group's people, from the server's list of members and its own pins. */
export interface Known {
  /** The keys the list may name for a member: those the server gives and those pinned here. Null: not a member now. */
  keys(userId: string): string[] | null;
  /** Keys a device already in the group may still be certified under; it is taken out before anything is sealed. */
  earlier(userId: string): string[];
}

const same = (a: Leaf, b: Leaf) => a.userId === b.userId && a.deviceId === b.deviceId && toBase64(new Uint8Array(a.publicKey)) === toBase64(new Uint8Array(b.publicKey));

/** Every device is of a listed person and certified under the listed key; one that this change brings, under no other. */
function certified(view: View, list: MemberList, known: Known, isNew: (leaf: Leaf) => boolean): void {
  for (const leaf of view.members) {
    const key = list.people.get(leaf.userId)?.key ?? null;
    if (key === null) throw new Error('a device of a person not listed');
    if (!vouchedBy(leaf, isNew(leaf) ? [key] : [key, ...known.earlier(leaf.userId)])) throw new Error('a device not certified under the listed key');
  }
}

/** A key the list newly names for a member must be one the server also gives for them, or one pinned here. */
function given(id: string, key: string, known: Known): void {
  if (known.keys(id)?.includes(key) === false) throw new Error('an account key nobody gave');
}

export function group(known: Known): Rules {
  return {
    offered(view) {
      const list = listOf(view.extensions);
      for (const [id, { key }] of list.people) if (key !== null) given(id, key, known);
      certified(view, list, known, () => false);
    },
    step({ before, after, external, joiner, proposals, removed }) {
      const old = listOf(before.extensions), now = listOf(after.extensions);
      const may: number[] = external
        ? [defaultProposalTypes.external_init, defaultProposalTypes.remove]
        : [defaultProposalTypes.add, defaultProposalTypes.remove, defaultProposalTypes.group_context_extensions];
      // A device joining by itself cannot bring a proposal that changes an extension, the list among them.
      if (proposals.some((type) => !may.includes(type))) throw new Error('a step does nothing but add, remove and replace the list');
      // It takes out at most its own old place.
      if (external && (joiner === null || removed.length > 1 || removed.some((leaf) => leaf.userId !== joiner.userId)))
        throw new Error('a device joining by itself removed another’s');
      if (now.base !== old.base) throw new Error('the number base changed');
      for (const [id, entry] of now.people) {
        const was = old.people.get(id);
        if (was === undefined) {
          if (entry.first !== now.base + after.epoch + 1) throw new Error('a new entry whose first number is not this step’s');
        } else if (was.first !== entry.first) throw new Error('a first number changed');
        if (entry.key === (was?.key ?? null)) continue;
        if (entry.key === null) throw new Error('an account key taken away');
        given(id, entry.key, known);
      }
      certified(after, now, known, (leaf) => !before.members.some((b) => same(b, leaf)));
    },
  };
}
