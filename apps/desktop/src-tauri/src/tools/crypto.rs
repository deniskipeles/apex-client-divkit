//! `crypto@1` — stateless Web Crypto primitives.
//!
//! Mirrors the Android `engine.tools.crypto.CryptoEngine`, the iOS `CryptoOps` and the
//! `packages/pos-ui` browser runtime. The handler owns no state: no identity, no session, no
//! storage. A workspace that wants a protocol keeps that state in its own collection and chains
//! these operations in a card, which is what makes the capability universal.
//!
//! Algorithms are the portable subset (SHA-2, HMAC, HKDF, PBKDF2, AES-GCM, Ed25519, X25519).
//! Block-cipher modes and RSA/ECDSA need a platform provider, so they answer `UNSUPPORTED`
//! instead of inventing a result.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256, Sha384, Sha512};

use super::support::{first_str, int_arg};
use crate::commands::ToolError;

const MAX_BYTES: usize = 1_048_576;

/// Operations the desktop engine implements, in the order the tool schema lists them.
pub const OPERATIONS: &[&str] = &[
    "digest",
    "hmac",
    "hkdf",
    "pbkdf2",
    "encrypt",
    "decrypt",
    "sign",
    "verify",
    "derive_bits",
    "generate_key",
    "random",
    "random_uuid",
];

pub fn invoke(args: &Value) -> Result<Value, ToolError> {
    let op = first_str(args, &["op", "operation", "action"])
        .unwrap_or("digest")
        .rsplit('.')
        .next()
        .unwrap_or("digest")
        .to_ascii_lowercase();
    match op.as_str() {
        "digest" | "hash" => digest(args),
        "hmac" => hmac(args),
        "hkdf" => hkdf(args),
        "pbkdf2" => pbkdf2_op(args),
        "encrypt" => cipher(args, true),
        "decrypt" => cipher(args, false),
        "sign" => sign(args, true),
        "verify" => sign(args, false),
        "derive_bits" | "derive" | "derivebits" => derive_bits(args),
        "generate_key" | "generate-key" | "generatekey" => generate_key(args),
        "random" | "get_random_values" => random(args),
        "random_uuid" | "uuid" => Ok(json!({ "status": "OK", "uuid": uuid::Uuid::new_v4().to_string() })),
        other => Err(unsupported(&format!(
            "unsupported crypto operation '{other}' ({})",
            OPERATIONS.join(", ")
        ))),
    }
}

fn unsupported(message: &str) -> ToolError {
    ToolError::Failed {
        tool: "crypto@1".into(),
        message: message.into(),
    }
}

fn decode(text: &str, encoding: &str) -> Result<Vec<u8>, ToolError> {
    match encoding.to_ascii_lowercase().as_str() {
        "" | "utf8" | "utf-8" | "raw" | "text" => Ok(text.as_bytes().to_vec()),
        "base64" | "b64" => base64::engine::general_purpose::STANDARD
            .decode(text)
            .map_err(|e| unsupported(&format!("invalid base64: {e}"))),
        "base64url" | "b64url" => URL_SAFE_NO_PAD
            .decode(text.trim_end_matches('='))
            .map_err(|e| unsupported(&format!("invalid base64url: {e}"))),
        "hex" => hex_decode(text),
        other => Err(unsupported(&format!(
            "unknown encoding '{other}' (use utf8, base64, base64url or hex)"
        ))),
    }
}

fn encode(bytes: &[u8], encoding: &str) -> Result<String, ToolError> {
    match encoding.to_ascii_lowercase().as_str() {
        "" | "base64" | "b64" => Ok(base64::engine::general_purpose::STANDARD.encode(bytes)),
        "base64url" | "b64url" => Ok(URL_SAFE_NO_PAD.encode(bytes)),
        "hex" => Ok(bytes.iter().map(|b| format!("{b:02x}")).collect()),
        "utf8" | "utf-8" | "raw" | "text" => String::from_utf8(bytes.to_vec())
            .map_err(|_| unsupported("result is not valid UTF-8; ask for base64")),
        other => Err(unsupported(&format!(
            "unknown encoding '{other}' (use utf8, base64, base64url or hex)"
        ))),
    }
}

