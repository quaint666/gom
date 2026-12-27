//! A group's keys and member list, and what a device takes of them. The hostile steps are made with OpenMLS itself, on a
//! member's saved state: the wrapper does not make them, and the library alone takes most of them.

use base64::{Engine, engine::general_purpose::STANDARD};
use gom_mls::*;
use openmls::prelude::tls_codec::{Deserialize as _, Serialize as _};
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use openmls_traits::OpenMlsProvider;

const CHAT: &str = "55555555-5555-4555-8555-555555555555";
const ALICE: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CAROL: &str = "33333333-3333-4333-8333-333333333333";
const DAN: &str = "44444444-4444-4444-8444-444444444444";
const LIST: u16 = 0xF0A0;

fn key(seed: u8) -> Vec<u8> {
    public_key(vec![seed; 32]).unwrap()
}

/// The account key of a person, by its seed.
fn account(user: &str) -> u8 {
    user.as_bytes()[0] - b'0'
}

/// A device of `user`, its own key made from `seed`, certified by the account key made from `under`.
fn device_under(user: &str, seed: u8, under: u8) -> Me {
    let id = format!("device-{seed}");
    let certificate = certify(vec![under; 32], user.into(), id.clone(), key(seed)).unwrap();
    Me {
        user_id: user.into(),
        device_id: id,
        device_secret: vec![seed; 32],
        device_public: key(seed),
        certificate,
    }
}

fn device(user: &str, seed: u8) -> Me {
    device_under(user, seed, account(user))
}

fn alice() -> Me {
    device(ALICE, 11)
}
fn bob() -> Me {
    device(BOB, 21)
}
fn carol() -> Me {
    device(CAROL, 31)
}
fn dan() -> Me {
    device(DAN, 41)
}

fn person(user: &str) -> Person {
    let seed = account(user) * 10;
    Person {
        user_id: user.into(),
        account_key: key(account(user)),
        earlier_keys: vec![],
        live_devices: (1..5).map(|n| format!("device-{}", seed + n)).collect(),
        waiting_key: None,
    }
}

fn group_of(users: &[&str]) -> Chat {
    Chat {
        id: CHAT.into(),
        group: true,
        people: users.iter().map(|user| person(user)).collect(),
    }
}

/// Everybody is a member; only the first three are listed to start with.
fn everyone() -> Chat {
    group_of(&[ALICE, BOB, CAROL, DAN])
}

fn direct() -> Chat {
    Chat {
        group: false,
        ..group_of(&[ALICE, BOB])
    }
}

fn entry(user: &str, first: u32) -> Listed {
    Listed {
        user_id: user.into(),
        account_key: Some(key(account(user))),
        first,
    }
}

fn list_of(users: &[&str]) -> MemberList {
    MemberList {
        base: 0,
        people: users.iter().map(|user| entry(user, 1)).collect(),
    }
}

fn changed(list: &MemberList, change: impl FnOnce(&mut Vec<Listed>)) -> MemberList {
    let mut next = list.clone();
    change(&mut next.people);
    next
}

/// Alice, who made the group, Bob who added himself and Carol who was added: each device's state, at key number 3.
struct Three {
    alice: Vec<u8>,
    bob: Vec<u8>,
    carol: Vec<u8>,
    list: MemberList,
}

fn three() -> Three {
    let list = list_of(&[ALICE, BOB, CAROL]);
    let made = create(alice(), everyone(), Some(list.clone())).unwrap();
    let joined = join(bob(), everyone(), group_info(alice(), made.clone()).unwrap(), 0, None).unwrap();
    let alone = apply(made, everyone(), joined.commit).unwrap();
    // Who made a step is told: a device adding itself is its own person's (E2E-90).
    assert_eq!(alone.by, BOB);
    let alone = alone.state;
    let package = new_package(carol()).unwrap();
    let added = step(alice(), alone, everyone(), vec![], vec![package.published.clone()], None).unwrap();
    let bob = apply(joined.state, everyone(), added.commit).unwrap().state;
    let carol = welcomed(everyone(), added.welcome.unwrap(), package, 0, None).unwrap();
    Three {
        alice: added.state,
        bob,
        carol,
        list,
    }
}

fn index_of(state: &[u8], user: &str) -> u32 {
    members(state.to_vec())
        .unwrap()
        .iter()
        .find(|m| m.leaf.user_id == user)
        .unwrap()
        .index
}

fn refused<T>(result: Result<T, MlsError>) -> bool {
    matches!(result, Err(MlsError::Refused))
}
fn out_of_date<T>(result: Result<T, MlsError>) -> bool {
    matches!(result, Err(MlsError::OutOfDate))
}

