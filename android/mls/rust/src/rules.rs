//! Gom's own checks of every change to a chat's keys, and of every group a device is offered (docs/encryption.md §4; the web's
//! `rules.ts`). OpenMLS checks signatures and the tree, not who may change what. A group is judged by its member list, a
//! one-to-one chat by its two people's account keys.

use crate::list::{LIST, MemberList, decode_list};
use crate::trust::{self, Leaf, Person};
use crate::{Before, Chat, MlsError, Result};
use openmls::prelude::*;

/// A group as a step leaves it, or as it is offered.
pub(crate) struct View {
    pub(crate) extensions: Extensions<GroupContext>,
    /// Each with its place in the tree, by which a commit removes it.
    pub(crate) members: Vec<(u32, Leaf)>,
    pub(crate) epoch: u64,
}

impl View {
    pub(crate) fn leaves(&self) -> impl Iterator<Item = &Leaf> {
        self.members.iter().map(|(_, leaf)| leaf)
    }

    pub(crate) fn at(&self, index: u32) -> Result<Leaf> {
        let found = self.members.iter().find(|(place, _)| *place == index);
        found.map(|(_, leaf)| leaf.clone()).ok_or(MlsError::Refused)
    }
}

/// One commit, seen before it is taken. `external`: a device adding itself; `joiner` is then its leaf.
pub(crate) struct Change {
    pub(crate) external: bool,
    pub(crate) joiner: Option<Leaf>,
    pub(crate) proposals: Vec<ProposalType>,
    pub(crate) removed: Vec<Leaf>,
}

fn allow(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(MlsError::Refused) }
}

/// The group's list, when its context holds exactly `required_capabilities`, naming the list alone, and the list.
pub(crate) fn list_of(extensions: &Extensions<GroupContext>) -> Result<MemberList> {
    let required = extensions.required_capabilities().ok_or(MlsError::Refused)?;
    let list = extensions.unknown(LIST).ok_or(MlsError::Refused)?;
    allow(
        extensions.iter().count() == 2
            && required.extension_types() == [ExtensionType::Unknown(LIST)]
            && required.proposal_types().is_empty()
            && required.credential_types().is_empty(),
    )?;
    decode_list(list.0.clone())
}

/// A one-to-one chat's group holds nothing beside its members, or, once its keys have been started again, a list that names
/// nobody and only says what its numbers continue from (E2E-101).
fn bare(extensions: &Extensions<GroupContext>) -> Result<()> {
    if extensions.iter().next().is_none() {
        return Ok(());
    }
    let list = list_of(extensions)?;
    allow(list.people.is_empty() && list.base > 0)
}

fn person<'a>(people: &'a [Person], user_id: &str) -> Option<&'a Person> {
    people.iter().find(|p| p.user_id == user_id)
}

/// A key the list newly names for a member must be one the server also gives for them, or one pinned here. Of somebody who is no
/// longer a member nothing is known to hold it against.
fn given(people: &[Person], user_id: &str, key: &[u8]) -> Result<()> {
    allow(
        person(people, user_id)
            .is_none_or(|p| p.account_key == key || p.earlier_keys.iter().any(|k| k == key) || p.waiting_key.as_deref() == Some(key)),
    )
}

/// Every device is of a listed person and certified under the listed key; one this change brings, under no other.
fn listed(view: &View, list: &MemberList, people: &[Person], is_new: impl Fn(&Leaf) -> bool) -> Result<()> {
    for leaf in view.leaves() {
        let key = list
            .of(&leaf.user_id)
            .and_then(|entry| entry.account_key.as_deref())
            .ok_or(MlsError::Refused)?;
        let earlier = || {
            person(people, &leaf.user_id).is_some_and(|p| {
                std::iter::once(&p.account_key)
                    .chain(&p.earlier_keys)
                    .any(|k| trust::certified(k, leaf))
            })
        };
        allow(trust::certified(key, leaf) || (!is_new(leaf) && earlier()))?;
    }
    Ok(())
}

fn same(a: &Leaf, b: &Leaf) -> bool {
    a.user_id == b.user_id && a.device_id == b.device_id && a.public_key == b.public_key
}

