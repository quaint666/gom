//! Gom's MLS steps on the device: the counterpart of the web's `Scripts/e2e/mls.ts`, on OpenMLS.
//!
//! A group's state is a value: every call takes the saved bytes and gives new ones, so a step is kept only once the server has
//! taken it, and a refused one leaves nothing behind. OpenMLS has no callback that judges a credential, so every call that takes a
//! group, a welcome or a step checks the resulting devices itself (`trust.rs`).

mod handover;
mod link;
mod list;
mod rules;
mod state;
mod trust;

use ed25519_dalek::{Signer, SigningKey};
pub use handover::{hpke_open, hpke_public_key, hpke_seal};
pub use link::{LinkPair, link_open, link_pair, link_seal};
use list::LIST;
pub use list::{Listed, MemberList, decode_list, encode_list};
use openmls::group::LeafNodeLifetimePolicy;
use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_traits::OpenMlsProvider;
use rules::{Change, View};
use state::Provider;
use std::time::{SystemTime, UNIX_EPOCH};
pub use trust::{Leaf, Member, Person};

uniffi::setup_scaffolding!();

/// MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519 (0x0010, draft-ietf-mls-pq-ciphersuites).
const SUITE: Ciphersuite = Ciphersuite::MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519;

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum MlsError {
    /// A group, welcome or step holds something a member's device does not accept.
    #[error("a device that is not its person's, or a group that is not this chat's")]
    Refused,
    /// A verified person's key changed: nothing is sent until the change is approved.
    #[error("a changed key waits for approval")]
    Blocked,
    /// The keys hold, or would hold, a device nothing may be sealed to.
    #[error("the keys hold a removed, retired or uncertified device")]
    OutOfDate,
    #[error("{why}")]
    Invalid { why: String },
}

type Result<T> = std::result::Result<T, MlsError>;

fn invalid<E: std::fmt::Debug>(e: E) -> MlsError {
    MlsError::Invalid { why: format!("{e:?}") }
}

/// The chat a call is about, as this device knows it.
#[derive(uniffi::Record, Clone)]
pub struct Chat {
    pub id: String,
    /// A group's keys carry a member list and are judged by it.
    pub group: bool,
    /// Its members now, as the server names them.
    pub people: Vec<Person>,
}

/// A new start of a chat's keys, as the server tells of it.
#[derive(uniffi::Record, Clone)]
pub struct Restarted {
    /// The key number the new keys began at.
    pub number: u64,
    /// The person whose device made it, where that is known.
    pub by: Option<String>,
}

/// What this device last held of a chat's keys, by which a welcome or group taken in their place is judged (E2E-89). The last
/// number held is the call's `floor`.
#[derive(uniffi::Record, Clone)]
pub struct Before {
    /// `member_list` of the keys last held; nothing for a one-to-one chat whose keys were never started again.
    pub list: Option<MemberList>,
    pub restart: Option<Restarted>,
}

/// This device: its ids, its signing key and its account key's certificate.
#[derive(uniffi::Record)]
pub struct Me {
    pub user_id: String,
    pub device_id: String,
    pub device_secret: Vec<u8>,
    pub device_public: Vec<u8>,
    pub certificate: Vec<u8>,
}

#[derive(uniffi::Record)]
pub struct Package {
    /// What others add this device with.
    pub published: Vec<u8>,
    /// The private half, kept on this device.
    pub secret: Vec<u8>,
}

#[derive(uniffi::Record)]
pub struct Joined {
    pub state: Vec<u8>,
    pub commit: Vec<u8>,
    /// This device was in the keys already, and the commit takes its old place out.
    pub resync: bool,
}

#[derive(uniffi::Record)]
pub struct Step {
    pub state: Vec<u8>,
    pub commit: Vec<u8>,
    /// What the added devices join with.
    pub welcome: Option<Vec<u8>>,
}

#[derive(uniffi::Record)]
pub struct Applied {
    pub state: Vec<u8>,
    /// False once a step has taken this device out.
    pub active: bool,
    /// Whose device made the step: for the line that says who added whom (E2E-90).
    pub by: String,
}

#[derive(uniffi::Record)]
pub struct SealingKey {
    pub number: u64,
    pub key: Vec<u8>,
}

impl Me {
    fn signer(&self) -> SignatureKeyPair {
        SignatureKeyPair::from_raw(SUITE.signature_algorithm(), self.device_secret.clone(), self.device_public.clone())
    }

