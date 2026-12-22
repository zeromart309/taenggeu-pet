#!/usr/bin/env bash
# Only a public recipient certificate belongs on the runner.
set -euo pipefail
: "${BETA_CERT:?Missing beta recipient certificate}"
mkdir encrypted-beta
printf '%s\n' "$BETA_CERT" > encrypted-beta/recipient.pem
tar -cf - -C release-assets . | openssl smime -encrypt -binary -aes256 -outform DER \
  -out "encrypted-beta/$RUNNER_OS.tar.enc" encrypted-beta/recipient.pem
