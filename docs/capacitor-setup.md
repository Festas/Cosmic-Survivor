# Capacitor wrapper setup

The browser game remains a static site: build it into `dist/`, then point Capacitor
at that directory. The repository does not need a Capacitor runtime dependency to
serve or build the web game.

## Configuration

Add a `capacitor.config.json` file in the native wrapper project:

```json
{
  "appId": "com.festasbuilds.cosmicsurvivor",
  "appName": "Cosmic Survivor",
  "webDir": "dist"
}
```

Keep the `appId` stable after publishing; changing it creates a different app
identity in both stores. `webDir` is relative to the Capacitor project root and
must point to the output of this repository's production build.

## Checklist

1. Install the Capacitor CLI/core and only the native platform packages you need
   in the wrapper project. Add Android and/or iOS platform projects there.
2. From the game repository, install its existing development dependency and build:

   ```sh
   npm install --include=dev --no-package-lock
   npm run build
   ```

3. Ensure the wrapper can access the generated `dist/` directory, then run
   `npx cap sync` from the wrapper project. Rebuild the web assets and sync again
   after every web release.
4. Open the generated native project with Android Studio or Xcode, configure
   signing and store metadata, and test on real devices, including offline launch.
5. Verify the app identifier, icons, splash assets, privacy disclosures, external
   links, and platform-specific permission strings before submitting.

The production build includes the bundled JavaScript, minified CSS, manifest,
assets, and a service worker with a content-derived cache version. The development
billing mock is compiled out; it is not a native store implementation.

## Billing / RevenueCat

The current web billing boundary is intentionally unavailable for purchases and
restore. Do not grant paid items based on a client-only result or enable the
development mock in a release.

If adding RevenueCat, integrate its supported SDK in the native wrapper, configure
matching products and entitlements in RevenueCat and each app store, and map store
product identifiers to the game's internal product IDs. Treat RevenueCat's
server-verified entitlement state as authoritative; validate webhook events on a
trusted backend and make purchase/restore grants idempotent. Exercise purchase,
pending, cancellation, restore, and account-transfer flows with StoreKit sandbox
and Google Play license testers. The RevenueCat SDK and any native plugins belong
to the wrapper's native dependency set; they are not required by the static web
build.
