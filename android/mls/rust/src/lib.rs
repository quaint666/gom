//! Gom's MLS steps on the device: the counterpart of the web's `Scripts/e2e/mls.ts`, on OpenMLS.
//!
//! A group's state is a value: every call takes the saved bytes and gives new ones, so a step is kept only once the server has
//! taken it, and a refused one leaves nothing behind. OpenMLS has no callback that judges a credential, so every call that takes a
//! group, a welcome or a step checks the resulting devices itself (`trust.rs`).

mod state;
mod trust;

use ed25519_dalek::{Signer, SigningKey};
use openmls::group::LeafNodeLifetimePolicy;
use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_traits::OpenMlsProvider;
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
    Ok(signing_key(&account_secret)?
        .sign(&trust::vouched(&user_id, &device_id, &device_public))
        .to_bytes()
        .to_vec())
}

/// The suite's number, recorded with each chat.
#[uniffi::export]
pub fn suite() -> u16 {
    SUITE.into()
}

fn capabilities() -> Capabilities {
    Capabilities::new(None, Some(&[SUITE]), None, None, Some(&[CredentialType::Basic]))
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

/// A group of this device alone: step 1.
#[uniffi::export]
pub fn create(me: Me, chat: String, people: Vec<Person>) -> Result<Vec<u8>> {
    trust::unblocked(&people)?;
    let provider = Provider::default();
    let config = MlsGroupCreateConfig::builder()
        .ciphersuite(SUITE)
        .wire_format_policy(PURE_PLAINTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .capabilities(capabilities())
        .lifetime(lifetime())
        .build();
    let id = GroupId::from_slice(chat.as_bytes());
    let group = MlsGroup::new_with_group_id(&provider, &me.signer(), &config, id, me.credential()).map_err(invalid)?;
    trust::check(&group, &people, &[])?;
    provider.save(Some(&group))
}

/// What another device needs to add itself.
#[uniffi::export]
pub fn group_info(me: Me, state: Vec<u8>) -> Result<Vec<u8>> {
    let (provider, group) = state::open(&state)?;
    write(&group.export_group_info(provider.crypto(), &me.signer(), true).map_err(invalid)?)
}

/// This device adds itself from what the server holds (an external commit).
#[uniffi::export]
pub fn join(me: Me, chat: String, info: Vec<u8>, people: Vec<Person>) -> Result<Joined> {
    trust::unblocked(&people)?;
    let MlsMessageBodyIn::GroupInfo(info) = read(&info)? else {
        return Err(invalid("not group information"));
    };
    let provider = Provider::default();
    // Lifetimes are not judged in a group that is already there, as the web does not: a member's first one may long be over.
    let (group, bundle) = MlsGroup::external_commit_builder()
        .with_config(join_config())
        .skip_lifetime_validation()
        .build_group(&provider, info, me.credential())
        .map_err(invalid)?
        .leaf_node_parameters(LeafNodeParameters::builder().with_capabilities(capabilities()).build())
        .load_psks(provider.storage())
        .map_err(invalid)?
        .build(provider.rand(), provider.crypto(), &me.signer(), |_| true)
        .map_err(invalid)?
        .finalize(&provider)
        .map_err(invalid)?;
    ours(&group, &chat)?;
    trust::check(&group, &people, &[])?;
    Ok(Joined {
        state: provider.save(Some(&group))?,
        commit: write(bundle.commit())?,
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

/// A step of a device already in the group: new keys, without the members at `remove` and with those of the packages in `add`.
/// The group it leaves may hold no device that nothing may be sealed to.
#[uniffi::export]
pub fn step(me: Me, state: Vec<u8>, remove: Vec<u32>, add: Vec<Vec<u8>>, people: Vec<Person>) -> Result<Step> {
    trust::unblocked(&people)?;
    let (provider, mut group) = state::open(&state)?;
    let add = add
        .iter()
        .map(|published| key_package(&provider, published))
        .collect::<Result<Vec<_>>>()?;
    let adding = !add.is_empty();
    let bundle = group
        .commit_builder()
        .propose_removals(remove.into_iter().map(LeafNodeIndex::new))
        .propose_adds(add)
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
    group.merge_pending_commit(&provider).map_err(invalid)?;
    if !trust::all_current(&group, &people) {
        return Err(MlsError::OutOfDate);
    }
    Ok(Step {
        state: provider.save(Some(&group))?,
        commit,
        welcome,
    })
}

/// Joins at the step that added this device.
#[uniffi::export]
pub fn welcomed(chat: String, welcome: Vec<u8>, package: Package, people: Vec<Person>) -> Result<Vec<u8>> {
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
    ours(&group, &chat)?;
    trust::check(&group, &people, &[])?;
    provider.save(Some(&group))
}

/// Another device's step. Fails when it does not follow this state or brings a device that is not accepted.
#[uniffi::export]
pub fn apply(state: Vec<u8>, commit: Vec<u8>, people: Vec<Person>) -> Result<Applied> {
    let (provider, mut group) = state::open(&state)?;
    let before = trust::leaves(&group);
    let message = MlsMessageIn::tls_deserialize_exact(&commit)
        .map_err(invalid)?
        .try_into_protocol_message()
        .map_err(invalid)?;
    let processed = group
        .process_message_with_lifetime_policy(&provider, message, LeafNodeLifetimePolicy::Skip)
        .map_err(invalid)?;
    let ProcessedMessageContent::StagedCommitMessage(staged) = processed.into_content() else {
        return Err(invalid("not a step"));
    };
    group.merge_staged_commit(&provider, *staged).map_err(invalid)?;
    trust::check(&group, &people, &before)?;
    Ok(Applied {
        state: provider.save(Some(&group))?,
        active: group.is_active(),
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
    Ok(state::open(&state)?.1.epoch().as_u64() + 1)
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
pub fn sealing_key(state: Vec<u8>, people: Vec<Person>) -> Result<SealingKey> {
    trust::unblocked(&people)?;
    let (provider, group) = state::open(&state)?;
    // This device among them: taken out, the library itself gives no key.
    if !trust::all_current(&group, &people) {
        return Err(MlsError::OutOfDate);
    }
    Ok(SealingKey {
        number: group.epoch().as_u64() + 1,
        key: exported(&provider, &group)?,
    })
}
