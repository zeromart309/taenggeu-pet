#!/usr/bin/env bash
# Sign TaenggeuPet for macOS with a stable identity so privacy permissions survive updates.
#
# macOS stores Accessibility / Input Monitoring grants together with the app's designated
# requirement. An ad hoc signature pins that requirement to the binary hash, so every release
# looks like a different app and users have to grant the permissions again. Signing every
# release with the same certificate (a self-signed one is enough) keeps the requirement at
# identifier "com.taenggeu.pet" and certificate leaf = H"...", which later releases satisfy.
#
# 'sign' picks the identity in this order:
#   1. MACOS_SIGNING_CERT_P12_BASE64 + MACOS_SIGNING_CERT_PASSWORD (CI secrets).
#      rcodesign signs directly with the certificate. Both secrets must be set together.
#   2. MACOS_SIGNING_IDENTITY, a certificate name or SHA-1 already in your keychain.
#   3. Nothing configured: keep a valid signature or sign ad hoc and warn that
#      users have to grant the permissions again after updating. The release still succeeds.
set -euo pipefail

BUNDLE_ID="com.taenggeu.pet"
ENTITLEMENTS="$(cd "$(dirname "$0")/../src-tauri" && pwd)/Entitlements.plist"
APP_NAME="TaenggeuPet.app"
CERT_NAME="${MACOS_SIGNING_CERT_NAME:-TaenggeuPet Code Signing}"
SECRET_HINT="Fix the secrets, or delete both of them to fall back to ad hoc signing."
RCODESIGN_VERSION="0.29.0"
RCODESIGN_URL="https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/${RCODESIGN_VERSION}/apple-codesign-${RCODESIGN_VERSION}-macos-universal.tar.gz"
RCODESIGN_SHA256="d98372d5524226ccf9dc0eda03d4e4f5826182dabb2fc3f2bd303ed9113a748d"
WORK_DIR=""
MOUNT_POINT=""

usage() {
  cat <<'EOF'
Usage:
  scripts/macos-codesign.sh create-cert <output-dir>
  scripts/macos-codesign.sh sign <TaenggeuPet.app>
  scripts/macos-codesign.sh requirement <TaenggeuPet.app>
  scripts/macos-codesign.sh verify <TaenggeuPet.app> [designated-requirement]
  scripts/macos-codesign.sh verify-artifact <file.dmg|file.app.tar.gz> <designated-requirement>
EOF
  exit "${1:-2}"
}

die() {
  echo "error: $*" >&2
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "::error::$*"
  fi
  exit 1
}

warn() {
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "::warning::$*" >&2
  else
    echo "warning: $*" >&2
  fi
}

step_summary() {
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n' "$*" >> "$GITHUB_STEP_SUMMARY"
  fi
}

cleanup() {
  if [[ -n "$MOUNT_POINT" ]]; then
    hdiutil detach "$MOUNT_POINT" >/dev/null 2>&1 ||
      hdiutil detach -force "$MOUNT_POINT" >/dev/null 2>&1 || true
  fi
  if [[ -n "$WORK_DIR" ]]; then
    rm -rf "$WORK_DIR" 2>/dev/null || true
  fi
}
trap cleanup EXIT

bundle_id() {
  /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist"
}

check_bundle() {
  local app="$1" id
  [[ -d "$app" ]] || die "app bundle not found: $app"
  id="$(bundle_id "$app")" || die "could not read bundle identifier: $app"
  [[ "$id" == "$BUNDLE_ID" ]] || die "expected bundle identifier $BUNDLE_ID, found $id"
}

is_ad_hoc() {
  local signature
  signature="$(codesign -d --verbose=4 "$1" 2>&1)" || return 1
  [[ "$signature" == *Signature=adhoc* ]]
}

designated_requirement() {
  codesign -d -r- "$1" 2>&1 | sed -n 's/^#* *designated => //p'
}

print_requirement() {
  local requirement
  check_bundle "$1"
  requirement="$(designated_requirement "$1")"
  [[ -n "$requirement" ]] || die "$1 has no designated requirement"
  echo "$requirement"
}

verify_app() {
  local app="$1" requirement="${2:-}"
  check_bundle "$app"
  codesign --verify --strict --deep --all-architectures --verbose=2 \
    -R "=identifier \"$BUNDLE_ID\"" "$app" || return 1
  if [[ -n "$requirement" ]]; then
    codesign --verify --strict --all-architectures -R "=$requirement" "$app" || return 1
    echo "$app: satisfies the expected designated requirement"
  fi
}

