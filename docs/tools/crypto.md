# Stateless Web Crypto Primitives (`tools://crypto` / `crypto@1`)

The crypto tool is the terminal's unopinionated cryptographic primitive set. It mirrors the
parts of the browser [Web Crypto API](https://www.w3.org/TR/WebCryptoAPI/) that make sense
without a key store: hashing, HMAC, key derivation, AEAD encryption, signatures, key agreement
and random bytes.

It is **stateless by design**. The engine keeps no identity, no session, no ratchet and no
counter. A workspace that wants a protocol (an envelope, a session, a handshake) stores that
state in its own collection and chains these operations in a card. That is what makes the
capability universal: the same primitive serves a receipt signature, a pairing handshake or a
PIN verifier without the engine picking a protocol.

---

## 1. Invocation URIs

| URI | Operation | Purpose |
| :--- | :--- | :--- |
| `tools://crypto/digest` | `digest` | SHA-256 / SHA-384 / SHA-512 hash. |
| `tools://crypto/hmac` | `hmac` | HMAC over SHA-2. |
| `tools://crypto/hkdf` | `hkdf` | RFC 5869 extract-and-expand key derivation. |
| `tools://crypto/pbkdf2` | `pbkdf2` | RFC 8018 password-based key derivation. |
| `tools://crypto/encrypt` | `encrypt` | AES-GCM (also AES-CBC/CTR, RSA-OAEP on Android). |
| `tools://crypto/decrypt` | `decrypt` | Inverse of `encrypt`. |
| `tools://crypto/sign` | `sign` | HMAC, Ed25519, ECDSA-P256, RSASSA-PKCS1-v1_5, RSA-PSS. |
| `tools://crypto/verify` | `verify` | Inverse of `sign`; reports `VALID`/`INVALID`. |
| `tools://crypto/derive_bits` | `derive_bits` | X25519 / ECDH-P256 shared secret. |
| `tools://crypto/generate_key` | `generate_key` | Fresh symmetric or asymmetric key material. |
| `tools://crypto/random` | `random` | CSPRNG bytes. |
| `tools://crypto/random_uuid` | `random_uuid` | Random UUID v4. |
| `div-action://terminal.tool.invoke?tool=crypto@1` | `invoke` | Versioned capability invoke. |

Aliases `crypto`, `webcrypto`, `crypto.subtle` and `web.crypto` resolve to the same handler.

`op` (or `operation` / `action`) selects the operation; a dotted form such as
`crypto.subtle.digest` is accepted and reduced to `digest`.

---

## 2. Encodings

Every operation that consumes or produces bytes takes an encoding pair:

| Argument | Default | Values |
| :--- | :--- | :--- |
| `encoding` / `input_encoding` | `utf8` | `utf8`, `base64`, `base64url`, `hex` |
| `output_encoding` | per operation (`hex` for hashes and KDFs, `base64` for ciphertext, `utf8` for plaintext) | same |

Binary key material defaults to `base64` (`key_encoding`, `signature_encoding`, `iv_encoding`).
Hex accepts an optional `0x` prefix. A result that is not valid UTF-8 is refused rather than
replaced with U+FFFD, so ask for `base64` when the plaintext may be binary.

---

## 3. Operations

### 3.1 Digest

```json
{
  "url": "tools://crypto/digest",
  "payload": {
    "alg": "SHA-256",
    "data": "abc",
    "output_encoding": "hex"
  }
}
```

Returns `status: "OK"`, `alg`, `hash` and `bytes`.
`SHA-256("abc")` = `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.

An unknown hash (`MD5`, `SHA-1`) is a **failure**, not a silent SHA-256.

### 3.2 HMAC

```json
{
  "url": "tools://crypto/hmac",
  "payload": {
    "hash": "SHA-256",
    "key": "a2V5",
    "key_encoding": "base64",
    "data": "The quick brown fox jumps over the lazy dog",
    "output_encoding": "hex"
  }
}
```

Returns `status`, `alg` (`HMAC-SHA-256`) and `mac`. The MAC is **`mac`**, never `hash`: `hash`
always names the digest algorithm's output so the two bind to different `user.*` variables.

### 3.3 HKDF

```json
{
  "url": "tools://crypto/hkdf",
  "payload": {
    "hash": "SHA-256",
    "ikm": "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b",
    "encoding": "hex",
    "salt": "000102030405060708090a0b0c",
    "salt_encoding": "hex",
    "info": "f0f1f2f3f4f5f6f7f8f9",
    "info_encoding": "hex",
    "length": 42,
    "output_encoding": "hex"
  }
}
```

RFC 5869 test case 1: `3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865`.

### 3.4 PBKDF2

```json
{
  "url": "tools://crypto/pbkdf2",
  "payload": { "password": "password", "salt": "salt", "iterations": 1, "length": 32, "output_encoding": "hex" }
}
```

`iterations` defaults to 100 000 and is clamped to 1…10 000 000; `length` to 1…1 048 576 bytes.

### 3.5 AES-GCM

```json
{
  "url": "tools://crypto/encrypt",
  "payload": {
    "alg": "AES-GCM",
    "key": "<base64 32-byte key>",
    "key_encoding": "base64",
    "data": "handoff",
    "output_encoding": "base64"
  }
}
```

Returns `ciphertext` (ciphertext ‖ 16-byte tag), `iv` and `bytes`. Omit `iv` to have a fresh
12-byte nonce generated; pass it back to `decrypt`. `aad` / `additional_data` adds associated
data on both sides. A wrong key, iv or aad is a **failure** (`AES-GCM authentication failed`),
never a partial plaintext.

Android also implements `AES-CBC` / `AES-CTR` (with an explicit `iv`) and `RSA-OAEP`
(SHA-256 + MGF1) via the JCA. iOS (CryptoKit) and desktop serve AES-GCM and refuse the rest.

### 3.6 Signatures

```json
{
  "url": "tools://crypto/sign",
  "payload": { "alg": "Ed25519", "key": "<base64 key>", "key_encoding": "base64", "data": "order-42" }
}
```

Returns `signature` and `bytes`; `verify` returns `status: "VALID" | "INVALID"` plus the
boolean `valid`. Supported on every platform: `HMAC` (with `hash`) and `Ed25519`. Android adds
`ECDSA-P256`, `RSASSA-PKCS1-v1_5` and `RSA-PSS`; iOS and desktop refuse them with a reason.

### 3.7 Key agreement

```json
{
  "url": "tools://crypto/derive_bits",
  "payload": {
    "alg": "x25519",
    "private_key": "<base64>",
    "public_key": "<base64>",
    "output_encoding": "hex"
  }
}
```

Returns `bits` (the shared secret), `public_key` (the caller's public key, so a card can
publish it) and `length`. X25519 is byte-portable across Android, iOS and desktop, so a card
that agrees a key on the handset and on the desktop derives the same secret.

### 3.8 Key generation and random

```json
{
  "url": "tools://crypto/generate_key",
  "payload": { "alg": "AES-256", "output_encoding": "base64" }
}
```

| `alg` | Result |
| :--- | :--- |
| `AES-128` / `AES-192` / `AES-256` | `key` (16/24/32 random bytes), `type: "secret"` |
| `HMAC` / `HMAC-SHA-256` | `key` of `length` bytes (default 32) |
| `Ed25519` | `key` (32-byte seed) + `public_key` |
| `X25519` | `key` (32-byte scalar) + `public_key` |
| `ECDH-P256`, `RSA-2048`, … | Android only; iOS and desktop refuse |

`random` returns `bytes` in the requested encoding, `hex` and `length`.
`random_uuid` returns `status` and a lowercase v4 `uuid`.

---

## 4. Output mapping

`NativeToolsSuite.ToolSchema(toolId = "crypto")` maps results onto DivKit variables:

| Result field | Variable |
| :--- | :--- |
| `status` | `user.crypto_status` |
| `alg` | `user.crypto_alg` |
| `hash` | `user.crypto_hash` |
| `mac` | `user.crypto_mac` |
| `key` | `user.crypto_key` |
| `public_key` | `user.crypto_public_key` |
| `signature` | `user.crypto_signature` |
| `valid` | `user.crypto_valid` |
| `bits` | `user.crypto_bits` |
| `ciphertext` | `user.crypto_ciphertext` |
| `iv` | `user.crypto_iv` |
| `plaintext` | `user.crypto_plaintext` |
| `bytes` | `user.crypto_bytes` |

A card that wants a stable chain reads one variable at a time: `digest` writes
`user.crypto_hash`, `hmac` writes `user.crypto_mac`, `encrypt` writes `user.crypto_ciphertext`
and `user.crypto_iv`, `decrypt` writes `user.crypto_plaintext`. The demo card
(`apps/dev-server/workspaces/acme-pos/src/tools/crypto.ts`, generated into the APK's demo
resources) chains derive → encrypt → decrypt and
sign → verify, and states on the card that every step is a pure function.

---

## 5. Platform coverage

| Operation | Android (JCA) | iOS (CryptoKit) | Desktop (Rust) | Browser runtime (`packages/pos-ui`) |
| :--- | :--- | :--- | :--- | :--- |
| `digest` SHA-256/384/512 | ✅ | ✅ | ✅ | ✅ |
| `hmac` | ✅ | ✅ | ✅ | ✅ |
| `hkdf` | ✅ | ✅ | ✅ | ✅ |
| `pbkdf2` | ✅ | ✅ (HMAC loop) | ✅ | ✅ |
| AES-GCM | ✅ | ✅ | ✅ | ✅ |
| AES-CBC / AES-CTR | ✅ | — | — | — |
| RSA-OAEP | ✅ | — | — | — |
| `sign`/`verify` HMAC + Ed25519 | ✅ | ✅ | ✅ | ✅ |
| ECDSA / RSA signatures | ✅ | — | — | — |
| X25519 | ✅ | ✅ | ✅ | ✅ |
| ECDH-P256 | ✅ | — | — | — |
| `random`, `random_uuid` | ✅ | ✅ | ✅ | ✅ |

A missing platform provider is reported as `UNSUPPORTED` with the reason. No platform
fabricates a digest, a MAC, a signature or a plaintext.

**Key-material portability.** Symmetric keys and X25519 keys are raw bytes and therefore
identical on every platform. Ed25519, ECDSA and RSA keys are stored in each platform's native
encoding (PKCS#8/SPKI on Android and desktop, a 32-byte seed on iOS), so a card that shares
asymmetric key material across platforms must agree on the encoding itself — prefer symmetric
operations or X25519 for cross-device flows.

---

## 6. Security notes

- The engine never persists key material. Keys live in card variables or in the workspace
  collection the card writes them to; the `crypto` tool is not a key store.
- Verification returns a status, not an exception: a `verify` that does not match is
  `status: "INVALID"`, which `FAILURE_STATUSES` treats as a failure so a card cannot render a
  green "verified" badge from a mismatch.
- `iterations`, `length` and key sizes are clamped, so a card cannot ask for a 1 GB KDF output
  or a 1-iteration PBKDF2 that claims to be strong.
- `tools://crypto` replaced the former Signal session capability. The Signal tables were
  dropped by schema v5 (`packages/contract/docs/schema.md`); the old `libsignal` URIs no
  longer resolve.

---

## 7. Conformance

- `apps/dev-server/tests/tools/definitions.ts` + `expectations.ts` declare the cases;
  `apps/dev-server/scripts/build-tool-cases.mjs` writes
  `apps/android/src/test/resources/toolcases/crypto.json`.
- `ToolConformanceTest` drives every case through `NativeToolsSuite` on the JVM.
- `CryptoEngineTest` pins the RFC vectors (digest, HMAC, HKDF, PBKDF2, AES-GCM round trip,
  X25519 agreement) at the engine level.
- `apps/dev-server/tests/tools/serverTools.test.ts` pins the same vectors through the server
  tool, so the browser and device paths cannot drift.
- `tools/android_ui_debug/scenarios/crypto.json` walks the demo card on a device.
