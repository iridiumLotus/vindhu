# Releasing Vindhu

## App identity

| | Android | iOS |
|---|---|---|
| Store name | Vindhu | Vindhu |
| ID | `org.vindhu.app` | `org.vindhu.app` |
| Signing | Play App Signing + upload key | Automatic, via App Store Connect API key |

## Android

**Play App Signing** holds the real app-signing key. We only keep an **upload key**, which proves an upload came from us. If it's ever lost, Google can reset it (Play Console → Setup → App signing).

The upload keystore and its passwords live **outside the repo**, in `../vindhu-signing/` next to this checkout:

- `vindhu-upload.jks`: the upload keystore (alias `vindhu-upload`)
- `keystore.properties`: its passwords

Back both up to a password manager. Never commit them.

Local signed bundle (Gradle finds `../vindhu-signing/keystore.properties` automatically):

```bash
cd android && VINDHU_API_URL=https://<your-api> ./gradlew bundleRelease
# -> android/app/build/outputs/bundle/release/app-release.aab
```

**Notifications** need the app's Firebase settings: `google-services.json` from the Firebase project, also kept outside the repo in `../vindhu-signing/` (or point `VINDHU_FIREBASE_JSON` at it). They aren't secret, but they belong to one server's project. A build without them works and just doesn't offer notifications, and says so while building.

On manual runs (Actions → android → Run workflow; never on pushes or pull requests), CI builds a signed bundle once these GitHub **secrets** exist (repo → Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `VINDHU_UPLOAD_KEYSTORE_B64` | base64 of `vindhu-upload.jks` |
| `VINDHU_UPLOAD_STORE_PASSWORD` | `storePassword` from `keystore.properties` |
| `VINDHU_UPLOAD_KEY_ALIAS` | `vindhu-upload` |
| `VINDHU_UPLOAD_KEY_PASSWORD` | `keyPassword` from `keystore.properties` |
| `VINDHU_FIREBASE_JSON_B64` | base64 of `google-services.json`; without it the bundle has no notifications, and the run says so |

Set them from the files, so the values never appear on screen:

```bash
cd ../vindhu-signing
base64 -w0 vindhu-upload.jks | gh secret set VINDHU_UPLOAD_KEYSTORE_B64 -R iridiumLotus/vindhu
grep storePassword keystore.properties | cut -d= -f2- | gh secret set VINDHU_UPLOAD_STORE_PASSWORD -R iridiumLotus/vindhu
grep keyPassword keystore.properties | cut -d= -f2- | gh secret set VINDHU_UPLOAD_KEY_PASSWORD -R iridiumLotus/vindhu
gh secret set VINDHU_UPLOAD_KEY_ALIAS -R iridiumLotus/vindhu --body vindhu-upload
```

## iOS

CI signs App Store builds with **our own Apple Distribution certificate**, and a script finds or creates the App Store provisioning profile through an App Store Connect API key (`.github/scripts/asc_profile.py`). The key has the **App Manager** role on purpose: Apple's cloud signing would need an Admin key, which could also manage users and delete apps.

The certificate's private key and files live **outside the repo**, in `../vindhu-signing/ios/`:

- `dist.key`: private key (made with openssl)
- `distribution.cer` / `distribution.pem`: the Apple Distribution certificate (expires 2027-11-30)
- `distribution.p12` + `p12.password`: both of the above, password-protected, for CI

Back them up to a password manager with the Android upload key.

The app ID needs the **Push Notifications** capability (developer.apple.com → Identifiers). The script stops with a message when it's missing, and makes a new profile when the old one doesn't allow notifications.

### One-time setup

1. **API key:** App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → **+**. Name "Vindhu CI", role **App Manager**. Download the `.p8` (only once) and note the **Key ID** and **Issuer ID**.
2. **Certificate:**

```bash
cd ../vindhu-signing/ios
openssl genrsa -out dist.key 2048
openssl req -new -key dist.key -out Vindhu_Distribution.certSigningRequest -subj "/CN=Vindhu Distribution/C=<COUNTRY>"
```

   developer.apple.com → Certificates → **+** → **Apple Distribution** → upload the `.certSigningRequest` → download the `.cer` as `distribution.cer`. Then:

```bash
openssl x509 -inform DER -in distribution.cer -out distribution.pem
openssl rand -hex 20 | tr -d '\r\n' > p12.password   # no trailing newline or CR (Windows openssl adds one)
openssl pkcs12 -export -inkey dist.key -in distribution.pem -name "Vindhu Apple Distribution" \
  -out distribution.p12 -passout file:p12.password -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1
```

3. **GitHub** (values come from files, so they never appear on screen):

```bash
base64 -w0 AuthKey_XXXXXXXXXX.p8 | gh secret set ASC_KEY_P8_B64 -R iridiumLotus/vindhu
gh secret set ASC_KEY_ID -R iridiumLotus/vindhu --body <KEY_ID>
gh secret set ASC_ISSUER_ID -R iridiumLotus/vindhu --body <ISSUER_ID>
base64 -w0 distribution.p12 | gh secret set IOS_DIST_P12_B64 -R iridiumLotus/vindhu
gh secret set IOS_DIST_P12_PASSWORD -R iridiumLotus/vindhu < p12.password
gh variable set APPLE_TEAM_ID -R <owner>/<repo> --body <TEAM_ID>
```

   Then delete the `.p8` from Downloads.

When the certificate nears expiry, repeat step 2 and the two `IOS_DIST_P12_*` secrets.

- **Manual runs** (Actions → ios → Run workflow) build a signed `.ipa` (artifact `vindhu-ios-appstore`). Pushes only build for the simulator, and so do manual runs on a branch other than `main` unless **testflight** or **adhoc** is ticked. The archive is signed by hand (`ios/ci-signing.yml`): with automatic signing, every run would leave another development certificate in the account until it is full.
- **Actions → ios → Run workflow** with **testflight** ticked uploads that build to TestFlight.

## Both platforms

Set the production API URL once the server is deployed:

```bash
gh variable set VINDHU_API_URL -R iridiumLotus/vindhu --body https://<your-api>
```
