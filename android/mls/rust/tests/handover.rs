//! The handover's HPKE against bytes made by the web's own library (`@hpke/core` and `@hpke/dhkem-x25519`, account secret of ones).

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use gom_mls::{hpke_open, hpke_public_key, hpke_seal};

const SEED: &str = "okOEDBCb3/rP5kXX2s9/1UsySnfDGFLqJWKH88WyzgA=";
const PUBLIC: &str = "H99L0nQESYxtCb9WhtkSQYBp/r3SI7QzgB8/b6xPfyc=";
const INFO: &str = "AAAAD2dvbS9oYW5kb3Zlci92MQAAAAZjaGF0LTEAAAAIcGVyc29uLWIAAAABMw==";
const SEALED: &str =
    "6t3Ktt4bFVlHJtUuIHIHQrNmRB6uILu9AQIVa0CI6DwFovuI3hUqEEROLn1tAZhBitfYJF9B4YnG9LjGFatFrEDnG8UDnHQPCT/26RrlCCc=";

fn bytes(text: &str) -> Vec<u8> {
    STANDARD.decode(text).unwrap()
}

// Requirement: E2E-54
#[test]
fn what_the_web_sealed_opens_here() {
    assert_eq!(hpke_public_key(bytes(SEED)).unwrap(), bytes(PUBLIC));
    assert_eq!(hpke_open(bytes(SEED), bytes(INFO), bytes(SEALED)).unwrap(), vec![7; 32]);
}

// Requirement: E2E-54
#[test]
fn what_is_sealed_here_opens_only_under_its_own_binding() {
    let sealed = hpke_seal(bytes(PUBLIC), bytes(INFO), vec![3; 32]).unwrap();

    assert_eq!(hpke_open(bytes(SEED), bytes(INFO), sealed.clone()).unwrap(), vec![3; 32]);
    assert!(hpke_open(bytes(SEED), b"another".to_vec(), sealed).is_err());
    assert!(hpke_open(bytes(SEED), bytes(INFO), vec![0; 8]).is_err());
}