/// A saved state opened as OpenMLS itself keeps it (state.rs: a layout byte, then lengths and parts).
fn raw(state: &[u8]) -> (OpenMlsRustCrypto, MlsGroup) {
    fn take<'a>(rest: &mut &'a [u8]) -> &'a [u8] {
        let (length, after) = rest.split_first_chunk::<4>().unwrap();
        let (part, after) = after.split_at(u32::from_be_bytes(*length) as usize);
        *rest = after;
        part
    }
    let mut rest = &state[1..];
    let id = GroupId::from_slice(take(&mut rest));
    let provider = OpenMlsRustCrypto::default();
    {
        let mut values = provider.storage().values.write().unwrap();
        while !rest.is_empty() {
            let name = take(&mut rest).to_vec();
            values.insert(name, take(&mut rest).to_vec());
        }
    }
    let group = MlsGroup::load(provider.storage(), &id).unwrap().unwrap();
    (provider, group)
}

fn signer(me: &Me) -> SignatureKeyPair {
    let algorithm = Ciphersuite::MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519.signature_algorithm();
    SignatureKeyPair::from_raw(algorithm, me.device_secret.clone(), me.device_public.clone())
}

fn bytes(message: &MlsMessageOut) -> Vec<u8> {
    message.tls_serialize_detached().unwrap()
}

/// A member's commit with whatever is put in it: the commit and the welcome, or nothing where the library will not make it.
fn forced(
    me: &Me,
    state: &[u8],
    remove: &[u32],
    add: &[Vec<u8>],
    extensions: Option<Vec<Extension>>,
) -> Option<(Vec<u8>, Option<Vec<u8>>)> {
    let (provider, mut group) = raw(state);
    let add: Vec<KeyPackage> = add
        .iter()
        .map(|published| {
            let MlsMessageBodyIn::KeyPackage(package) = MlsMessageIn::tls_deserialize_exact(published).unwrap().extract() else {
                panic!()
            };
            package.validate(provider.crypto(), ProtocolVersion::Mls10).unwrap()
        })
        .collect();
    let adding = !add.is_empty();
    let mut builder = group
        .commit_builder()
        .propose_removals(remove.iter().map(|i| LeafNodeIndex::new(*i)))
        .propose_adds(add);
    if let Some(all) = extensions {
        builder = builder.propose_group_context_extensions(Extensions::from_vec(all).ok()?).ok()?;
    }
    let bundle = builder
        .load_psks(provider.storage())
        .ok()?
        .build(provider.rand(), provider.crypto(), &signer(me), |_| true)
        .ok()?
        .stage_commit(&provider)
        .ok()?;
    let welcome = bundle.to_welcome_msg().filter(|_| adding).map(|w| bytes(&w));
    Some((bytes(bundle.commit()), welcome))
}

fn required(types: &[ExtensionType]) -> Extension {
    Extension::RequiredCapabilities(RequiredCapabilitiesExtension::new(types, &[], &[]))
}

fn listing(list: &MemberList) -> Extension {
    Extension::Unknown(LIST, UnknownExtension(encode_list(list.clone()).unwrap()))
}

fn both(list: &MemberList) -> Option<Vec<Extension>> {
    Some(vec![required(&[ExtensionType::Unknown(LIST)]), listing(list)])
}

/// Alice's commit that puts this list in place of the group's, whatever it says.
fn list_commit(state: &[u8], list: &MemberList, remove: &[u32], add: &[Vec<u8>]) -> Vec<u8> {
    forced(&alice(), state, remove, add, both(list)).unwrap().0
}

/// A device adding itself that also takes out the leaf at `leaf`, which the wrapper never does.
fn joins_removing(joiner: &Me, info: Vec<u8>, leaf: u32) -> Vec<u8> {
    let MlsMessageBodyIn::GroupInfo(info) = MlsMessageIn::tls_deserialize_exact(info).unwrap().extract() else {
        panic!()
    };
    let provider = OpenMlsRustCrypto::default();
    let identity = format!(
        r#"{{"u":"{}","d":"{}","c":"{}"}}"#,
        joiner.user_id,
        joiner.device_id,
        STANDARD.encode(&joiner.certificate)
    );
    let credential = CredentialWithKey {
        credential: BasicCredential::new(identity.into_bytes()).into(),
        signature_key: joiner.device_public.clone().into(),
    };
    let remove = RemoveProposal::tls_deserialize_exact(leaf.to_be_bytes()).unwrap();
    let capabilities = Capabilities::new(
        None,
        Some(&[Ciphersuite::MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519]),
        Some(&[ExtensionType::Unknown(LIST)]),
        None,
        Some(&[CredentialType::Basic]),
    );
    let (_, bundle) = MlsGroup::external_commit_builder()
        .with_config(
            MlsGroupJoinConfig::builder()
                .wire_format_policy(PURE_PLAINTEXT_WIRE_FORMAT_POLICY)
                .build(),
        )
        .build_group(&provider, info, credential)
        .unwrap()
        .leaf_node_parameters(LeafNodeParameters::builder().with_capabilities(capabilities).build())
        .add_proposals([Proposal::Remove(Box::new(remove))])
        .load_psks(provider.storage())
        .unwrap()
        .build(provider.rand(), provider.crypto(), &signer(joiner), |_| true)
        .unwrap()
        .finalize(&provider)
        .unwrap();
    bytes(bundle.commit())
}

