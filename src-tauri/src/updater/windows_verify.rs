use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};

pub(super) fn key() -> Option<&'static str> {
    option_env!("TAENGGEU_UPDATER_PUBLIC_KEY")
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn decode(text: &str) -> Option<String> {
    String::from_utf8(STANDARD.decode(text.trim()).ok()?).ok()
}

fn signed_for(bytes: &[u8], public: &str, signature: &str, version: &str) -> Option<()> {
    let key = PublicKey::decode(&decode(public)?).ok()?;
    let sig = Signature::decode(&decode(signature)?).ok()?;
    key.verify(bytes, &sig, false).ok()?;
    // Tauri signer --app-version authenticates both fields in its global signature.
    let mut fields = sig.trusted_comment().split('\t');
    fields.next()?;
    let name = format!("file:TaenggeuPet-{version}-windows-x64.exe");
    (fields.next()? == name
        && fields.next()? == format!("version:{version}")
        && fields.next().is_none())
    .then_some(())
}

fn x64(bytes: &[u8]) -> Option<()> {
    let offset = u32::from_le_bytes(bytes.get(60..64)?.try_into().ok()?) as usize;
    let header = bytes.get(offset..)?.get(..26)?;
    (bytes.starts_with(b"MZ")
        && header.starts_with(b"PE\0\0\x64\x86")
        && header[22] & 2 != 0
        && header[23] & 0x20 == 0
        && header[24..26] == [0x0b, 2])
    .then_some(())
}

pub(super) fn verify(
    bytes: &[u8],
    digest: &str,
    signature: &str,
    version: &str,
) -> Result<(), &'static str> {
    super::verify_sha256(bytes, digest).map_err(|_| "digest")?;
    signed_for(bytes, key().ok_or("signature")?, signature, version).ok_or("signature")?;
    x64(bytes).ok_or("signature")
}

#[cfg(test)]
mod tests {
    use super::*;
    // Throwaway Tauri signer fixture, no private material.
    const PUBLIC:&str="dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDBGMjBEOTZBNjY4Mzg2NDkKUldSSmhvTm1hdGtnRDhqaSs2N0wwakdQNkNBbGE0Ylp4T1FJVmZoY0pTaXNsWFp4WnlBY1NHQ04K";
    const SIG:&str="dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSSmhvTm1hdGtnRCs5aStvaW9ja0h6U3BpeGVOaVZZcStSK3dJNG1XdGFNejN6ZmRzanNHQnNBVWV5ZWxmRno4STBDdm9IM1IzMVlSZlprWHp4K0FKRnVDbENZNk1IWnc0PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NDg3OTgxCWZpbGU6VGFlbmdnZXVQZXQtMC43LjAtd2luZG93cy14NjQuZXhlCXZlcnNpb246MC43LjAKa0hWNkxHb0t6M3dqcjE4a3dyNUJ4SDJDUythOVE3MXFXNEVyWFRnQ283SlZ6N2FZYTJUZTRvN3ZHYjBFNXpkZ1lPeGdwSUEzeUUvRFFkeHcxcXB2QkE9PQo=";
    #[test]
    fn binds_signed_version_and_bytes() {
        assert!(signed_for(b"test\n", PUBLIC, SIG, "0.7.0").is_some());
        assert!(signed_for(b"test\n", PUBLIC, SIG, "0.8.0").is_none());
        assert!(signed_for(b"test!", PUBLIC, SIG, "0.7.0").is_none());
        assert!(signed_for(b"test\n", "", SIG, "0.7.0").is_none());
        assert_eq!(verify(b"test", "", "", ""), Err("digest"));
        assert!(key().is_none_or(|k| !k.is_empty()));
    }
    #[test]
    fn rejects_wrong_architecture_or_truncation() {
        let mut bytes = [0u8; 90];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60] = 64;
        bytes[64..70].copy_from_slice(b"PE\0\0\x64\x86");
        bytes[86] = 2;
        bytes[88..].copy_from_slice(&[11, 2]);
        assert!(x64(&bytes).is_some());
        assert!(x64(&bytes[..89]).is_none());
        bytes[68..70].copy_from_slice(&[0x64, 0xaa]);
        assert!(x64(&bytes).is_none());
    }
}
