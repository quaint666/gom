//! HPKE for the earlier keys one member's device passes to another (docs/encryption.md §7), the suite of the web's `handover.ts`:
//! DHKEM(X25519, HKDF-SHA-256), HKDF-SHA-256, AES-256-GCM. What is bound and signed around it is the app's.

use crate::{Result, invalid};
use openmls_rust_crypto::RustCrypto;
use openmls_traits::crypto::OpenMlsCrypto;
use openmls_traits::types::{HpkeAeadType, HpkeCiphertext, HpkeConfig, HpkeKdfType, HpkeKemType};

/// The encapsulated key in front of what is sealed.
const ENCAPSULATED: usize = 32;

pub(crate) fn config() -> HpkeConfig {
    HpkeConfig(HpkeKemType::DhKem25519, HpkeKdfType::HkdfSha256, HpkeAeadType::AesGcm256)
}

/// The public half of the key pair a seed makes (RFC 9180's DeriveKeyPair).
#[uniffi::export]
pub fn hpke_public_key(seed: Vec<u8>) -> Result<Vec<u8>> {
    Ok(RustCrypto::default().derive_hpke_keypair(config(), &seed).map_err(invalid)?.public)
}

/// Single-shot sealing to `recipient`, bound to `info`: the encapsulated key, then what is sealed.
#[uniffi::export]
pub fn hpke_seal(recipient: Vec<u8>, info: Vec<u8>, plain: Vec<u8>) -> Result<Vec<u8>> {
    let sealed = RustCrypto::default()
        .hpke_seal(config(), &recipient, &info, &[], &plain)
        .map_err(invalid)?;
    let mut out = sealed.kem_output.as_slice().to_vec();
    out.extend_from_slice(sealed.ciphertext.as_slice());
    Ok(out)
}

/// What was sealed to the key pair of `seed` under `info`; an error when it was not.
#[uniffi::export]
pub fn hpke_open(seed: Vec<u8>, info: Vec<u8>, sealed: Vec<u8>) -> Result<Vec<u8>> {
    let pair = RustCrypto::default().derive_hpke_keypair(config(), &seed).map_err(invalid)?;
    open(&pair.private, &info, &sealed)
}

/// The same with the secret half itself.
pub(crate) fn open(secret_key: &[u8], info: &[u8], sealed: &[u8]) -> Result<Vec<u8>> {
    let Some((encapsulated, ciphertext)) = sealed.split_at_checked(ENCAPSULATED) else {
        return Err(invalid("too short"));
    };
    let input = HpkeCiphertext {
        kem_output: encapsulated.to_vec().into(),
        ciphertext: ciphertext.to_vec().into(),
    };
    RustCrypto::default()
        .hpke_open(config(), &input, secret_key, info, &[])
        .map_err(invalid)
}