// Requirement: E2E-81
#[test]
fn an_honest_change_of_the_list_is_taken_and_gives_everyone_the_same_list() {
    let t = three();
    let package = new_package(dan()).unwrap();
    let now = changed(&t.list, |p| p.push(entry(DAN, 4)));
    let added = step(
        alice(),
        t.alice,
        everyone(),
        vec![],
        vec![package.published.clone()],
        Some(now.clone()),
    )
    .unwrap();
    let taken = apply(t.bob, everyone(), added.commit).unwrap().state;
    let joined = welcomed(everyone(), added.welcome.unwrap(), package, 0, None).unwrap();
    for state in [added.state, taken, joined] {
        assert_eq!(member_list(state.clone()).unwrap().unwrap(), now);
        assert_eq!(key_number(state).unwrap(), 4);
    }
}

// Requirement: E2E-81
#[test]
fn a_list_that_changes_what_it_may_not_is_refused() {
    let t = three();
    let cases = [
        ("a first number changed", changed(&t.list, |p| p[1].first = 9)),
        ("the number base changed", MemberList { base: 5, ..t.list.clone() }),
        ("a person left off whose device stays", changed(&t.list, |p| p.truncate(2))),
        ("a key taken away", changed(&t.list, |p| p[1].account_key = None)),
        ("a key nobody gave", changed(&t.list, |p| p[1].account_key = Some(key(99)))),
        ("a new entry with an old first number", changed(&t.list, |p| p.push(entry(DAN, 1)))),
    ];
    for (says, now) in cases {
        let commit = list_commit(&t.alice, &now, &[], &[]);
        assert!(refused(apply(t.bob.clone(), everyone(), commit)), "{says}");
    }
    // The wrapper does not make such a step either.
    let first = changed(&t.list, |p| p[1].first = 9);
    assert!(refused(step(alice(), t.alice, everyone(), vec![], vec![], Some(first))));
}

// Requirement: E2E-81
#[test]
fn anything_else_put_into_or_taken_out_of_the_group_is_refused() {
    let t = three();
    let cases = [
        vec![listing(&t.list)],
        vec![required(&[ExtensionType::Unknown(LIST)])],
        vec![required(&[]), listing(&t.list)],
        vec![
            required(&[ExtensionType::Unknown(LIST)]),
            listing(&t.list),
            Extension::ExternalSenders(Vec::new()),
        ],
    ];
    let mut made = 0;
    for extensions in cases {
        // The library will not make some of these itself; what it does make is not taken.
        if let Some((commit, _)) = forced(&alice(), &t.alice, &[], &[], Some(extensions)) {
            made += 1;
            assert!(refused(apply(t.bob.clone(), everyone(), commit)));
        }
    }
    assert!(made >= 2, "{made}");
}

// Requirement: E2E-81
#[test]
fn a_device_of_someone_not_listed_is_refused_however_it_comes() {
    let t = three();
    let package = new_package(dan()).unwrap();
    let published = vec![package.published.clone()];
    assert!(refused(step(alice(), t.alice.clone(), everyone(), vec![], published.clone(), None)));
    let (commit, welcome) = forced(&alice(), &t.alice, &[], &published, None).unwrap();
    assert!(refused(apply(t.bob.clone(), everyone(), commit)));
    assert!(refused(welcomed(everyone(), welcome.unwrap(), package, 0, None)));
    let info = group_info(alice(), t.alice).unwrap();
    assert!(refused(join(dan(), everyone(), info, 0, None)));
}

// Requirement: E2E-81
#[test]
fn a_device_certified_under_another_key_than_the_listed_one_is_refused() {
    let t = three();
    let package = new_package(device_under(BOB, 22, account(DAN))).unwrap();
    let (commit, _) = forced(&alice(), &t.alice, &[], &[package.published], None).unwrap();
    assert!(refused(apply(t.bob, everyone(), commit)));
}

