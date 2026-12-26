//! Against what the web's own code made (`web-vectors.json`): Gom's `mls.ts` on ts-mls 2.0.1 as it is on suite 0x0010 (the web's
//! pull request 681, commit f78141f), over test keys that are a byte repeated 32 times. Its key packages are dated 400 days
//! before it was made, so they have run out. `savedState` and `packageSecret` are this library's own, saved by its first version.

use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use gom_mls::*;

const CHAT: &str = "chat-web-1";

fn vector(name: &str) -> Vec<u8> {
    let all: serde_json::Value = serde_json::from_str(include_str!("web-vectors.json")).unwrap();
    BASE64.decode(all[name].as_str().unwrap()).unwrap()
}

fn key(seed: u8) -> Vec<u8> {
    public_key(vec![seed; 32]).unwrap()
}

fn me(user: &str, id: &str, seed: u8, account: u8) -> Me {
    let certificate = certify(vec![account; 32], user.into(), id.into(), key(seed)).unwrap();
    Me {
        user_id: user.into(),
        device_id: id.into(),
        device_secret: vec![seed; 32],
        device_public: key(seed),
        certificate,
    }
}

fn people() -> Vec<Person> {
    let person = |user: &str, account: u8, live: &[&str]| Person {
        user_id: user.into(),
        account_key: key(account),
        earlier_keys: vec![],
        live_devices: live.iter().map(|d| d.to_string()).collect(),
        waiting_key: None,
    };
    vec![
        person("1", 1, &["an-web", "an-web-2", "an-web-3", "an-phone"]),
        person("2", 2, &["binh-phone"]),
    ]
}

fn chat() -> Chat {
    Chat {
        id: CHAT.into(),
        group: false,
        people: people(),
    }
}

fn welcomed_from_web() -> Vec<u8> {
    let package = Package {
        published: vector("package"),
        secret: vector("packageSecret"),
    };
    welcomed(chat(), vector("welcome"), package, 0, None).unwrap()
}

// no requirement: the two clients must sign the same bytes
#[test]
fn a_certificate_is_the_webs_byte_for_byte() {
    assert_eq!(
        certify(vec![2; 32], "2".into(), "binh-phone".into(), key(21)).unwrap(),
        vector("certificate")
    );
}

// no requirement: interop with the web
#[test]
fn a_web_welcome_gives_the_webs_key() {
    assert_eq!(content_key(welcomed_from_web()).unwrap(), vector("welcomeKey"));
}

// no requirement: interop with the web
#[test]
fn a_web_step_gives_the_webs_key() {
    let next = apply(welcomed_from_web(), chat(), vector("commit")).unwrap();
    assert_eq!(content_key(next.state).unwrap(), vector("commitKey"));
}

// no requirement: interop with the web
#[test]
fn a_web_group_is_joined() {
    let joined = join(me("1", "an-phone", 15, 1), chat(), vector("groupInfo"), 0, None).unwrap();
    assert_eq!(members(joined.state).unwrap().len(), 3);
}

// no requirement: what the app does not offer to add
#[test]
fn a_package_that_has_run_out_is_not_offered() {
    assert!(package_leaf(vector("expiredPackage")).is_none());
}

// Requirement: E2E-7
#[test]
fn state_saved_by_an_earlier_version_loads() {
    assert_eq!(content_key(vector("savedState")).unwrap(), vector("welcomeKey"));
}
