//! Gom's certificate and membership rules, each through the library's own interface. A forged device is made by a member who
//! trusts the forger's key (`fooled`); everyone else judges it by the keys they have pinned.

use base64::{Engine, engine::general_purpose::STANDARD};
use gom_mls::*;
use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use openmls_traits::OpenMlsProvider;

const CHAT: &str = "chat-1";
// Account keys, by their seed.
const AN: u8 = 1;
const BINH: u8 = 2;
const MALLORY: u8 = 9;
const AN_BEFORE: u8 = 7;

fn key(seed: u8) -> Vec<u8> {
    public_key(vec![seed; 32]).unwrap()
}

/// A device of `user`, its own key made from `seed`, certified by the account key of `account`.
fn device(user: &str, id: &str, seed: u8, account: u8) -> Me {
    let certificate = certify(vec![account; 32], user.into(), id.into(), key(seed)).unwrap();
    Me {
        user_id: user.into(),
        device_id: id.into(),
        device_secret: vec![seed; 32],
        device_public: key(seed),
        certificate,
    }
}

fn an() -> Me {
    device("1", "an-phone", 11, AN)
}
fn an_laptop() -> Me {
    device("1", "an-laptop", 12, AN)
}
fn binh() -> Me {
    device("2", "binh-phone", 21, BINH)
}
/// Says it is An's, and is certified by somebody else's account key.
fn forged() -> Me {
    device("1", "forged", 99, MALLORY)
}

fn person(user: &str, account: u8, live: &[&str]) -> Person {
    Person {
        user_id: user.into(),
        account_key: key(account),
        earlier_keys: vec![],
        live_devices: live.iter().map(|d| d.to_string()).collect(),
        waiting: false,
    }
}

fn people() -> Vec<Person> {
    vec![person("1", AN, &["an-phone", "an-laptop"]), person("2", BINH, &["binh-phone"])]
}

/// The people as a member sees them who was given the forger's key for An's.
fn fooled() -> Vec<Person> {
    let mut all = people();
    all[0] = Person {
        earlier_keys: vec![key(AN)],
        ..person("1", MALLORY, &["forged"])
    };
    all
}

fn info(me: Me, state: &[u8]) -> Vec<u8> {
    group_info(me, state.to_vec()).unwrap()
}

/// An's group with Bình added to it: each one's state.
fn two() -> (Vec<u8>, Vec<u8>) {
    let alone = create(an(), CHAT.into(), people()).unwrap();
    let package = new_package(binh()).unwrap();
    let step = step(an(), alone, vec![], vec![package.published.clone()], people()).unwrap();
    let joined = welcomed(CHAT.into(), step.welcome.unwrap(), package, people()).unwrap();
    (step.state, joined)
}

fn index_of(state: &[u8], device: &str) -> u32 {
    members(state.to_vec())
        .unwrap()
        .iter()
        .find(|m| m.leaf.device_id == device)
        .unwrap()
        .index
}

fn refused<T>(result: Result<T, MlsError>) -> bool {
    matches!(result, Err(MlsError::Refused))
}
fn out_of_date<T>(result: Result<T, MlsError>) -> bool {
    matches!(result, Err(MlsError::OutOfDate))
}
fn blocked<T>(result: Result<T, MlsError>) -> bool {
    matches!(result, Err(MlsError::Blocked))
}

// no requirement: the path every other test here stands on
#[test]
fn both_sides_of_a_step_have_the_same_key() {
    let (a, b) = two();
    assert_eq!(content_key(a.clone()).unwrap(), content_key(b.clone()).unwrap());
    assert_eq!(key_number(b.clone()).unwrap(), 2);
    assert_eq!(sealing_key(b, people()).unwrap().key, sealing_key(a, people()).unwrap().key);
}

// Requirement: E2E-44
#[test]
fn a_step_that_brings_an_uncertified_device_is_refused() {
    let (a, _) = two();
    let commit = join(forged(), CHAT.into(), info(an(), &a), fooled()).unwrap().commit;
    assert!(refused(apply(a, commit, people())));
}

// Requirement: E2E-44
#[test]
fn a_group_holding_an_uncertified_device_is_not_joined() {
    let (a, _) = two();
    let with_it = join(forged(), CHAT.into(), info(an(), &a), fooled()).unwrap();
    assert!(refused(join(an_laptop(), CHAT.into(), info(forged(), &with_it.state), people())));
}

