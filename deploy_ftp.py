#!/usr/bin/env python3
"""
Deprecated plain-FTP deployment wrapper.

Plain unencrypted FTP deployment to production is disabled for security.
Use the hardened SFTP deployment script instead:

    node scripts/deploy_to_cpanel.mjs --target=staging
    CONFIRM_PRODUCTION_DEPLOY=YES node scripts/deploy_to_cpanel.mjs --target=production --confirm-production
"""

import sys


def main() -> int:
    print(
        "Blocked: plain FTP deployment is disabled because it transmits credentials in clear text "
        "and previously defaulted to production (public_html).\n"
        "Use the hardened SFTP deployer instead:\n"
        "  node scripts/deploy_to_cpanel.mjs --target=staging\n"
        "  CONFIRM_PRODUCTION_DEPLOY=YES node scripts/deploy_to_cpanel.mjs --target=production --confirm-production",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