    fn credential(&self) -> CredentialWithKey {
        CredentialWithKey {
            credential: BasicCredential::new(trust::identity(&self.user_id, &self.device_id, &self.certificate)).into(),
            signature_key: self.device_public.clone().into(),
        }
    }
}

fn signing_key(secret: &[u8]) -> Result<SigningKey> {
    Ok(SigningKey::from_bytes(secret.try_into().map_err(invalid)?))
}

/// The public half of an Ed25519 key (Android has Ed25519 only from API 33).
#[uniffi::export]
pub fn public_key(secret: Vec<u8>) -> Result<Vec<u8>> {
    Ok(signing_key(&secret)?.verifying_key().to_bytes().to_vec())
}

/// An account key's certificate for one of its person's devices, as the web's `certify`.
#[uniffi::export]
pub fn certify(account_secret: Vec<u8>, user_id: String, device_id: String, device_public: Vec<u8>) -> Result<Vec<u8>> {
    sign(account_secret, trust::vouched(&user_id, &device_id, &device_public))
}

/// An Ed25519 signature, as a device signs its messages (Android has Ed25519 only from API 33).
#[uniffi::export]
pub fn sign(secret: Vec<u8>, message: Vec<u8>) -> Result<Vec<u8>> {
    Ok(signing_key(&secret)?.sign(&message).to_bytes().to_vec())
}

/// Whether `signature` is `public_key`'s over `message`. False also for a key or signature that is not one.
#[uniffi::export]
pub fn verify(public_key: Vec<u8>, message: Vec<u8>, signature: Vec<u8>) -> bool {
    trust::signed_by(&public_key, &message, &signature)
}

/// The suite's number, recorded with each chat.
#[uniffi::export]
pub fn suite() -> u16 {
    SUITE.into()
}

// Every device can be in a group: a group requires the member list's extension of each.
fn capabilities() -> Capabilities {
    let list = [ExtensionType::Unknown(LIST)];
    Capabilities::new(None, Some(&[SUITE]), Some(&list), None, Some(&[CredentialType::Basic]))
}

/// What a group's context holds: the member list, and that every device must know it. A step replaces both at once.
fn list_extensions(list: MemberList) -> Result<Extensions<GroupContext>> {
    let required = RequiredCapabilitiesExtension::new(&[ExtensionType::Unknown(LIST)], &[], &[]);
    Extensions::from_vec(vec![
        Extension::RequiredCapabilities(required),
        Extension::Unknown(LIST, UnknownExtension(encode_list(list)?)),
    ])
    .map_err(invalid)
}

/// How long a key package of this device lasts, as the web's: 83 days in all (OpenMLS's limit is 84), starting a day back for a
/// clock that is behind.
fn lifetime() -> Lifetime {
    const DAY: u64 = 24 * 60 * 60;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs());
    Lifetime::init(now.saturating_sub(DAY), now + 82 * DAY)
}

