# HAMBAKTECH Android Release Signing Metadata (No Secrets)

- **Package ID**: `ng.com.hambaktech.app`
- **Active Release Key**: `hambak-release-v2` (from `v1.0.2` / `versionCode 3` onward)
- **Keystore Format**: PKCS12 (`hambak-release-v2.p12`)
- **Key Algorithm**: RSA 4096-bit (`SHA256withRSA`)
- **Validity**: `Dec 27 09:32:45 2026 GMT` to `May 14 09:32:45 2054 GMT`
- **Serial**: `44BC3B65220B2155`
- **Subject / Issuer**: `CN=HAMBAK TECH & SERVICES, OU=Engineering, O=HAMBAKTECH, L=Lekki, ST=Lagos, C=NG`
- **SHA-1 Fingerprint**: `53:B5:71:F1:6C:2C:FF:26:F4:21:4B:FA:11:2A:66:D2:8F:48:82:AB`
- **SHA-256 Fingerprint**: `2A:1A:C0:0D:69:48:0B:7B:0A:99:FB:F5:82:27:25:A4:11:6C:6C:72:47:20:4A:16:75:CB:2F:73:62:56:24:0C`
- **Signature Schemes**: APK Signature Scheme v2 & v3 (`minSdkVersion 24` / Android 7.0+)

## Secure Vault Location (Outside Webroot & Source Control)
- Server directory: `/home/qfqzpeqx/hambak_android_signing/` (`chmod 0700`)
- Files stored there:
  - `hambak-release-v2.p12` (`0600`) — active release keystore
  - `hambak-release-v2.p12.enc` (`0600`) — AES-256-CBC PBKDF2 (600,000 iterations) encrypted backup
  - `signing-credentials.env` (`0600`) — alias, keystore password, and backup passphrase
  - `hambak-release-v2-cert.pem` — public X.509 certificate
  - `cert-fingerprints.txt` — public fingerprint record
  - `HANDOVER_README.md` — recovery & future release procedure

## Legacy Certificate (Historical Reference Only)
- Used by `v1.0.0` (`versionCode 1`) and `v1.0.1` (`versionCode 2`), created `Nov 18 02:05:52 2026 GMT`.
- Keystore file `/home/qfqzpeqx/backups_pwa_apk/hambak-release.jks` is preserved untouched.
- SHA-256 Fingerprint: `51:15:3A:30:89:6B:2C:02:B6:73:13:62:91:03:1B:19:7B:93:E6:77:DD:F8:7D:45:D4:26:4D:F7:09:1E:44:39`
- Password could not be recovered, so existing `v1.0.0` / `v1.0.1` users must perform a **one-time uninstall** before installing `v1.0.2`.
- All future releases (`v1.0.3+`) signed with `hambak-release-v2.p12` will update seamlessly in-place.