// Requirement: E2E-81
#[test]
fn a_step_that_takes_the_checking_device_out_is_checked_all_the_same() {
    let t = three();
    let bobs = [index_of(&t.alice, BOB)];
    let hostile = changed(&t.list, |p| {
        p.remove(1);
        p[1].first = 9;
    });
    let commit = list_commit(&t.alice, &hostile, &bobs, &[]);
    assert!(refused(apply(t.bob.clone(), everyone(), commit)));
    let honest = changed(&t.list, |p| {
        p.remove(1);
    });
    let commit = list_commit(&t.alice, &honest, &bobs, &[]);
    assert!(!apply(t.bob, everyone(), commit).unwrap().active);
}

// Requirement: E2E-81
#[test]
fn a_device_joining_by_itself_cannot_take_out_another_persons_device() {
    let t = three();
    // Bob goes, so that there is an empty place before Carol's: OpenMLS does not come back from removing one before the first.
    let left = changed(&t.list, |p| {
        p.remove(1);
    });
    let without = step(alice(), t.alice, everyone(), vec![index_of(&t.bob, BOB)], vec![], Some(left)).unwrap();
    let carols = apply(t.carol, everyone(), without.commit).unwrap().state;
    let joiner = device(ALICE, 12);
    let commit = joins_removing(&joiner, group_info(alice(), without.state).unwrap(), index_of(&carols, CAROL));
    assert!(refused(apply(carols, everyone(), commit)));
}

// Requirement: E2E-89
#[test]
fn in_a_one_to_one_chat_too_a_device_joining_by_itself_cannot_take_out_the_other_persons() {
    // Another device of Alice's comes and goes, to leave an empty place before Bob's: OpenMLS does not come back from
    // making a step that removes one before the first.
    let made = create(alice(), direct(), None).unwrap();
    let (second, third) = (new_package(device(ALICE, 12)).unwrap(), new_package(bob()).unwrap());
    let both = vec![second.published.clone(), third.published.clone()];
    let added = step(alice(), made, direct(), vec![], both, None).unwrap();
    let bobs = welcomed(direct(), added.welcome.unwrap(), third, 0, None).unwrap();
    let gone = vec![index_of(&added.state, ALICE) + 1];
    let without = step(alice(), added.state, direct(), gone, vec![], None).unwrap();
    let bobs = apply(bobs, direct(), without.commit).unwrap().state;
    let offered = group_info(alice(), without.state.clone()).unwrap();
    let commit = joins_removing(&device(ALICE, 13), offered, index_of(&bobs, BOB));
    assert!(refused(apply(without.state, direct(), commit.clone())));
    assert!(refused(apply(bobs, direct(), commit)));
}

// Requirement: E2E-84
#[test]
fn a_device_not_listed_with_the_key_it_holds_sends_no_step() {
    let t = three();
    // Bob has replaced his keys: the list still holds the old one.
    let mut now = everyone();
    now.people[1] = Person {
        account_key: key(7),
        earlier_keys: vec![key(account(BOB))],
        ..person(BOB)
    };
    let new_device = device_under(BOB, 22, 7);
    let info = group_info(alice(), t.alice.clone()).unwrap();
    assert!(refused(join(new_device, now.clone(), info, 0, None)));
    assert!(refused(step(device_under(BOB, 21, 7), t.bob, now, vec![], vec![], None)));
    assert!(refused(create(dan(), everyone(), Some(t.list))));
}

// Requirement: E2E-45
#[test]
fn a_verified_persons_new_key_is_taken_into_the_group_and_nothing_is_sealed_to_it() {
    let t = three();
    // An writes Bob's new key and swaps his device for the new one.
    let mut writer = everyone();
    writer.people[1] = Person {
        account_key: key(7),
        earlier_keys: vec![key(account(BOB))],
        ..person(BOB)
    };
    let package = new_package(device_under(BOB, 22, 7)).unwrap();
    let now = changed(&t.list, |p| p[1].account_key = Some(key(7)));
    let bobs = vec![index_of(&t.alice, BOB)];
    let swapped = step(alice(), t.alice, writer, bobs, vec![package.published], Some(now)).unwrap();
    // Carol had verified Bob: she follows the step, and waits for her own approval.
    let mut carols = everyone();
    carols.people[1].waiting_key = Some(key(7));
    let taken = apply(t.carol, carols.clone(), swapped.commit).unwrap().state;
    assert!(matches!(sealing_key(taken, carols), Err(MlsError::Blocked)));
}