fn join_config() -> MlsGroupJoinConfig {
    MlsGroupJoinConfig::builder()
        .wire_format_policy(PURE_PLAINTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .build()
}

fn read(bytes: &[u8]) -> Result<MlsMessageBodyIn> {
    Ok(MlsMessageIn::tls_deserialize_exact(bytes).map_err(invalid)?.extract())
}

fn write(message: &MlsMessageOut) -> Result<Vec<u8>> {
    message.tls_serialize_detached().map_err(invalid)
}

fn key_package(provider: &Provider, published: &[u8]) -> Result<KeyPackage> {
    let MlsMessageBodyIn::KeyPackage(package) = read(published)? else {
        return Err(invalid("not a key package"));
    };
    package.validate(provider.crypto(), ProtocolVersion::Mls10).map_err(invalid)
}

/// The server could offer another chat's group as this one's. (One under another suite the library itself refuses, as a package
/// only names ours; a test holds it to that.)
fn ours(group: &MlsGroup, chat: &str) -> Result<()> {
    if group.group_id().as_slice() != chat.as_bytes() {
        return Err(MlsError::Refused);
    }
    Ok(())
}

/// The number messages are sealed under: the server's step number, the first being 1. A group's list says what its epochs count on
/// from, which is not 0 once its keys have been started again.
fn number(group: &MlsGroup) -> Result<u64> {
    let base = match group.extensions().unknown(LIST) {
        Some(list) => decode_list(list.0.clone())?.base,
        None => 0,
    };
    Ok(u64::from(base) + group.epoch().as_u64() + 1)
}

fn leaf(node: &LeafNode) -> Result<Leaf> {
    trust::leaf_of(node.credential(), node.signature_key().as_slice()).ok_or(MlsError::Refused)
}

fn leaves(members: impl Iterator<Item = openmls::prelude::Member>) -> Result<Vec<(u32, Leaf)>> {
    members
        .map(|m| {
            let leaf = trust::leaf_of(&m.credential, &m.signature_key).ok_or(MlsError::Refused)?;
            Ok((m.index.u32(), leaf))
        })
        .collect()
}

fn view(group: &MlsGroup) -> Result<View> {
    Ok(View {
        extensions: group.extensions().clone(),
        members: leaves(group.members())?,
        epoch: group.epoch().as_u64(),
    })
}

/// A group of this device alone takes its own checks, and a group's maker is in its list with the key it holds.
fn mine(me: &Me, chat: &Chat, view: &View) -> Result<()> {
    if !chat.group {
        return Ok(());
    }
    let list = rules::list_of(&view.extensions)?;
    let own = Leaf {
        user_id: me.user_id.clone(),
        device_id: me.device_id.clone(),
        public_key: me.device_public.clone(),
        certificate: me.certificate.clone(),
    };
    let key = list.of(&me.user_id).and_then(|entry| entry.account_key.as_deref());
    // Nothing is sent by a device whose person is not listed with the key it holds (E2E-84).
    if key.is_some_and(|key| trust::certified(key, &own)) {
        Ok(())
    } else {
        Err(MlsError::Refused)
    }
}

/// A group of this device alone: step 1. `list`: a group's member list; a one-to-one chat has none.
#[uniffi::export]
pub fn create(me: Me, chat: Chat, list: Option<MemberList>) -> Result<Vec<u8>> {
    trust::unblocked(&chat.people)?;
    let provider = Provider::default();
    let mut config = MlsGroupCreateConfig::builder()
        .ciphersuite(SUITE)
        .wire_format_policy(PURE_PLAINTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .capabilities(capabilities())
        .lifetime(lifetime());
    if let Some(list) = list {
        config = config.with_group_context_extensions(list_extensions(list)?);
    }
    let id = GroupId::from_slice(chat.id.as_bytes());
    let group = MlsGroup::new_with_group_id(&provider, &me.signer(), &config.build(), id, me.credential()).map_err(invalid)?;
    let made = view(&group)?;
    rules::offered(&chat, &made)?;
    mine(&me, &chat, &made)?;
    provider.save(Some(&group))
}

fn group_information(info: &[u8]) -> Result<openmls::messages::group_info::VerifiableGroupInfo> {
    let MlsMessageBodyIn::GroupInfo(info) = read(info)? else {
        return Err(invalid("not group information"));
    };
    Ok(info)
}

/// The group that group information offers, before this device is in it. OpenMLS shows a tree only to one who has joined, so a
/// throwaway key joins it, and nothing of that is kept or sent.
fn offer(chat_id: &str, info: &[u8]) -> Result<View> {
    let provider = Provider::default();
    let signer = SignatureKeyPair::new(SUITE.signature_algorithm()).map_err(invalid)?;
    let probe = CredentialWithKey {
        credential: BasicCredential::new(b"probe".to_vec()).into(),
        signature_key: signer.public().into(),
    };
    let (group, _) = external(&provider, &signer, probe, group_information(info)?)?;
    ours(&group, chat_id)?;
    let own = group.own_leaf_index();
    Ok(View {
        extensions: group.extensions().clone(),
        members: leaves(group.members().filter(|m| m.index != own))?,
        // The probe's own commit is not part of what is offered.
        epoch: group.epoch().as_u64() - 1,
    })
}

/// An external commit into the offered group.
fn external(
    provider: &Provider,
    signer: &SignatureKeyPair,
    credential: CredentialWithKey,
    info: openmls::messages::group_info::VerifiableGroupInfo,
) -> Result<(MlsGroup, MlsMessageOut)> {
    // Lifetimes are not judged in a group that is already there, as the web does not: a member's first one may long be over.
    let (group, bundle) = MlsGroup::external_commit_builder()
        .with_config(join_config())
        .skip_lifetime_validation()
        .build_group(provider, info, credential)
        .map_err(invalid)?
        .leaf_node_parameters(LeafNodeParameters::builder().with_capabilities(capabilities()).build())
        .load_psks(provider.storage())
        .map_err(invalid)?
        .build(provider.rand(), provider.crypto(), signer, |_| true)
        .map_err(invalid)?
        .finalize(provider)
        .map_err(invalid)?;
    Ok((group, bundle.into_commit()))
}

/// Whether a welcome or group may be taken at all, and, with `before`, in place of what was held.
fn judge(chat: &Chat, view: &View, floor: u64, before: Option<&Before>) -> Result<()> {
    rules::offered(chat, view)?;
    before.map_or(Ok(()), |before| rules::in_place(chat, before, floor, view))
}

/// The checks `join` makes of a group as it is offered, without joining it.
pub fn check_offer(chat: Chat, info: Vec<u8>, floor: u64, before: Option<Before>) -> Result<()> {
    judge(&chat, &offer(&chat.id, &info)?, floor, before.as_ref())
}

/// The member list group information says it holds, before anything is joined or checked against its members: by it a device
/// knows whether it may come in yet. Nothing for a group that has none.
#[uniffi::export]
pub fn info_list(chat_id: String, info: Vec<u8>) -> Result<Option<MemberList>> {
    let offered = offer(&chat_id, &info)?;
    if offered.extensions.iter().next().is_none() {
        return Ok(None);
    }
    rules::list_of(&offered.extensions).map(Some)
}

/// The member list of the saved group; nothing for one that has none.
#[uniffi::export]
pub fn member_list(state: Vec<u8>) -> Result<Option<MemberList>> {
    let (_, group) = state::open(&state)?;
    if group.extensions().iter().next().is_none() {
        return Ok(None);
    }
    rules::list_of(group.extensions()).map(Some)
}

/// What another device needs to add itself.
#[uniffi::export]
pub fn group_info(me: Me, state: Vec<u8>) -> Result<Vec<u8>> {
    let (provider, group) = state::open(&state)?;
    write(&group.export_group_info(provider.crypto(), &me.signer(), true).map_err(invalid)?)
}

/// This device adds itself from what the server holds (an external commit). One that is in the group already, as when its welcome
/// is gone, takes its old place out in the same commit (`resync`). `floor`: the last key number this device held, 0 for none; a
/// group that is not past it is an old one offered again. `before`: given when the group is taken in place of keys this device
/// held and could not follow; nothing for a first join, and for a person who left the group and came back.
#[uniffi::export]
pub fn join(me: Me, chat: Chat, info: Vec<u8>, floor: u64, before: Option<Before>) -> Result<Joined> {
    trust::unblocked(&chat.people)?;
    let resync = offer(&chat.id, &info)?.leaves().any(|m| m.public_key == me.device_public);
    let provider = Provider::default();
    let (group, commit) = external(&provider, &me.signer(), me.credential(), group_information(&info)?)?;
    ours(&group, &chat.id)?;
    let joined = view(&group)?;
    judge(&chat, &joined, floor, before.as_ref())?;
    mine(&me, &chat, &joined)?;
    if number(&group)? <= floor {
        return Err(MlsError::Refused);
    }
    Ok(Joined {
        state: provider.save(Some(&group))?,
        commit: write(&commit)?,
        resync,
    })
}

/// What this device publishes so that others can add it while it is away. It runs out (`lifetime`): the app renews it.
#[uniffi::export]
pub fn new_package(me: Me) -> Result<Package> {
    let provider = Provider::default();
    let bundle = KeyPackage::builder()
        .leaf_node_capabilities(capabilities())
        .key_package_lifetime(lifetime())
        .build(SUITE, &provider, &me.signer(), me.credential())
        .map_err(invalid)?;
    let published = write(&MlsMessageOut::from(bundle.key_package().clone()))?;
    Ok(Package {
        published,
        secret: provider.save(None)?,
    })
}

/// Whose a published package says it is; nothing when it cannot be added (not one Gom wrote, or run out: the check includes that).
#[uniffi::export]
pub fn package_leaf(published: Vec<u8>) -> Option<Leaf> {
    let package = key_package(&Provider::default(), &published).ok()?;
    let leaf = package.leaf_node();
    trust::leaf_of(leaf.credential(), leaf.signature_key().as_slice())
}

/// Whether a published package can be added to a group: one made before groups cannot, and is replaced.
#[uniffi::export]
pub fn package_fits_groups(published: Vec<u8>) -> bool {
    key_package(&Provider::default(), &published).is_ok_and(|package| {
        package
            .leaf_node()
            .capabilities()
            .extensions()
            .contains(&ExtensionType::Unknown(LIST))
    })
}

/// Nothing may be sealed to what the keys hold: every device is current, and a group lists nobody who has gone.
fn all_current(chat: &Chat, group: &MlsGroup) -> Result<bool> {
    let listed_are_members = !chat.group
        || rules::list_of(group.extensions())?
            .people
            .iter()
            .all(|entry| chat.people.iter().any(|p| p.user_id == entry.user_id));
    Ok(listed_are_members && trust::all_current(group, &chat.people))
}

/// A step of a device already in the group: new keys, without the members at `remove`, with those of the packages in `add`, and
/// with `list` in place of the group's when given. The group it leaves may hold no device that nothing may be sealed to, and the
/// step is one the other devices will take.
#[uniffi::export]
pub fn step(me: Me, state: Vec<u8>, chat: Chat, remove: Vec<u32>, add: Vec<Vec<u8>>, list: Option<MemberList>) -> Result<Step> {
    trust::unblocked(&chat.people)?;
    let (provider, mut group) = state::open(&state)?;
    ours(&group, &chat.id)?;
    let before = view(&group)?;
    mine(&me, &chat, &before)?;
    let add = add
        .iter()
        .map(|published| key_package(&provider, published))
        .collect::<Result<Vec<_>>>()?;
    let adding = !add.is_empty();
    let mut commit = group
        .commit_builder()
        .propose_removals(remove.into_iter().map(LeafNodeIndex::new))
        .propose_adds(add);
    if let Some(list) = list {
        commit = commit.propose_group_context_extensions(list_extensions(list)?).map_err(invalid)?;
    }
    let bundle = commit
        .load_psks(provider.storage())
        .map_err(invalid)?
        .build(provider.rand(), provider.crypto(), &me.signer(), |_| true)
        .map_err(invalid)?
        .stage_commit(&provider)
        .map_err(invalid)?;
    let welcome = match bundle.to_welcome_msg() {
        Some(welcome) if adding => Some(write(&welcome)?),
        _ => None,
    };
    let commit = write(bundle.commit())?;
    let change = change(&before, group.pending_commit().ok_or_else(|| invalid("no step"))?, false)?;
    group.merge_pending_commit(&provider).map_err(invalid)?;
    if !all_current(&chat, &group)? {
        return Err(MlsError::OutOfDate);
    }
    let after = view(&group)?;
    rules::step(&chat, &before, &after, &change)?;
    Ok(Step {
        state: provider.save(Some(&group))?,
        commit,
        welcome,
    })
}

/// Joins at the step that added this device. `floor` and `before`: as `join`'s, so an old welcome offered again is refused.
#[uniffi::export]
pub fn welcomed(chat: Chat, welcome: Vec<u8>, package: Package, floor: u64, before: Option<Before>) -> Result<Vec<u8>> {
    let MlsMessageBodyIn::Welcome(welcome) = read(&welcome)? else {
        return Err(invalid("not a welcome"));
    };
    let provider = Provider::load(&package.secret)?.0;
    let group = StagedWelcome::build_from_welcome(&provider, &join_config(), welcome)
        .map_err(invalid)?
        .skip_lifetime_validation()
        .build()
        .map_err(invalid)?
        .into_group(&provider)
        .map_err(invalid)?;
    ours(&group, &chat.id)?;
    judge(&chat, &view(&group)?, floor, before.as_ref())?;
    if number(&group)? <= floor {
        return Err(MlsError::Refused);
    }
    provider.save(Some(&group))
}

/// What a commit does, read from the commit: the state of a device it takes out is left partly as it was.
fn change(before: &View, staged: &StagedCommit, external: bool) -> Result<Change> {
    Ok(Change {
        external,
        joiner: match (external, staged.update_path_leaf_node()) {
            (true, Some(node)) => Some(leaf(node)?),
            _ => None,
        },
        proposals: staged.queued_proposals().map(|p| p.proposal().proposal_type()).collect(),
        removed: staged
            .remove_proposals()
            .map(|p| before.at(p.remove_proposal().removed().u32()))
            .collect::<Result<Vec<_>>>()?,
    })
}

/// Another device's step. Fails when it is not a commit, does not follow this state, brings a device that is not accepted or does
/// what the rules do not allow, also when it takes this device out. Nothing of a refused one is kept.
#[uniffi::export]
pub fn apply(state: Vec<u8>, chat: Chat, commit: Vec<u8>) -> Result<Applied> {
    let (provider, mut group) = state::open(&state)?;
    ours(&group, &chat.id)?;
    let before = view(&group)?;
    let message = MlsMessageIn::tls_deserialize_exact(&commit)
        .map_err(invalid)?
        .try_into_protocol_message()
        .map_err(invalid)?;
    let processed = group
        .process_message_with_lifetime_policy(&provider, message, LeafNodeLifetimePolicy::Skip)
        .map_err(invalid)?;
    let committer = match processed.sender() {
        Sender::Member(index) => Some(index.u32()),
        Sender::NewMemberCommit => None,
        _ => return Err(invalid("not a step")),
    };
    let ProcessedMessageContent::StagedCommitMessage(staged) = processed.into_content() else {
        return Err(invalid("not a step"));
    };
    let change = change(&before, &staged, committer.is_none())?;
    // The group the step would make, worked out before it is taken.
    let gone: Vec<u32> = staged.remove_proposals().map(|p| p.remove_proposal().removed().u32()).collect();
    let path = staged.update_path_leaf_node().map(leaf).transpose()?;
    // A member's own place, or, for a device adding itself, the one it brings.
    let by = match (committer, &path) {
        (Some(index), _) => before.at(index)?.user_id,
        (None, Some(joiner)) => joiner.user_id.clone(),
        (None, None) => return Err(invalid("not a step")),
    };
    let mut members = before
        .members
        .iter()
        .filter(|(index, _)| !gone.contains(index) && !(path.is_some() && committer == Some(*index)))
        .map(|(_, leaf)| (u32::MAX, leaf.clone()))
        .collect::<Vec<_>>();
    for add in staged.add_proposals() {
        members.push((u32::MAX, leaf(add.add_proposal().key_package().leaf_node())?));
    }
    members.extend(path.map(|leaf| (u32::MAX, leaf)));
    let after = View {
        extensions: staged.group_context().extensions().clone(),
        members,
        epoch: staged.group_context().epoch().as_u64(),
    };
    rules::step(&chat, &before, &after, &change)?;
    group.merge_staged_commit(&provider, *staged).map_err(invalid)?;
    Ok(Applied {
        state: provider.save(Some(&group))?,
        active: group.is_active(),
        by,
    })
}

/// The devices in the group.
#[uniffi::export]
pub fn members(state: Vec<u8>) -> Result<Vec<Member>> {
    Ok(trust::members(&state::open(&state)?.1))
}

/// The members nothing may be sealed to: a step leaves them out first.
#[uniffi::export]
pub fn outdated(state: Vec<u8>, people: Vec<Person>) -> Result<Vec<Member>> {
    Ok(trust::stale(&state::open(&state)?.1, &people))
}

/// Still in the group.
#[uniffi::export]
pub fn active(state: Vec<u8>) -> Result<bool> {
    Ok(state::open(&state)?.1.is_active())
}

/// The number messages are sealed under: the server's step number, the first being 1.
#[uniffi::export]
pub fn key_number(state: Vec<u8>) -> Result<u64> {
    number(&state::open(&state)?.1)
}

fn exported(provider: &Provider, group: &MlsGroup) -> Result<Vec<u8>> {
    let chat = group.group_id().as_slice();
    let key = group
        .export_secret(provider.crypto(), "gom content key", chat, 32)
        .map_err(invalid)?;
    Ok(key.as_slice().to_vec())
}

/// This step's content key, to keep for opening messages. To seal one, ask `sealing_key`.
#[uniffi::export]
pub fn content_key(state: Vec<u8>) -> Result<Vec<u8>> {
    let (provider, group) = state::open(&state)?;
    exported(&provider, &group)
}

/// The key new messages are sealed with, only while every device in the group may read them.
#[uniffi::export]
pub fn sealing_key(state: Vec<u8>, chat: Chat) -> Result<SealingKey> {
    trust::unblocked(&chat.people)?;
    let (provider, group) = state::open(&state)?;
    ours(&group, &chat.id)?;
    // This device among them: taken out, the library itself gives no key.
    if !all_current(&chat, &group)? {
        return Err(MlsError::OutOfDate);
    }
    Ok(SealingKey {
        number: number(&group)?,
        key: exported(&provider, &group)?,
    })
}