fn hex_decode(text: &str) -> Result<Vec<u8>, ToolError> {
    let clean = text.strip_prefix("0x").unwrap_or(text);
    if clean.len() % 2 != 0 {
        return Err(unsupported("invalid hex length"));
    }
    (0..clean.len())
        .step_by(2)
        .map(|i| {
            u8::from_str_radix(&clean[i..i + 2], 16)
                .map_err(|_| unsupported("invalid hex character"))
        })
        .collect()
}

/// Strict hash resolution: an unknown algorithm is an error, never a silent SHA-256.
fn resolve_hash(raw: &str) -> Result<&'static str, ToolError> {
    match raw.to_ascii_lowercase().replace('_', "-").as_str() {
        "sha-256" | "sha256" | "sha-2" | "sha2" | "" => Ok("SHA-256"),
        "sha-384" | "sha384" => Ok("SHA-384"),
        "sha-512" | "sha512" => Ok("SHA-512"),
        other => Err(unsupported(&format!(
            "unsupported hash '{other}' (use SHA-256, SHA-384 or SHA-512)"
        ))),
    }
}

fn canonical_hash(raw: &str) -> &'static str {
    resolve_hash(raw).unwrap_or("SHA-256")
}

fn mac(hash: &str, key: &[u8], data: &[u8]) -> Vec<u8> {
    match hash {
        "SHA-384" => {
            let mut mac = <Hmac<Sha384> as Mac>::new_from_slice(key).expect("HMAC takes any key");
            mac.update(data);
            mac.finalize().into_bytes().to_vec()
        }
        "SHA-512" => {
            let mut mac = <Hmac<Sha512> as Mac>::new_from_slice(key).expect("HMAC takes any key");
            mac.update(data);
            mac.finalize().into_bytes().to_vec()
        }
        _ => {
            let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(key).expect("HMAC takes any key");
            mac.update(data);
            mac.finalize().into_bytes().to_vec()
        }
    }
}

fn digest(args: &Value) -> Result<Value, ToolError> {
    let raw = first_str(args, &["alg", "hash", "algorithm"]).unwrap_or("SHA-256");
    let data = decode(
        first_str(args, &["data", "input", "text"]).unwrap_or(""),
        first_str(args, &["encoding", "input_encoding"]).unwrap_or("utf8"),
    )?;
    let name = resolve_hash(raw)?;
    let out: Vec<u8> = match name {
        "SHA-384" => Sha384::digest(&data).to_vec(),
        "SHA-512" => Sha512::digest(&data).to_vec(),
        _ => Sha256::digest(&data).to_vec(),
    };
    let encoded = encode(&out, first_str(args, &["output_encoding"]).unwrap_or("hex"))?;
    Ok(json!({ "status": "OK", "alg": name, "hash": encoded, "bytes": out.len() }))
}

fn hmac(args: &Value) -> Result<Value, ToolError> {
    let hash = resolve_hash(first_str(args, &["hash", "alg", "algorithm"]).unwrap_or("SHA-256"))?;
    let key = decode(
        first_str(args, &["key", "secret"]).unwrap_or(""),
        first_str(args, &["key_encoding"]).unwrap_or("base64"),
    )?;
    let data = decode(
        first_str(args, &["data", "input", "text"]).unwrap_or(""),
        first_str(args, &["encoding", "input_encoding"]).unwrap_or("utf8"),
    )?;
    let out = mac(hash, &key, &data);
    let encoded = encode(&out, first_str(args, &["output_encoding"]).unwrap_or("hex"))?;
    Ok(json!({
        "status": "OK",
        "alg": format!("HMAC-{hash}"),
        "mac": encoded,
        "bytes": out.len(),
    }))
}