// Requirement: E2E-44, E2E-82
#[test]
fn under_a_replaced_key_a_device_already_there_may_stay_and_no_other_may_come_in() {
    let t = three();
    let mut carols = everyone();
    carols.people[1] = Person {
        account_key: key(7),
        earlier_keys: vec![key(account(BOB))],
        ..person(BOB)
    };
    let now = changed(&t.list, |p| p[1].account_key = Some(key(7)));
    let takes = |add: Vec<Vec<u8>>, remove: &[u32]| apply(t.carol.clone(), carols.clone(), list_commit(&t.alice, &now, remove, &add));

    // Only the list changes: Bob's device is taken out by a later step.
    assert!(takes(vec![], &[]).is_ok());
    // A second device of his under the earlier key, and one with another key that takes the place and the id of the one there.
    let second = new_package(device_under(BOB, 22, account(BOB))).unwrap().published;
    assert!(refused(takes(vec![second], &[])));
    let mut posing = device_under(BOB, 22, account(BOB));
    posing.device_id = bob().device_id;
    posing.certificate = certify(vec![account(BOB); 32], BOB.into(), posing.device_id.clone(), key(22)).unwrap();
    let posing = new_package(posing).unwrap().published;
    assert!(refused(takes(vec![posing], &[index_of(&t.alice, BOB)])));
    // Under the new key one may.
    let new = new_package(device_under(BOB, 22, 7)).unwrap().published;
    assert!(takes(vec![new], &[]).is_ok());
}

// Requirement: E2E-81
#[test]
fn a_member_list_is_read_back_at_the_ends_of_what_its_numbers_hold_and_no_other_bytes_are() {
    let ends = MemberList {
        base: u32::MAX,
        people: vec![entry(ALICE, 0), entry(BOB, u32::MAX)],
    };
    let written = encode_list(ends.clone()).unwrap();
    assert_eq!(decode_list(written.clone()).unwrap(), ends);
    // Whatever order they are given in.
    let turned = changed(&ends, |p| p.reverse());
    assert_eq!(encode_list(turned).unwrap(), written);
    for cut in 0..written.len() {
        assert!(refused(decode_list(written[..cut].to_vec())), "cut at {cut}");
    }
    let twice = changed(&ends, |p| p.push(entry(BOB, 1)));
    assert!(encode_list(twice).is_err());
    for id in [
        "",
        "bob",
        "11111111-1111-4111-8111-11111111111",
        "11111111-1111-4111-8111-1111111111111",
        "1111111-11111-4111-8111-111111111111",
        "AAAAAAAA-1111-4111-8111-111111111111",
    ] {
        assert!(encode_list(list_of(&[])).is_ok());
        let named = MemberList {
            base: 0,
            people: vec![Listed {
                user_id: id.into(),
                account_key: None,
                first: 1,
            }],
        };
        assert!(encode_list(named).is_err(), "{id}");
    }
    for length in [0, 31, 33] {
        let short = changed(&ends, |p| p[0].account_key = Some(vec![1; length]));
        assert!(encode_list(short).is_err(), "{length}");
    }
}

// Requirement: E2E-85
#[test]
fn nothing_is_sealed_while_someone_gone_is_listed() {
    let t = three();
    let now = group_of(&[ALICE, BOB]);
    assert!(out_of_date(sealing_key(t.alice.clone(), now.clone())));
    let carols = vec![index_of(&t.alice, CAROL)];
    // Her device out and her name left in is not enough.
    assert!(out_of_date(step(
        alice(),
        t.alice.clone(),
        now.clone(),
        carols.clone(),
        vec![],
        None
    )));
    let without = changed(&t.list, |p| p.truncate(2));
    let gone = step(alice(), t.alice, now.clone(), carols, vec![], Some(without)).unwrap();
    assert_eq!(sealing_key(gone.state, now).unwrap().number, 4);
}

// Requirement: E2E-89
#[test]
fn a_device_already_in_the_keys_joins_in_its_old_place() {
    let t = three();
    let again = join(bob(), everyone(), group_info(alice(), t.alice.clone()).unwrap(), 3, None).unwrap();
    assert!(again.resync);
    let taken = apply(t.alice.clone(), everyone(), again.commit).unwrap().state;
    let places = |state: Vec<u8>| members(state).unwrap().iter().map(|m| m.index).collect::<Vec<_>>();
    assert_eq!(places(taken.clone()), places(t.alice));
    let first = join(device(BOB, 22), everyone(), group_info(alice(), taken).unwrap(), 0, None).unwrap();
    assert!(!first.resync);
}

