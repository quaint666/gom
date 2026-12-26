//! The Ed25519 the app signs and checks messages with. What a signature covers is the sealed formats', tested in :core.

use gom_mls::*;

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).unwrap())
        .collect()
}

// no requirement: RFC 8032's first test, so the bytes are every other Ed25519's
#[test]
fn a_signature_is_the_standards() {
    let secret = hex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60");
    let public = hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
    let signature = hex(concat!(
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155",
        "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
    ));

    assert_eq!(public_key(secret.clone()).unwrap(), public);
    assert_eq!(sign(secret, vec![]).unwrap(), signature);
    assert!(verify(public, vec![], signature));
}

// no requirement: the refusal of the same
#[test]
fn another_message_key_or_signature_is_refused() {
    let public = public_key(vec![1; 32]).unwrap();
    let signature = sign(vec![1; 32], b"words".to_vec()).unwrap();

    assert!(verify(public.clone(), b"words".to_vec(), signature.clone()));
    assert!(!verify(public.clone(), b"other words".to_vec(), signature.clone()));
    assert!(!verify(public_key(vec![2; 32]).unwrap(), b"words".to_vec(), signature.clone()));
    assert!(!verify(public.clone(), b"words".to_vec(), signature[..63].to_vec()));
    assert!(!verify(public[..31].to_vec(), b"words".to_vec(), signature));
    assert!(sign(vec![1; 31], vec![]).is_err());
}