// Requirement: E2E-44
#[test]
fn a_welcome_to_a_group_holding_an_uncertified_device_is_refused() {
    let theirs = create(forged(), CHAT.into(), fooled()).unwrap();
    let package = new_package(binh()).unwrap();
    let step = step(forged(), theirs, vec![], vec![package.published.clone()], fooled()).unwrap();
    assert!(refused(welcomed(CHAT.into(), step.welcome.unwrap(), package, people())));
}

// Requirement: E2E-44
#[test]
fn an_uncertified_device_is_not_added() {
    let (a, _) = two();
    let published = new_package(forged()).unwrap().published;
    assert!(out_of_date(step(an(), a, vec![], vec![published], people())));
}

// Requirement: E2E-44
#[test]
fn an_uncertified_device_starts_no_group() {
    assert!(refused(create(forged(), CHAT.into(), people())));
}

// Requirement: E2E-44
#[test]
fn a_device_of_someone_outside_the_chat_is_refused() {
    let (a, _) = two();
    let only_binh = vec![person("2", BINH, &["binh-phone"])];
    assert!(refused(join(binh(), CHAT.into(), info(an(), &a), only_binh)));
}

// Requirement: E2E-44
#[test]
fn an_earlier_key_counts_only_for_a_device_since_removed_or_replaced() {
    let old = || device("1", "an-old", 13, AN_BEFORE);
    let mut before = people();
    before[0] = person("1", AN_BEFORE, &["an-old"]);
    let theirs = create(old(), CHAT.into(), before).unwrap();
    let offered = info(old(), &theirs);
    let mut now = people();
    now[0].earlier_keys = vec![key(AN_BEFORE)];
    assert!(join(binh(), CHAT.into(), offered.clone(), now.clone()).is_ok(), "removed since");
    now[0].live_devices.push("an-old".into());
    assert!(refused(join(binh(), CHAT.into(), offered, now)), "still live");
}

// Requirement: E2E-44
#[test]
fn a_device_already_in_the_group_may_be_under_an_earlier_key() {
    let (a, b) = two();
    let commit = step(an(), a, vec![], vec![], people()).unwrap().commit;
    // An's account key has been replaced since, and the server still lists the device: it is taken out before anything is sealed.
    let mut now = people();
    now[0] = Person {
        earlier_keys: vec![key(AN)],
        ..person("1", AN_BEFORE, &["an-phone"])
    };
    let after = apply(b, commit, now.clone()).unwrap();
    assert!(out_of_date(sealing_key(after.state, now)));
}

// Requirement: E2E-46
#[test]
fn nothing_is_sealed_while_a_removed_device_is_in_the_keys() {
    let (a, _) = two();
    let mut gone = people();
    gone[1].live_devices.clear();
    assert!(out_of_date(sealing_key(a.clone(), gone.clone())));
    assert_eq!(
        outdated(a.clone(), gone.clone())
            .unwrap()
            .iter()
            .map(|m| &m.leaf.device_id)
            .collect::<Vec<_>>(),
        ["binh-phone"]
    );
    let without = step(an(), a.clone(), vec![index_of(&a, "binh-phone")], vec![], gone.clone()).unwrap();
    assert!(sealing_key(without.state, gone).is_ok());
}

// Requirement: E2E-46
#[test]
fn a_step_must_leave_a_removed_device_out() {
    let (a, _) = two();
    let mut gone = people();
    gone[1].live_devices.clear();
    assert!(out_of_date(step(an(), a, vec![], vec![], gone)));
}

// Requirement: E2E-46
#[test]
fn nothing_is_sealed_to_a_device_certified_under_an_earlier_key() {
    let (a, _) = two();
    let mut now = people();
    now[1] = Person {
        earlier_keys: vec![key(BINH)],
        ..person("2", AN_BEFORE, &["binh-phone"])
    };
    assert!(out_of_date(sealing_key(a, now)));
}

// Requirement: E2E-45
#[test]
fn nothing_is_sent_while_a_changed_key_waits() {
    let (a, _) = two();
    let mut waiting = people();
    waiting[1].waiting = true;
    assert!(blocked(create(an(), CHAT.into(), waiting.clone())));
    assert!(blocked(join(an_laptop(), CHAT.into(), info(an(), &a), waiting.clone())));
    assert!(blocked(step(an(), a.clone(), vec![], vec![], waiting.clone())));
    assert!(blocked(sealing_key(a, waiting)));
}