fn hkdf(args: &Value) -> Result<Value, ToolError> {
    let hash = resolve_hash(first_str(args, &["hash", "alg"]).unwrap_or("SHA-256"))?;
    let encoding = first_str(args, &["encoding", "input_encoding"]).unwrap_or("utf8");
    let ikm = decode(
        first_str(args, &["ikm", "key", "secret"])
            .ok_or_else(|| unsupported("hkdf needs ikm"))?,
        first_str(args, &["key_encoding"]).unwrap_or(encoding),
    )?;
    let salt = decode(
        first_str(args, &["salt"]).unwrap_or(""),
        first_str(args, &["salt_encoding"]).unwrap_or(encoding),
    )?;
    let info = decode(
        first_str(args, &["info"]).unwrap_or(""),
        first_str(args, &["info_encoding"]).unwrap_or(encoding),
    )?;
    let size = length(args, 32);

    // RFC 5869 extract-then-expand over HMAC.
    let salt = if salt.is_empty() { vec![0u8; hash_len(hash)] } else { salt };
    let prk = mac(hash, &salt, &ikm);
    let mut okm = Vec::with_capacity(size);
    let mut block: u8 = 1;
    let mut previous: Vec<u8> = Vec::new();
    while okm.len() < size {
        let mut input = previous.clone();
        input.extend_from_slice(&info);
        input.push(block);
        previous = mac(hash, &prk, &input);
        okm.extend_from_slice(&previous);
        block = block.wrapping_add(1);
    }
    okm.truncate(size);
    let encoded = encode(&okm, first_str(args, &["output_encoding"]).unwrap_or("hex"))?;
    Ok(json!({ "status": "OK", "alg": format!("HKDF-{hash}"), "key": encoded, "length": size }))
}

fn hash_len(hash: &str) -> usize {
    match hash {
        "SHA-384" => 48,
        "SHA-512" => 64,
        _ => 32,
    }
}

fn pbkdf2_op(args: &Value) -> Result<Value, ToolError> {
    let hash = resolve_hash(first_str(args, &["hash", "alg"]).unwrap_or("SHA-256"))?;
    let encoding = first_str(args, &["encoding", "input_encoding"]).unwrap_or("utf8");
    let password = decode(
        first_str(args, &["password", "data", "key"])
            .ok_or_else(|| unsupported("pbkdf2 needs a password"))?,
        first_str(args, &["key_encoding"]).unwrap_or(encoding),
    )?;
    let salt = decode(
        first_str(args, &["salt"]).unwrap_or(""),
        first_str(args, &["salt_encoding"]).unwrap_or(encoding),
    )?;
    let iterations = int_arg(args, "iterations", 100_000).clamp(1, 10_000_000) as u32;
    let size = length(args, 32);

    let mut out = vec![0u8; size];
    match hash {
        "SHA-384" => pbkdf2_hmac::<Sha384>(&password, &salt, iterations, &mut out),
        "SHA-512" => pbkdf2_hmac::<Sha512>(&password, &salt, iterations, &mut out),
        _ => pbkdf2_hmac::<Sha256>(&password, &salt, iterations, &mut out),
    }
    let encoded = encode(&out, first_str(args, &["output_encoding"]).unwrap_or("hex"))?;
    Ok(json!({
        "status": "OK",
        "alg": format!("PBKDF2-{hash}"),
        "key": encoded,
        "length": size,
        "iterations": iterations,
    }))
}

fn length(args: &Value, default: usize) -> usize {
    let raw = first_str(args, &["length", "bytes"])
        .and_then(|s| s.parse::<usize>().ok())
        .or_else(|| {
            args.get("length")
                .and_then(Value::as_u64)
                .map(|n| n as usize)
        });
    raw.unwrap_or(default).clamp(1, MAX_BYTES)
}

