//! Keys on their way from one of a person's devices to another: HPKE (RFC 9180) with X25519, HKDF-SHA-256 and AES-256-GCM, the
//! web's `link/seal.ts`. Android has X25519 itself only from API 33.

use crate::{Result, invalid};
use openmls_rust_crypto::RustCrypto;
use openmls_traits::crypto::OpenMlsCrypto;
use openmls_traits::types::{HpkeAeadType, HpkeCiphertext, HpkeConfig, HpkeKdfType, HpkeKemType};

/// The encapsulated key, which leads what is sealed.
const ENCAPSULATED: usize = 32;

fn config() -> HpkeConfig {
    HpkeConfig(HpkeKemType::DhKem25519, HpkeKdfType::HkdfSha256, HpkeAeadType::AesGcm256)
}

/// A one-time pair for one linking request.
#[derive(uniffi::Record)]
pub struct LinkPair {
    pub public_key: Vec<u8>,
    pub secret_key: Vec<u8>,
}

/// The pair of `seed`, 32 random bytes of the app's (RFC 9180, DeriveKeyPair).
#[uniffi::export]
pub fn link_pair(seed: Vec<u8>) -> Result<LinkPair> {
    let pair = RustCrypto::default().derive_hpke_keypair(config(), &seed).map_err(invalid)?;
    Ok(LinkPair {
        public_key: pair.public.clone(),
        secret_key: pair.private.to_vec(),
    })
}

/// `plain` sealed to `public_key`, bound to `info`.
#[uniffi::export]
pub fn link_seal(public_key: Vec<u8>, info: Vec<u8>, plain: Vec<u8>) -> Result<Vec<u8>> {
    let sealed = RustCrypto::default()
        .hpke_seal(config(), &public_key, &info, &[], &plain)
        .map_err(invalid)?;
    let mut whole = sealed.kem_output.as_slice().to_vec();
    whole.extend_from_slice(sealed.ciphertext.as_slice());
    Ok(whole)
}

/// None when it was not sealed to this key with this `info`, or was altered.
#[uniffi::export]
pub fn link_open(secret_key: Vec<u8>, info: Vec<u8>, sealed: Vec<u8>) -> Option<Vec<u8>> {
    if sealed.len() < ENCAPSULATED {
        return None;
    }
    let (encapsulated, ciphertext) = sealed.split_at(ENCAPSULATED);
    let input = HpkeCiphertext {
        kem_output: encapsulated.to_vec().into(),
        ciphertext: ciphertext.to_vec().into(),
    };
    RustCrypto::default().hpke_open(config(), &input, &secret_key, &info, &[]).ok()
}