// Requirement: E2E-102
#[test]
fn an_old_welcome_or_old_group_information_is_refused() {
    let t = three();
    let info = group_info(alice(), t.alice.clone()).unwrap();
    // Joining makes number 4.
    assert!(refused(join(device(BOB, 22), everyone(), info.clone(), 4, None)));
    assert!(join(device(BOB, 22), everyone(), info, 3, None).is_ok());
    let package = new_package(dan()).unwrap();
    let listed = changed(&t.list, |p| p.push(entry(DAN, 4)));
    let added = step(alice(), t.alice, everyone(), vec![], vec![package.published.clone()], Some(listed)).unwrap();
    let welcome = added.welcome.unwrap();
    let again = Package {
        published: package.published.clone(),
        secret: package.secret.clone(),
    };
    assert!(refused(welcomed(everyone(), welcome.clone(), again, 4, None)));
    assert!(welcomed(everyone(), welcome, package, 3, None).is_ok());
}

// Requirement: E2E-95
#[test]
fn a_proposal_sent_on_its_own_is_not_taken_as_a_step() {
    let t = three();
    let (provider, mut group) = raw(&t.alice);
    let (proposal, _) = group
        .propose_remove_member(&provider, &signer(&alice()), LeafNodeIndex::new(index_of(&t.alice, CAROL)))
        .unwrap();
    assert!(apply(t.bob, everyone(), bytes(&proposal)).is_err());
}

fn held(list: &MemberList, restart: Option<(u64, &str)>) -> Option<Before> {
    Some(Before {
        list: Some(list.clone()),
        restart: restart.map(|(number, by)| Restarted {
            number,
            by: Some(by.into()),
        }),
    })
}

// Requirement: E2E-89
#[test]
fn a_new_start_is_taken_by_group_information_and_by_welcome() {
    // Held up to number 3; Alice starts again as number 4, then adds Bob's other device.
    let t = three();
    let again = MemberList { base: 3, ..t.list.clone() };
    let made = create(alice(), everyone(), Some(again)).unwrap();
    let before = held(&t.list, Some((4, ALICE)));
    let info = group_info(alice(), made.clone()).unwrap();
    let joined = join(bob(), everyone(), info, 3, before.clone()).unwrap();
    assert_eq!(key_number(joined.state).unwrap(), 5);
    let package = new_package(device(BOB, 22)).unwrap();
    let added = step(alice(), made, everyone(), vec![], vec![package.published.clone()], None).unwrap();
    let welcomed = welcomed(everyone(), added.welcome.unwrap(), package, 3, before).unwrap();
    assert_eq!(key_number(welcomed).unwrap(), 5);
}

// Requirement: E2E-89
#[test]
fn a_new_start_may_list_only_someone_listed_since_the_last_number_held() {
    // This device held number 3 and Carol was not listed; her first number says whether a later step listed her.
    let held_then = list_of(&[ALICE, BOB]);
    for (first, taken) in [(3, false), (4, true)] {
        let list = MemberList {
            base: 8,
            people: vec![entry(ALICE, 1), entry(BOB, 1), entry(CAROL, first)],
        };
        let made = create(alice(), everyone(), Some(list)).unwrap();
        let info = group_info(alice(), made).unwrap();
        let joined = join(bob(), everyone(), info, 3, held(&held_then, Some((9, ALICE))));
        assert_eq!(joined.is_ok(), taken, "first {first}");
    }
}

// Requirement: E2E-89
#[test]
fn a_new_start_next_after_the_held_number_brings_nobody_new() {
    // Held up to number 3, started again as number 4: no later step can have listed anyone, so Carol may not appear at 4.
    let held_then = list_of(&[ALICE, BOB]);
    for (first, taken) in [(4, false), (5, true)] {
        let list = MemberList {
            base: 3,
            people: vec![entry(ALICE, 1), entry(BOB, 1), entry(CAROL, first)],
        };
        let made = create(alice(), everyone(), Some(list)).unwrap();
        let info = group_info(alice(), made).unwrap();
        let joined = join(bob(), everyone(), info, 3, held(&held_then, Some((4, ALICE))));
        assert_eq!(joined.is_ok(), taken, "first {first}");
    }
}

