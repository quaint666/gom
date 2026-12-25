//! Whose a device is (docs/encryption.md §4): the rules the web keeps in `trust.ts` and `chat.ts`, kept here so that no path of
//! the library can be used without them.

use crate::MlsError;
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use ed25519_dalek::{Signature, VerifyingKey};
use openmls::prelude::{BasicCredential, Credential, MlsGroup};
use serde::{Deserialize, Serialize};

/// A member of the chat: what the server says of them, held against what this device has pinned.
#[derive(uniffi::Record, Clone)]
pub struct Person {
    pub user_id: String,
    /// The account key pinned on this device.
    pub account_key: Vec<u8>,
    /// Keys they had before: those pinned earlier and those the server lists as retired.
    pub earlier_keys: Vec<Vec<u8>>,
    /// Their devices the server lists as neither removed nor retired.
    pub live_devices: Vec<String>,
    /// A verified person's changed key is waiting for approval.
    pub waiting: bool,
}

/// What a device's credential says of it.
#[derive(uniffi::Record, Clone, PartialEq)]
pub struct Leaf {
    pub user_id: String,
    pub device_id: String,
    pub public_key: Vec<u8>,
    pub certificate: Vec<u8>,
}

#[derive(uniffi::Record)]
pub struct Member {
    /// The place in the tree, by which a step removes it.
    pub index: u32,
    pub leaf: Leaf,
}

#[derive(Serialize, Deserialize)]
struct Identity {
    u: String,
    d: String,
    c: String,
}

/// A device's MLS credential, as the web writes it.
pub(crate) fn identity(user_id: &str, device_id: &str, certificate: &[u8]) -> Vec<u8> {
    let identity = Identity {
        u: user_id.into(),
        d: device_id.into(),
        c: BASE64.encode(certificate),
    };
    serde_json::to_vec(&identity).expect("three strings")
}

/// What an account key signs.
pub(crate) fn vouched(user_id: &str, device_id: &str, device_public: &[u8]) -> Vec<u8> {
    format!("gom/device/v1\n{user_id}\n{device_id}\n{}", BASE64.encode(device_public)).into_bytes()
}

/// Nothing for a credential Gom did not write.
pub(crate) fn leaf_of(credential: &Credential, public_key: &[u8]) -> Option<Leaf> {
    let basic = BasicCredential::try_from(credential.clone()).ok()?;
    let Identity { u, d, c } = serde_json::from_slice(basic.identity()).ok()?;
    Some(Leaf {
        user_id: u,
        device_id: d,
        public_key: public_key.to_vec(),
        certificate: BASE64.decode(c).ok()?,
    })
}

fn certified(account_key: &[u8], leaf: &Leaf) -> bool {
    let check = || -> Option<()> {
        let account = VerifyingKey::from_bytes(account_key.try_into().ok()?).ok()?;
        let certificate = Signature::from_slice(&leaf.certificate).ok()?;
        account
            .verify_strict(&vouched(&leaf.user_id, &leaf.device_id, &leaf.public_key), &certificate)
            .ok()
    };
    check().is_some()
}

fn person<'a>(people: &'a [Person], leaf: &Leaf) -> Option<&'a Person> {
    people.iter().find(|p| p.user_id == leaf.user_id)
}

fn live(person: &Person, leaf: &Leaf) -> bool {
    person.live_devices.contains(&leaf.device_id)
}

/// Whether a device may be in a group (E2E-44). `present`: it was in it before the step.
fn accepted(leaf: &Leaf, people: &[Person], present: bool) -> bool {
    person(people, leaf).is_some_and(|p| {
        // One already there, or since removed or replaced, may be under an earlier key: it is taken out before anything is sealed.
        certified(&p.account_key, leaf) || ((present || !live(p, leaf)) && p.earlier_keys.iter().any(|key| certified(key, leaf)))
    })
}

/// Whether new messages may be sealed to a device (E2E-46).
fn current(leaf: &Leaf, people: &[Person]) -> bool {
    person(people, leaf).is_some_and(|p| certified(&p.account_key, leaf) && live(p, leaf))
}

/// Nothing is sent while a changed key waits for approval (E2E-45).
pub(crate) fn unblocked(people: &[Person]) -> Result<(), MlsError> {
    if people.iter().any(|p| p.waiting) {
        Err(MlsError::Blocked)
    } else {
        Ok(())
    }
}

pub(crate) fn members(group: &MlsGroup) -> Vec<Member> {
    group
        .members()
        .filter_map(|m| {
            leaf_of(&m.credential, &m.signature_key).map(|leaf| Member {
                index: m.index.u32(),
                leaf,
            })
        })
        .collect()
}

pub(crate) fn leaves(group: &MlsGroup) -> Vec<Leaf> {
    members(group).into_iter().map(|m| m.leaf).collect()
}

/// Every device of the group as it now stands must be accepted; `before` is who was in it.
pub(crate) fn check(group: &MlsGroup, people: &[Person], before: &[Leaf]) -> Result<(), MlsError> {
    let all = group
        .members()
        .all(|m| leaf_of(&m.credential, &m.signature_key).is_some_and(|leaf| accepted(&leaf, people, before.contains(&leaf))));
    if all { Ok(()) } else { Err(MlsError::Refused) }
}

pub(crate) fn all_current(group: &MlsGroup, people: &[Person]) -> bool {
    group
        .members()
        .all(|m| leaf_of(&m.credential, &m.signature_key).is_some_and(|leaf| current(&leaf, people)))
}

pub(crate) fn stale(group: &MlsGroup, people: &[Person]) -> Vec<Member> {
    members(group).into_iter().filter(|m| !current(&m.leaf, people)).collect()
}
