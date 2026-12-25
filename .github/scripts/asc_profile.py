#!/usr/bin/env python3
"""Find or create the App Store provisioning profile CI signs with, and install it.

Uses the App Store Connect API key (App Manager is enough). The profile is tied to our own
Apple Distribution certificate, matched by serial number, so a renewed certificate gets a
fresh profile automatically.

Usage: asc_profile.py <bundle id> <profile name> <certificate.pem> [profile type]
Profile type defaults to IOS_APP_STORE; pass IOS_APP_ADHOC for an ad-hoc profile,
which also attaches every enabled iOS device so registered phones can install the build.
Env:   ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID
Prints the installed profile's name.
"""
import base64
import json
import os
import plistlib
import subprocess
import sys
import time
import urllib.parse
import urllib.request

import jwt  # pip install "pyjwt[crypto]"

API = "https://api.appstoreconnect.apple.com/v1"


def token() -> str:
    key = open(os.environ["ASC_KEY_PATH"]).read()
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
        key,
        algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"]},
    )


def call(method: str, path: str, body=None, **query):
    url = API + path + ("?" + urllib.parse.urlencode(query) if query else "")
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body else None)
    req.add_header("Authorization", "Bearer " + token())
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path} failed: {e.code} {e.read().decode()[:500]}")


def contents(profile) -> dict:
    """The property list inside a (signed) provisioning profile."""
    raw = base64.b64decode(profile["attributes"]["profileContent"])
    return plistlib.loads(raw[raw.index(b"<?xml"):raw.index(b"</plist>") + len(b"</plist>")])


def main() -> None:
    bundle_id, name, pem = sys.argv[1:4]
    profile_type = sys.argv[4] if len(sys.argv) > 4 else "IOS_APP_STORE"
    ad_hoc = profile_type == "IOS_APP_ADHOC"

    serial = subprocess.check_output(["openssl", "x509", "-in", pem, "-noout", "-serial"], text=True)
    serial = serial.strip().split("=", 1)[1].upper().lstrip("0")

    bundles = call("GET", "/bundleIds", **{"filter[identifier]": bundle_id, "limit": "200"})["data"]
    bundle = next(b for b in bundles if b["attributes"]["identifier"] == bundle_id)

    # Without it no profile can allow notifications. Checked before anything in the account changes.
    capabilities = call("GET", f"/bundleIds/{bundle['id']}/bundleIdCapabilities")["data"]
    if not any(c["attributes"]["capabilityType"] == "PUSH_NOTIFICATIONS" for c in capabilities):
        sys.exit("The app ID doesn't have the Push Notifications capability yet (developer.apple.com, Identifiers)")

    certs = call("GET", "/certificates", **{"filter[certificateType]": "DISTRIBUTION", "limit": "200"})["data"]
    cert = next((c for c in certs if c["attributes"]["serialNumber"].upper().lstrip("0") == serial), None)
    if not cert:
        sys.exit(f"Apple Distribution certificate with serial {serial} not found in the account")

    # Ad-hoc profiles embed the device list, so recreate them each run to pick up newly registered
    # phones. App Store profiles have no devices and can be reused as long as the certificate matches.
    relationships = {
        "bundleId": {"data": {"type": "bundleIds", "id": bundle["id"]}},
        "certificates": {"data": [{"type": "certificates", "id": cert["id"]}]},
    }
    if ad_hoc:
        devices = call("GET", "/devices", **{"filter[platform]": "IOS", "filter[status]": "ENABLED", "limit": "200"})["data"]
        if not devices:
            sys.exit("No enabled iOS devices registered in the account; register the test device first")
        relationships["devices"] = {"data": [{"type": "devices", "id": d["id"]} for d in devices]}

    profile = None
    for p in call("GET", "/profiles", **{"filter[name]": name, "include": "certificates", "limit": "50"})["data"]:
        cert_ids = {c["id"] for c in p["relationships"]["certificates"].get("data", [])}
        # A profile made before the app ID could do notifications doesn't allow them.
        allows = contents(p).get("Entitlements", {})
        if not ad_hoc and p["attributes"]["profileState"] == "ACTIVE" and cert["id"] in cert_ids and "aps-environment" in allows:
            profile = p
        else:
            call("DELETE", f"/profiles/{p['id']}")  # stale, wrong certificate, no notifications, or an ad-hoc profile being refreshed
    if not profile:
        profile = call("POST", "/profiles", {
            "data": {
                "type": "profiles",
                "attributes": {"name": name, "profileType": profile_type},
                "relationships": relationships,
            }
        })["data"]

    content = base64.b64decode(profile["attributes"]["profileContent"])
    uuid = contents(profile)["UUID"]
    folder = os.path.expanduser("~/Library/MobileDevice/Provisioning Profiles")
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, f"{uuid}.mobileprovision"), "wb") as f:
        f.write(content)
    print(name)


if __name__ == "__main__":
    main()