ensure_rcodesign() {
  if command -v rcodesign >/dev/null 2>&1; then
    command -v rcodesign
    return 0
  fi
  local tgz="$WORK_DIR/rcodesign.tar.gz" extract="$WORK_DIR/rcodesign-bin" bin
  mkdir -p "$extract"
  curl -fsSL "$RCODESIGN_URL" -o "$tgz" || die "failed to download rcodesign ${RCODESIGN_VERSION}"
  printf '%s  %s\n' "$RCODESIGN_SHA256" "$tgz" | shasum -a 256 -c - >/dev/null ||
    die "rcodesign ${RCODESIGN_VERSION} SHA-256 checksum mismatch"
  tar -xzf "$tgz" -C "$extract"
  bin="$(find "$extract" -name rcodesign -type f -print -quit)"
  [[ -n "$bin" ]] || die "rcodesign binary not found inside archive"
  chmod +x "$bin"
  echo "$bin"
}

sign_with_p12() {
  local app="$1" id="$2" rcodesign_bin cert_info fingerprint backup
  umask 077
  WORK_DIR="$(cd "$(mktemp -d)" && pwd -P)"

  printf '%s' "$MACOS_SIGNING_CERT_P12_BASE64" | tr -d '[:space:]' |
    base64 --decode > "$WORK_DIR/signing.p12" 2>/dev/null ||
    die "MACOS_SIGNING_CERT_P12_BASE64 is not valid base64. $SECRET_HINT"
  [[ -s "$WORK_DIR/signing.p12" ]] || die "MACOS_SIGNING_CERT_P12_BASE64 is empty. $SECRET_HINT"
  printf '%s' "$MACOS_SIGNING_CERT_PASSWORD" > "$WORK_DIR/signing.password"

  # Use rcodesign to sign directly from the PKCS#12 file without touching the macOS Keychain
  # (avoids headless CI securityd/SecurityAgent ACL prompts on modern macOS runners).
  rcodesign_bin="$(ensure_rcodesign)"
  cert_info="$("$rcodesign_bin" analyze-certificate \
    --p12-file "$WORK_DIR/signing.p12" \
    --p12-password-file "$WORK_DIR/signing.password" 2>&1)" ||
    die "could not open the PKCS#12 certificate. MACOS_SIGNING_CERT_P12_BASE64 must be the base64 of taenggeu-signing.p12 and MACOS_SIGNING_CERT_PASSWORD its password. $SECRET_HINT"

  fingerprint="$(printf '%s\n' "$cert_info" |
    awk '/^SHA-1 fingerprint:/ { print tolower($3); exit }')"
  [[ "$fingerprint" =~ ^[0-9a-f]{40}$ ]] ||
    die "could not determine certificate SHA-1 fingerprint. $SECRET_HINT"

  csreq -r "=identifier \"$id\" and certificate leaf = H\"$fingerprint\"" -b "$WORK_DIR/dr.csreq" ||
    die "csreq failed to compile designated requirement"

  echo "Signing $app with certificate SHA-1 $fingerprint (via rcodesign ${RCODESIGN_VERSION}, keychain-free)"
  "$rcodesign_bin" sign \
    --p12-file "$WORK_DIR/signing.p12" \
    --p12-password-file "$WORK_DIR/signing.password" \
    --code-requirements-file "$WORK_DIR/dr.csreq" \
    --entitlements-xml-file "$ENTITLEMENTS" \
    --timestamp-url none \
    "$app" "$WORK_DIR/signed.app"
  verify_app "$WORK_DIR/signed.app" || die "certificate-signed bundle failed verification"
  backup="$(mktemp -d "$(dirname "$app")/.taenggeu-signing.XXXXXXXX")"
  mv "$app" "$backup/original.app"
  if ! mv "$WORK_DIR/signed.app" "$app"; then
    mv "$backup/original.app" "$app" ||
      die "could not restore the original bundle from $backup/original.app"
    rmdir "$backup"
    die "could not install the signed app bundle"
  fi
  rm -rf "$backup"
}

sign_app() {
  local app="$1" requirement
  local p12="${MACOS_SIGNING_CERT_P12_BASE64:-}" password="${MACOS_SIGNING_CERT_PASSWORD:-}"
  check_bundle "$app"

  if [[ -n "$p12" || -n "$password" ]]; then
    [[ -n "$p12" && -n "$password" ]] ||
      die "MACOS_SIGNING_CERT_P12_BASE64 and MACOS_SIGNING_CERT_PASSWORD must be set together. $SECRET_HINT"
    sign_with_p12 "$app" "$BUNDLE_ID"
  elif [[ -n "${MACOS_SIGNING_IDENTITY:-}" ]]; then
    echo "Signing $app with $MACOS_SIGNING_IDENTITY"
    codesign --force --sign "$MACOS_SIGNING_IDENTITY" --identifier "$BUNDLE_ID" --entitlements "$ENTITLEMENTS" --timestamp=none "$app"
  elif verify_app "$app" >/dev/null 2>&1; then
    echo "Keeping the existing valid signature of $app"
  else
    echo "Signing $app ad hoc"
    codesign --force --sign - --identifier "$BUNDLE_ID" --entitlements "$ENTITLEMENTS" "$app"
  fi

  verify_app "$app" || die "$app failed signature verification after signing"
  requirement="$(print_requirement "$app")"
  echo "Designated requirement: $requirement"
  if is_ad_hoc "$app"; then
    warn "TaenggeuPet is signed ad hoc, so users have to grant Accessibility and Input Monitoring again after every update. Set MACOS_SIGNING_CERT_P12_BASE64 and MACOS_SIGNING_CERT_PASSWORD to keep the grants."
    step_summary "macOS signing: ad hoc. Users have to grant Accessibility and Input Monitoring again after updating."
  else
    step_summary "macOS signing: $requirement"
  fi
}