// Requirement: E2E-89
#[test]
fn a_welcome_taken_in_place_of_held_keys_is_judged_by_them() {
    let t = three();
    let package = new_package(dan()).unwrap();
    let listed = changed(&t.list, |p| p.push(entry(DAN, 4)));
    let added = step(alice(), t.alice, everyone(), vec![], vec![package.published.clone()], Some(listed)).unwrap();
    // The list held gave Bob more to wait for than this one does.
    let other = changed(&t.list, |p| p[1].first = 3);
    let welcome = added.welcome.unwrap();
    assert!(refused(welcomed(everyone(), welcome, package, 3, held(&other, None))));
}

// Requirement: E2E-101
#[test]
fn a_one_to_one_chats_group_takes_nothing_into_its_context() {
    let made = create(alice(), direct(), None).unwrap();
    let joined = join(bob(), direct(), group_info(alice(), made.clone()).unwrap(), 0, None).unwrap();
    let alices = apply(made, direct(), joined.commit).unwrap().state;
    for list in [list_of(&[ALICE, BOB]), MemberList { base: 100, people: vec![] }] {
        let (commit, _) = forced(&alice(), &alices, &[], &[], both(&list)).unwrap();
        assert!(refused(apply(joined.state.clone(), direct(), commit)));
    }
    assert!(refused(create(alice(), direct(), Some(list_of(&[ALICE, BOB])))));
    assert!(refused(create(alice(), direct(), Some(MemberList { base: 0, people: vec![] }))));
    let listed = create(alice(), everyone(), Some(list_of(&[ALICE, BOB]))).unwrap();
    let offered = group_info(alice(), listed).unwrap();
    assert!(refused(join(bob(), direct(), offered, 0, None)));
}

// Requirement: E2E-101
#[test]
fn a_restarted_one_to_one_chat_counts_on_from_its_base() {
    let base = MemberList { base: 100, people: vec![] };
    let made = create(alice(), direct(), Some(base.clone())).unwrap();
    assert_eq!(key_number(made.clone()).unwrap(), 101);
    let joined = join(bob(), direct(), group_info(alice(), made.clone()).unwrap(), 100, None).unwrap();
    assert_eq!(key_number(joined.state.clone()).unwrap(), 102);
    let alices = apply(made, direct(), joined.commit).unwrap().state;
    assert_eq!(sealing_key(alices.clone(), direct()).unwrap().number, 102);
    assert_eq!(member_list(alices).unwrap().unwrap(), base);
}

// no requirement: every device must know the list, or a group could not require it
#[test]
fn a_package_says_it_knows_the_member_list() {
    let published = new_package(bob()).unwrap().published;
    assert!(package_fits_groups(published));
    let suite = Ciphersuite::MLS_128_MLKEM768X25519_AES128GCM_SHA256_Ed25519;
    let provider = OpenMlsRustCrypto::default();
    let credential = CredentialWithKey {
        credential: BasicCredential::new(b"older".to_vec()).into(),
        signature_key: key(21).into(),
    };
    let older = KeyPackage::builder()
        .leaf_node_capabilities(Capabilities::new(None, Some(&[suite]), None, None, Some(&[CredentialType::Basic])))
        .build(suite, &provider, &signer(&bob()), credential)
        .unwrap();
    assert!(!package_fits_groups(bytes(&MlsMessageOut::from(older.key_package().clone()))));
}

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

fn vectors() -> serde_json::Value {
    serde_json::from_str(include_str!("../../../../tests/vectors/group-keys.json")).unwrap()
}

// no requirement: the bytes every client must agree on (docs/encryption.md §10)
#[test]
fn the_member_list_is_the_shared_vectors_byte_for_byte() {
    let all = vectors();
    let list = MemberList {
        base: all["list"]["base"].as_u64().unwrap() as u32,
        people: all["list"]["people"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| Listed {
                user_id: p[0].as_str().unwrap().into(),
                account_key: p[1].as_str().map(hex),
                first: p[2].as_u64().unwrap() as u32,
            })
            .collect(),
    };
    let bytes = hex(all["list"]["hex"].as_str().unwrap());
    assert_eq!(encode_list(list.clone()).unwrap(), bytes);
    assert_eq!(decode_list(bytes).unwrap(), list);
    for refusal in all["refusedLists"].as_array().unwrap() {
        assert!(refused(decode_list(hex(refusal["hex"].as_str().unwrap()))), "{}", refusal["says"]);
    }
}

// Requirement: E2E-81
#[test]
fn the_shared_group_information_is_taken_or_refused_as_the_vectors_say() {
    let all = vectors();
    let chat = Chat {
        id: all["chat"].as_str().unwrap().into(),
        group: true,
        people: all["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| Person {
                user_id: a[0].as_str().unwrap().into(),
                account_key: STANDARD.decode(a[1].as_str().unwrap()).unwrap(),
                earlier_keys: vec![],
                live_devices: vec![],
                waiting_key: None,
            })
            .collect(),
    };
    for offered in all["groupInfos"].as_array().unwrap() {
        let info = STANDARD.decode(offered["info"].as_str().unwrap()).unwrap();
        let taken = offered["taken"].as_bool().unwrap();
        assert_eq!(check_offer(chat.clone(), info, 0, None).is_ok(), taken, "{}", offered["says"]);
    }
}

