# ToskLight Remote for Android

Install the [signed Android APK](https://tosklight.de/downloads/#android) on Android 10 or later. Open the APK and approve installation from the browser or file manager if prompted. For updates, install the new APK over the previous release to keep the pairing and saved patch.

Join the same trusted lighting network as Control. On the desk, open **Show → Connect Remote → Pair Remote**. Name the phone and scan the code, or use **Choose QR image**. Check **Settings** for the paired desk and show. Use matching releases for configured playback buttons and faders.

The phone discovers desks via DNS-SD (`_tosklight._tcp`) and reconnects to the saved endpoint as soon as it returns to the foreground. Pairing pins the desk certificate. The saved token is encrypted using Android Keystore. Actions are never replayed after reconnecting. Revoke a lost phone in Control.

On **Command** and **Focus**, step with **Prev** and **Next**, then tap **All** to restore the full selection in order. **Highlight** stays on if you were using it.

**Patch** and **DIP calculator** are available under Settings or on the pairing screen. Use **Save offline** or open an exported `.show` before leaving the network. The saved copy stays on this device until replaced or deleted, even after revocation.

The app identifier is `de.tosklight.remote`. If you installed an earlier test build under a different identifier, pair the new app and save your offline patch again. Revoke the old pairing in Control.

## Development

Use JDK 17 and set `ANDROID_HOME` to an Android SDK containing platform 36 and build tools 35.0.0 and 36.0.0. From the repository root run `bash apps/android-remote/build.sh`. This runs release unit tests, lint and the unsigned release build with the pinned Gradle wrapper. Android Studio can also open this directory.

Release CI sets `LIGHT_RELEASE_VERSION` to the desk version. A separate main-only job in the `android-release` environment signs the unsigned APK using `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`. The signing script checks alignment, certificate fingerprint, package, version and launcher before publication. Keep the same signing identity for updates. Never commit signing material.
