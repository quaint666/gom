//! Linking's sealing against the web's own: the vector was made with `@hpke/core`, as `Scripts/link/seal.ts` seals.

use gom_mls::*;

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
        .collect()
}

const INFO: &[u8] = b"gom/link/v1\nu1\nr1";

fn keys() -> Vec<u8> {
    [[1u8; 32], [2u8; 32]].concat()
}

// Requirement: E2E-22
#[test]
fn keys_the_web_sealed_are_opened() {
    let pair = link_pair(vec![7; 32]).unwrap();
    let sealed = hex(concat!(
        "af09f33ba01865b5ea342b36e3525e0a8275e6d530d3729816603b88a925f832",
        "011e284511752afbdb012b7542991158563679e2fe3fc3cbc679344d09898205",
        "e073476b8e427c00bda76883aa1d7f128623f6db216733a2462e768bcd5ca5fe",
        "7e440a44a59a50e386bd1f9d35b40d14"
    ));

    assert_eq!(
        pair.public_key,
        hex("5fd47633b5e43fca7bad1bfbe424feacb175d9d4d4a30f166dbd30636f0b446b")
    );
    assert_eq!(link_open(pair.secret_key, INFO.to_vec(), sealed), Some(keys()));
}

// Requirement: E2E-22
#[test]
fn what_was_sealed_for_another_request_or_altered_is_not_opened() {
    let pair = link_pair(vec![7; 32]).unwrap();
    let sealed = link_seal(pair.public_key.clone(), INFO.to_vec(), keys()).unwrap();
    let mut altered = sealed.clone();
    altered[40] ^= 1;
    let secret = pair.secret_key;

    assert_eq!(link_open(secret.clone(), INFO.to_vec(), sealed.clone()), Some(keys()));
    assert_eq!(link_open(secret.clone(), b"gom/link/v1\nu1\nr2".to_vec(), sealed), None);
    assert_eq!(link_open(secret.clone(), INFO.to_vec(), altered), None);
    assert_eq!(link_open(secret, INFO.to_vec(), vec![0; 31]), None);
}