fn cipher(args: &Value, encrypting: bool) -> Result<Value, ToolError> {
    let alg = first_str(args, &["alg", "algorithm"])
        .unwrap_or("AES-GCM")
        .to_ascii_uppercase()
        .replace('_', "-");
    if alg != "AES-GCM" {
        return Err(unsupported(&format!(
            "crypto/{} on desktop supports AES-GCM; '{alg}' needs a platform cipher",
            if encrypting { "encrypt" } else { "decrypt" }
        )));
    }
    let key = decode(
        first_str(args, &["key", "secret"]).unwrap_or(""),
        first_str(args, &["key_encoding"]).unwrap_or("base64"),
    )?;
    if key.len() != 32 {
        return Err(unsupported(&format!(
            "AES-256-GCM needs a 32-byte key (got {})",
            key.len()
        )));
    }
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| unsupported(&format!("invalid AES key: {e}")))?;
    let aad = match first_str(args, &["aad", "additional_data"]) {
        Some(text) => decode(text, first_str(args, &["aad_encoding"]).unwrap_or("utf8"))?,
        None => Vec::new(),
    };

    if encrypting {
        let iv = match first_str(args, &["iv", "nonce"]) {
            Some(text) => decode(text, first_str(args, &["iv_encoding"]).unwrap_or("base64"))?,
            None => {
                let mut buf = [0u8; 12];
                rand::thread_rng().fill_bytes(&mut buf);
                buf.to_vec()
            }
        };
        if iv.len() != 12 {
            return Err(unsupported("AES-GCM needs a 12-byte iv"));
        }
        let plaintext = decode(
            first_str(args, &["data", "plaintext", "input"]).unwrap_or(""),
            first_str(args, &["encoding"]).unwrap_or("utf8"),
        )?;
        let sealed = cipher
            .encrypt(
                Nonce::from_slice(&iv),
                Payload { msg: &plaintext, aad: &aad },
            )
            .map_err(|_| unsupported("AES-GCM encryption failed"))?;
        let encoded = encode(&sealed, first_str(args, &["output_encoding"]).unwrap_or("base64"))?;
        let iv_out = encode(&iv, first_str(args, &["iv_output_encoding"]).unwrap_or("base64"))?;
        return Ok(json!({
            "status": "OK",
            "alg": "AES-GCM",
            "ciphertext": encoded,
            "iv": iv_out,
            "bytes": sealed.len(),
        }));
    }

    let iv = decode(
        first_str(args, &["iv", "nonce"])
            .ok_or_else(|| unsupported("decrypt needs the iv the ciphertext was produced with"))?,
        first_str(args, &["iv_encoding"]).unwrap_or("base64"),
    )?;
    if iv.len() != 12 {
        return Err(unsupported("AES-GCM needs a 12-byte iv"));
    }
    let combined = decode(
        first_str(args, &["data", "ciphertext", "input"]).unwrap_or(""),
        first_str(args, &["encoding"]).unwrap_or("base64"),
    )?;
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(&iv),
            Payload { msg: &combined, aad: &aad },
        )
        .map_err(|_| unsupported("AES-GCM authentication failed (wrong key, iv or aad)"))?;
    let encoded = encode(&plaintext, first_str(args, &["output_encoding"]).unwrap_or("utf8"))?;
    Ok(json!({
        "status": "OK",
        "alg": "AES-GCM",
        "plaintext": encoded,
        "bytes": plaintext.len(),
    }))
}