// Requirement: E2E-81
#[test]
fn a_device_reads_who_a_group_is_for_before_it_joins() {
    let t = three();
    let info = group_info(alice(), t.alice).unwrap();
    assert_eq!(info_list(CHAT.into(), info.clone()).unwrap().unwrap(), t.list);
    assert!(refused(info_list(ALICE.into(), info)));
}

// Requirement: E2E-81
#[test]
fn a_members_step_that_does_more_than_add_remove_and_replace_the_list_is_refused() {
    let t = three();
    let (provider, mut group) = raw(&t.alice);
    // The group's own resumption secret, which every member holds, so the library itself takes the step.
    let secret = PreSharedKeyId::resumption(
        ResumptionPskUsage::Application,
        group.group_id().clone(),
        group.epoch(),
        vec![7; 32],
    );
    let bundle = group
        .commit_builder()
        .add_proposal(Proposal::PreSharedKey(Box::new(PreSharedKeyProposal::new(secret))))
        .load_psks(provider.storage())
        .unwrap()
        .build(provider.rand(), provider.crypto(), &signer(&alice()), |_| true)
        .unwrap()
        .stage_commit(&provider)
        .unwrap();
    assert!(refused(apply(t.bob, everyone(), bytes(bundle.commit()))));
}

// Requirement: E2E-45
#[test]
fn a_members_step_that_hides_more_beside_an_allowed_change_is_refused() {
    let t = three();
    let (provider, mut group) = raw(&t.alice);
    let secret = PreSharedKeyId::resumption(
        ResumptionPskUsage::Application,
        group.group_id().clone(),
        group.epoch(),
        vec![7; 32],
    );
    // The list put back as it is, which a step may do, and beside it what a step may not.
    let bundle = group
        .commit_builder()
        .propose_group_context_extensions(Extensions::from_vec(both(&t.list).unwrap()).unwrap())
        .unwrap()
        .add_proposal(Proposal::PreSharedKey(Box::new(PreSharedKeyProposal::new(secret))))
        .load_psks(provider.storage())
        .unwrap()
        .build(provider.rand(), provider.crypto(), &signer(&alice()), |_| true)
        .unwrap()
        .stage_commit(&provider)
        .unwrap();
    assert!(refused(apply(t.bob, everyone(), bytes(bundle.commit()))));
}

// Requirement: E2E-89
#[test]
fn keys_offered_in_place_of_held_ones_are_taken_or_refused_as_the_vectors_say() {
    let all = vectors();
    let shared = &all["inPlace"];
    let people: Vec<Person> = shared["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| Person {
            user_id: a[0].as_str().unwrap().into(),
            account_key: STANDARD.decode(a[1].as_str().unwrap()).unwrap(),
            earlier_keys: vec![],
            live_devices: vec![],
            waiting_key: None,
        })
        .collect();
    let key_of = |id: &str| people.iter().find(|p| p.user_id == id).map(|p| p.account_key.clone());
    for case in shared["cases"].as_array().unwrap() {
        let group = case["group"].as_bool().unwrap();
        let chat = Chat {
            id: all["chat"].as_str().unwrap().into(),
            group,
            people: people.clone(),
        };
        let info = STANDARD
            .decode(shared[if group { "group" } else { "direct" }].as_str().unwrap())
            .unwrap();
        let held = &case["held"];
        let list = (!held["list"].is_null()).then(|| MemberList {
            base: held["list"]["base"].as_u64().unwrap() as u32,
            people: held["list"]["people"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| Listed {
                    user_id: p[0].as_str().unwrap().into(),
                    account_key: key_of(p[0].as_str().unwrap()),
                    first: p[1].as_u64().unwrap() as u32,
                })
                .collect(),
        });
        let restart = (!case["restart"].is_null()).then(|| Restarted {
            number: case["restart"]["number"].as_u64().unwrap(),
            by: case["restart"]["by"].as_str().map(str::to_owned),
        });
        let taken = check_offer(chat, info, held["number"].as_u64().unwrap(), Some(Before { list, restart }));
        assert_eq!(taken.is_ok(), case["taken"].as_bool().unwrap(), "{}", case["says"]);
    }
}