/// A device joining by itself takes out at most its own old place.
fn own_place_only(change: &Change) -> Result<()> {
    if !change.external {
        return Ok(());
    }
    let joiner = change.joiner.as_ref().ok_or(MlsError::Refused)?;
    allow(change.removed.len() <= 1 && change.removed.iter().all(|leaf| leaf.user_id == joiner.user_id))
}

/// A welcome or group information: there is no state before it to compare with.
pub(crate) fn offered(chat: &Chat, view: &View) -> Result<()> {
    if !chat.group {
        bare(&view.extensions)?;
        return allow(view.leaves().all(|leaf| trust::accepted(leaf, &chat.people, false)));
    }
    let list = list_of(&view.extensions)?;
    for entry in &list.people {
        if let Some(key) = &entry.account_key {
            given(&chat.people, &entry.user_id, key)?;
        }
    }
    listed(view, &list, &chat.people, |_| false)
}

/// What a welcome or group information must also hold when it is taken in place of keys this device held (E2E-89): joined again,
/// or started again. `number`: the last one held. The numbers carry on, and in a group nobody gets to read more than the list
/// held said, apart from those listed since; a new start is by someone that list held and brings nobody new.
pub(crate) fn in_place(chat: &Chat, before: &Before, number: u64, view: &View) -> Result<()> {
    // One this device has been past already is not one to take.
    let restart = before.restart.as_ref().filter(|r| r.number > number);
    let list = match view.extensions.iter().next() {
        None => None,
        Some(_) => Some(list_of(&view.extensions)?),
    };
    let base = list.as_ref().map_or(0, |l| l.base);
    allow(match restart {
        None => base == before.list.as_ref().map_or(0, |l| l.base),
        Some(_) => u64::from(base) >= number,
    })?;
    if !chat.group {
        return Ok(());
    }
    let (was, now) = before.list.as_ref().zip(list).ok_or(MlsError::Refused)?;
    if let Some(by) = restart.and_then(|r| r.by.as_deref()) {
        allow(was.of(by).is_some())?;
    }
    // Up to here this device saw every change itself; only a later step may have listed someone anew.
    let since = match restart {
        Some(r) if r.number == number + 1 => r.number,
        _ => number,
    };
    allow(
        now.people
            .iter()
            .all(|entry| was.of(&entry.user_id).is_some_and(|w| w.first == entry.first) || u64::from(entry.first) > since),
    )
}

/// A commit: what it does, and the group before and after it.
pub(crate) fn step(chat: &Chat, before: &View, after: &View, change: &Change) -> Result<()> {
    let present = |leaf: &Leaf| before.leaves().any(|b| same(b, leaf));
    if !chat.group {
        bare(&after.extensions)?;
        allow(after.extensions == before.extensions)?;
        own_place_only(change)?;
        return allow(after.leaves().all(|leaf| trust::accepted(leaf, &chat.people, present(leaf))));
    }
    let (old, now) = (list_of(&before.extensions)?, list_of(&after.extensions)?);
    let may: &[ProposalType] = if change.external {
        &[ProposalType::ExternalInit, ProposalType::Remove]
    } else {
        &[ProposalType::Add, ProposalType::Remove, ProposalType::GroupContextExtensions]
    };
    // A device joining by itself cannot bring a proposal that changes an extension, the list among them.
    allow(change.proposals.iter().all(|p| may.contains(p)))?;
    own_place_only(change)?;
    allow(now.base == old.base)?;
    for entry in &now.people {
        let was = old.of(&entry.user_id);
        allow(match was {
            None => u64::from(entry.first) == u64::from(now.base) + after.epoch + 1,
            Some(was) => was.first == entry.first,
        })?;
        if entry.account_key == was.and_then(|w| w.account_key.clone()) {
            continue;
        }
        // Never taken away, and changed only to one somebody gave.
        given(&chat.people, &entry.user_id, entry.account_key.as_deref().ok_or(MlsError::Refused)?)?;
    }
    listed(after, &now, &chat.people, |leaf| !present(leaf))
}