verify_artifact() {
  local file="$1" requirement="$2" app="" mounted="" attempt
  [[ -f "$file" ]] || die "release artifact not found: $file"
  [[ -n "$requirement" ]] || die "no designated requirement given for $file"
  WORK_DIR="$(mktemp -d)"

  case "$file" in
    *.dmg)
      MOUNT_POINT="$WORK_DIR/mnt"
      mkdir -p "$MOUNT_POINT"
      for attempt in 1 2 3; do
        if hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$MOUNT_POINT" "$file" >/dev/null; then
          mounted=1
          break
        fi
        sleep $((attempt * 3))
      done
      [[ -n "$mounted" ]] || die "could not mount $file"
      app="$MOUNT_POINT/$APP_NAME"
      ;;
    *.app.tar.gz)
      tar -xzf "$file" -C "$WORK_DIR"
      app="$WORK_DIR/$APP_NAME"
      ;;
    *)
      die "unsupported release artifact: $file"
      ;;
  esac

  [[ -d "$app" ]] || die "no $APP_NAME bundle found in $file"
  verify_app "$app" "$requirement" || die "the app in $file is not signed as expected"
  echo "$file: verified"
}

create_cert() {
  local out="$1" fingerprint suffix
  for suffix in crt p12 p12.base64 password; do
    [[ ! -e "$out/taenggeu-signing.$suffix" && ! -L "$out/taenggeu-signing.$suffix" ]] ||
      die "$out/taenggeu-signing.$suffix already exists. Keep using the existing certificate to preserve privacy grants."
  done
  command -v openssl >/dev/null || die "openssl is required"

  umask 077
  mkdir -p "$out"
  if git -C "$out" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    die "$out is inside a git work tree; keep the private key outside the repository"
  fi

  WORK_DIR="$(mktemp -d)"
  cat > "$WORK_DIR/openssl.cnf" <<EOF
[ req ]
distinguished_name = dn
x509_extensions = codesign
prompt = no
[ dn ]
CN = $CERT_NAME
[ codesign ]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF
  openssl req -new -x509 -newkey rsa:2048 -nodes -days 7300 -sha256 \
    -config "$WORK_DIR/openssl.cnf" \
    -keyout "$WORK_DIR/signing.key" -out "$out/taenggeu-signing.crt" >/dev/null 2>&1 ||
    die "openssl could not create the certificate"

  TAENGGEU_P12_PASSWORD="$(openssl rand -base64 24)"
  export TAENGGEU_P12_PASSWORD
  # 3DES / SHA-1 keeps the PKCS#12 file importable by the macOS security tool.
  openssl pkcs12 -export -name "$CERT_NAME" \
    -inkey "$WORK_DIR/signing.key" -in "$out/taenggeu-signing.crt" \
    -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 \
    -passout env:TAENGGEU_P12_PASSWORD -out "$out/taenggeu-signing.p12"
  base64 < "$out/taenggeu-signing.p12" > "$out/taenggeu-signing.p12.base64"
  printf '%s' "$TAENGGEU_P12_PASSWORD" > "$out/taenggeu-signing.password"
  fingerprint="$(openssl x509 -in "$out/taenggeu-signing.crt" -noout -fingerprint -sha1 |
    cut -d= -f2 | tr -d ':')"

  cat <<EOF
Created a self-signed code signing certificate, valid for 20 years.
  Certificate SHA-1: $fingerprint
  Files: $out/taenggeu-signing.p12, taenggeu-signing.p12.base64, taenggeu-signing.password

Add it to the repository's GitHub Actions secrets:
  gh secret set MACOS_SIGNING_CERT_P12_BASE64 < "$out/taenggeu-signing.p12.base64"
  gh secret set MACOS_SIGNING_CERT_PASSWORD < "$out/taenggeu-signing.password"

Back up taenggeu-signing.p12 and its password, and sign every release with this certificate.
With a different certificate macOS treats TaenggeuPet as a new app, and users have to grant
the permissions again.
EOF
}

case "${1:-}" in
  create-cert) [[ $# -eq 2 ]] || usage; create_cert "$2" ;;
  sign) [[ $# -eq 2 ]] || usage; sign_app "$2" ;;
  requirement) [[ $# -eq 2 ]] || usage; print_requirement "$2" ;;
  verify) [[ $# -ge 2 && $# -le 3 ]] || usage; verify_app "$2" "${3:-}" ;;
  verify-artifact) [[ $# -eq 3 ]] || usage; verify_artifact "$2" "$3" ;;
  -h | --help | help) usage 0 ;;
  *) usage ;;
esac