// no requirement: no line says it yet; a server could offer one chat's keys as another's
#[test]
fn another_chats_group_is_refused() {
    let alone = create(an(), CHAT.into(), people()).unwrap();
    assert!(refused(join(an_laptop(), "chat-2".into(), info(an(), &alone), people())));
    let package = new_package(binh()).unwrap();
    let step = step(an(), alone, vec![], vec![package.published.clone()], people()).unwrap();
    assert!(refused(welcomed("chat-2".into(), step.welcome.unwrap(), package, people())));
}

// Requirement: E2E-44
#[test]
fn a_package_with_a_credential_gom_did_not_write_is_not_added() {
    let (a, _) = two();
    let suite = Ciphersuite::MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519;
    let provider = OpenMlsRustCrypto::default();
    let signer = SignatureKeyPair::from_raw(suite.signature_algorithm(), vec![31; 32], key(31));
    let credential = CredentialWithKey {
        credential: BasicCredential::new(b"nobody".to_vec()).into(),
        signature_key: key(31).into(),
    };
    let package = KeyPackage::builder()
        .leaf_node_capabilities(Capabilities::new(None, Some(&[suite]), None, None, Some(&[CredentialType::Basic])))
        .build(suite, &provider, &signer, credential)
        .unwrap();
    let published = MlsMessageOut::from(package.key_package().clone()).tls_serialize_detached().unwrap();
    assert!(out_of_date(step(an(), a, vec![], vec![published], people())));
}

// no requirement: what the app is told when its own device is taken out
#[test]
fn a_removed_device_learns_it_and_seals_nothing_more() {
    let (a, b) = two();
    let mut gone = people();
    gone[1].live_devices.clear();
    let without = step(an(), a.clone(), vec![index_of(&a, "binh-phone")], vec![], gone.clone()).unwrap();
    let applied = apply(b, without.commit, gone).unwrap();
    assert!(!applied.active);
    assert!(!active(applied.state.clone()).unwrap());
    assert!(sealing_key(applied.state, people()).is_err());
}

// no requirement: a chat's suite is fixed; the server could offer a group under a weaker one
#[test]
fn a_group_under_another_suite_is_refused() {
    let other = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
    let provider = OpenMlsRustCrypto::default();
    let me = an();
    let signer = SignatureKeyPair::from_raw(other.signature_algorithm(), me.device_secret.clone(), me.device_public.clone());
    let identity = format!(r#"{{"u":"1","d":"an-phone","c":"{}"}}"#, STANDARD.encode(&me.certificate));
    let credential = CredentialWithKey {
        credential: BasicCredential::new(identity.into_bytes()).into(),
        signature_key: key(11).into(),
    };
    let config = MlsGroupCreateConfig::builder()
        .ciphersuite(other)
        .wire_format_policy(PURE_PLAINTEXT_WIRE_FORMAT_POLICY)
        .use_ratchet_tree_extension(true)
        .build();
    let group = MlsGroup::new_with_group_id(&provider, &signer, &config, GroupId::from_slice(CHAT.as_bytes()), credential).unwrap();
    let offered = group
        .export_group_info(provider.crypto(), &signer, true)
        .unwrap()
        .tls_serialize_detached()
        .unwrap();
    assert!(join(an_laptop(), CHAT.into(), offered, people()).is_err());
}

// no requirement: the library's own refusal, which the app relies on
#[test]
fn a_step_is_not_applied_twice() {
    let (a, b) = two();
    let commit = step(an(), a, vec![], vec![], people()).unwrap().commit;
    let once = apply(b, commit.clone(), people()).unwrap();
    assert!(apply(once.state, commit, people()).is_err());
}

// no requirement: the web's lifetime (its E2E-71 is not in main yet); OpenMLS takes no more than 84 days
#[test]
fn a_package_lasts_83_days_from_a_day_ago() {
    let published = new_package(binh()).unwrap().published;
    let MlsMessageBodyIn::KeyPackage(package) = MlsMessageIn::tls_deserialize_exact(&published).unwrap().extract() else {
        panic!()
    };
    let package = package
        .validate(OpenMlsRustCrypto::default().crypto(), ProtocolVersion::Mls10)
        .unwrap();
    let (from, to) = (package.life_time().not_before(), package.life_time().not_after());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    assert_eq!(to - from, 83 * 86_400);
    assert!(from <= now - 86_400 && from > now - 86_400 - 60);
}

// no requirement: what the app publishes, read back
#[test]
fn a_package_says_whose_it_is() {
    let leaf = package_leaf(new_package(binh()).unwrap().published).unwrap();
    assert_eq!((leaf.user_id.as_str(), leaf.device_id.as_str()), ("2", "binh-phone"));
    assert!(package_leaf(vec![1, 2, 3]).is_none());
}