fn sign(args: &Value, signing: bool) -> Result<Value, ToolError> {
    let alg = first_str(args, &["alg", "algorithm"])
        .unwrap_or("HMAC")
        .to_ascii_uppercase()
        .replace('_', "-");
    let data = decode(
        first_str(args, &["data", "input", "text"]).unwrap_or(""),
        first_str(args, &["encoding"]).unwrap_or("utf8"),
    )?;

    if alg == "HMAC" {
        let hash = canonical_hash(first_str(args, &["hash"]).unwrap_or("SHA-256"));
        let key = decode(
            first_str(args, &["key", "secret"]).unwrap_or(""),
            first_str(args, &["key_encoding"]).unwrap_or("base64"),
        )?;
        let tag = mac(hash, &key, &data);
        if signing {
            let encoded = encode(&tag, first_str(args, &["output_encoding"]).unwrap_or("base64"))?;
            return Ok(json!({ "status": "OK", "alg": "HMAC", "signature": encoded, "bytes": tag.len() }));
        }
        let provided = decode(
            first_str(args, &["signature"]).unwrap_or(""),
            first_str(args, &["signature_encoding"]).unwrap_or("base64"),
        )?;
        let valid = provided == tag;
        return Ok(json!({ "status": if valid { "VALID" } else { "INVALID" }, "valid": valid, "alg": "HMAC" }));
    }

    if alg == "ED25519" {
        if signing {
            let raw = decode(
                first_str(args, &["key", "private_key"])
                    .ok_or_else(|| unsupported("sign needs a key"))?,
                first_str(args, &["key_encoding"]).unwrap_or("base64"),
            )?;
            let seed = if raw.len() == 32 { raw } else { raw[raw.len() - 32..].to_vec() };
            let key = SigningKey::from_bytes(
                &seed
                    .as_slice()
                    .try_into()
                    .map_err(|_| unsupported("Ed25519 needs a 32-byte seed"))?,
            );
            let signature = key.sign(&data);
            let encoded =
                encode(&signature.to_bytes(), first_str(args, &["output_encoding"]).unwrap_or("base64"))?;
            return Ok(json!({ "status": "OK", "alg": "Ed25519", "signature": encoded, "bytes": 64 }));
        }
        let raw = decode(
            first_str(args, &["key", "public_key"])
                .ok_or_else(|| unsupported("verify needs a public key"))?,
            first_str(args, &["key_encoding"]).unwrap_or("base64"),
        )?;
        let public = VerifyingKey::from_bytes(
            &raw[raw.len() - 32..]
                .try_into()
                .map_err(|_| unsupported("Ed25519 needs a 32-byte public key"))?,
        )
        .map_err(|e| unsupported(&format!("invalid Ed25519 public key: {e}")))?;
        let signature = decode(
            first_str(args, &["signature"]).unwrap_or(""),
            first_str(args, &["signature_encoding"]).unwrap_or("base64"),
        )?;
        let valid = signature.len() == 64
            && public
                .verify(&data, &Signature::from_bytes(&signature.as_slice().try_into().unwrap()))
                .is_ok();
        return Ok(json!({ "status": if valid { "VALID" } else { "INVALID" }, "valid": valid, "alg": "Ed25519" }));
    }

    Err(unsupported(&format!(
        "crypto/{} on desktop supports HMAC and Ed25519; '{alg}' needs a platform signer",
        if signing { "sign" } else { "verify" }
    )))
}

fn derive_bits(args: &Value) -> Result<Value, ToolError> {
    use x25519_dalek::{PublicKey, StaticSecret};

    let alg = first_str(args, &["alg", "algorithm"]).unwrap_or("x25519").to_ascii_lowercase();
    if alg != "x25519" && alg != "curve25519" {
        return Err(unsupported(&format!(
            "unsupported key agreement '{alg}' (use x25519)"
        )));
    }
    let encoding = first_str(args, &["encoding", "key_encoding"]).unwrap_or("base64");
    let private = decode(
        first_str(args, &["private_key", "key"])
            .ok_or_else(|| unsupported("derive_bits needs private_key"))?,
        encoding,
    )?;
    let peer = decode(
        first_str(args, &["public_key", "peer_public_key"])
            .ok_or_else(|| unsupported("derive_bits needs public_key"))?,
        encoding,
    )?;
    let private: [u8; 32] = private[private.len() - 32..]
        .try_into()
        .map_err(|_| unsupported("X25519 needs a 32-byte private key"))?;
    let peer: [u8; 32] = peer[peer.len() - 32..]
        .try_into()
        .map_err(|_| unsupported("X25519 needs a 32-byte public key"))?;
    let secret = StaticSecret::from(private);
    let public = PublicKey::from(peer);
    let shared = secret.diffie_hellman(&public);
    let size = length(args, 32).min(32);
    let out_encoding = first_str(args, &["output_encoding"]).unwrap_or("hex");
    Ok(json!({
        "status": "OK",
        "alg": "X25519",
        "bits": encode(&shared.as_bytes()[..size], out_encoding)?,
        "public_key": encode(PublicKey::from(&secret).as_bytes(), out_encoding)?,
        "length": size,
    }))
}

fn generate_key(args: &Value) -> Result<Value, ToolError> {
    let alg = first_str(args, &["alg", "algorithm"])
        .unwrap_or("AES-256")
        .to_ascii_uppercase()
        .replace('_', "-");
    let encoding = first_str(args, &["output_encoding", "key_encoding"]).unwrap_or("base64");

    if let Some(bits) = alg.strip_prefix("AES-") {
        let bits: usize = bits.parse().unwrap_or(256);
        let mut key = vec![0u8; bits / 8];
        rand::thread_rng().fill_bytes(&mut key);
        return Ok(json!({
            "status": "OK",
            "type": "secret",
            "alg": format!("AES-{bits}"),
            "key": encode(&key, encoding)?,
            "bytes": key.len(),
        }));
    }
    if alg == "HMAC" || alg.starts_with("HMAC-") {
        let hash = canonical_hash(alg.strip_prefix("HMAC-").unwrap_or("SHA-256"));
        let size = length(args, 32);
        let mut key = vec![0u8; size];
        rand::thread_rng().fill_bytes(&mut key);
        return Ok(json!({
            "status": "OK",
            "type": "secret",
            "alg": format!("HMAC-{hash}"),
            "key": encode(&key, encoding)?,
            "bytes": size,
        }));
    }
    if alg == "ED25519" {
        let mut seed = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut seed);
        let key = SigningKey::from_bytes(&seed);
        return Ok(json!({
            "status": "OK",
            "type": "private",
            "alg": "Ed25519",
            "key": encode(&seed, encoding)?,
            "public_key": encode(key.verifying_key().as_bytes(), encoding)?,
        }));
    }
    if alg == "X25519" {
        let mut seed = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut seed);
        let secret = x25519_dalek::StaticSecret::from(seed);
        return Ok(json!({
            "status": "OK",
            "type": "private",
            "alg": "X25519",
            "key": encode(&seed, encoding)?,
            "public_key": encode(x25519_dalek::PublicKey::from(&secret).as_bytes(), encoding)?,
        }));
    }
    Err(unsupported(&format!(
        "unsupported key algorithm '{alg}' on desktop (AES-128/192/256, HMAC, Ed25519, X25519)"
    )))
}

fn random(args: &Value) -> Result<Value, ToolError> {
    let size = length(args, 32);
    let mut bytes = vec![0u8; size];
    rand::thread_rng().fill_bytes(&mut bytes);
    let encoded = encode(&bytes, first_str(args, &["output_encoding"]).unwrap_or("base64"))?;
    let hex = encode(&bytes, "hex")?;
    Ok(json!({ "status": "OK", "bytes": encoded, "hex": hex, "length": size }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(args: Value) -> Value {
        invoke(&args).expect("operation succeeds")
    }

    #[test]
    fn digest_matches_the_rfc_vectors() {
        let sha256 = call(json!({ "op": "digest", "alg": "SHA-256", "data": "abc", "output_encoding": "hex" }));
        assert_eq!(
            sha256["hash"],
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let sha512 = call(json!({ "op": "digest", "alg": "SHA-512", "data": "abc", "output_encoding": "hex" }));
        assert!(sha512["hash"].as_str().unwrap().starts_with("ddaf35a193617aba"));
    }

    #[test]
    fn hmac_matches_the_rfc4231_style_vector() {
        let report = call(json!({
            "op": "hmac",
            "hash": "SHA-256",
            "key": "a2V5",
            "key_encoding": "base64",
            "data": "The quick brown fox jumps over the lazy dog",
            "output_encoding": "hex",
        }));
        assert_eq!(
            report["mac"],
            "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
        );
        assert_eq!(report["alg"], "HMAC-SHA-256");
    }

    #[test]
    fn hkdf_matches_rfc5869_case_1() {
        let report = call(json!({
            "op": "hkdf",
            "hash": "SHA-256",
            "ikm": "0b".repeat(22),
            "encoding": "hex",
            "salt": "000102030405060708090a0b0c",
            "salt_encoding": "hex",
            "info": "f0f1f2f3f4f5f6f7f8f9",
            "info_encoding": "hex",
            "length": "42",
            "output_encoding": "hex",
        }));
        assert_eq!(
            report["key"],
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865"
        );
    }

    #[test]
    fn pbkdf2_matches_the_known_vector() {
        let report = call(json!({
            "op": "pbkdf2",
            "hash": "SHA-256",
            "password": "password",
            "salt": "salt",
            "iterations": "1",
            "length": "32",
            "output_encoding": "hex",
        }));
        assert_eq!(
            report["key"],
            "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b"
        );
    }

    #[test]
    fn aes_gcm_round_trips_and_rejects_a_wrong_key() {
        let key = call(json!({ "op": "generate_key", "alg": "AES-256" }));
        let key = key["key"].as_str().unwrap().to_string();
        let sealed = call(json!({
            "op": "encrypt", "alg": "AES-GCM", "key": key, "key_encoding": "base64",
            "data": "handoff", "output_encoding": "base64",
        }));
        let opened = call(json!({
            "op": "decrypt", "alg": "AES-GCM", "key": key, "key_encoding": "base64",
            "iv": sealed["iv"], "data": sealed["ciphertext"], "encoding": "base64",
            "output_encoding": "utf8",
        }));
        assert_eq!(opened["plaintext"], "handoff");

        let other = call(json!({ "op": "generate_key", "alg": "AES-256" }));
        let refused = invoke(&json!({
            "op": "decrypt", "alg": "AES-GCM", "key": other["key"], "key_encoding": "base64",
            "iv": sealed["iv"], "data": sealed["ciphertext"], "encoding": "base64",
        }));
        assert!(refused.is_err(), "a wrong key must not decrypt");
    }

    #[test]
    fn ed25519_signs_and_verifies() {
        let pair = call(json!({ "op": "generate_key", "alg": "Ed25519" }));
        let signed = call(json!({
            "op": "sign", "alg": "Ed25519", "key": pair["key"], "key_encoding": "base64",
            "data": "order-42",
        }));
        let ok = call(json!({
            "op": "verify", "alg": "Ed25519", "key": pair["public_key"], "key_encoding": "base64",
            "signature": signed["signature"], "signature_encoding": "base64", "data": "order-42",
        }));
        assert_eq!(ok["valid"], true);
        let tampered = call(json!({
            "op": "verify", "alg": "Ed25519", "key": pair["public_key"], "key_encoding": "base64",
            "signature": signed["signature"], "signature_encoding": "base64", "data": "order-43",
        }));
        assert_eq!(tampered["valid"], false);
    }

    #[test]
    fn x25519_agrees_on_both_sides() {
        let a = call(json!({ "op": "generate_key", "alg": "X25519" }));
        let b = call(json!({ "op": "generate_key", "alg": "X25519" }));
        let left = call(json!({
            "op": "derive_bits", "alg": "x25519", "private_key": a["key"], "public_key": b["public_key"],
        }));
        let right = call(json!({
            "op": "derive_bits", "alg": "x25519", "private_key": b["key"], "public_key": a["public_key"],
        }));
        assert_eq!(left["bits"], right["bits"]);
    }

    #[test]
    fn rsa_and_block_modes_refuse_instead_of_inventing_a_result() {
        assert!(invoke(&json!({ "op": "encrypt", "alg": "AES-CBC", "key": "AAAA" })).is_err());
        assert!(invoke(&json!({ "op": "encrypt", "alg": "RSA-OAEP", "key": "AAAA" })).is_err());
        assert!(invoke(&json!({ "op": "sign", "alg": "ECDSA-P256", "key": "AAAA" })).is_err());
        assert!(invoke(&json!({ "op": "digest", "alg": "MD5", "data": "abc" })).is_err());
    }
}
