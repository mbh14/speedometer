# Speedometer

<img src="assets/speedometer-icon.png" width="160" alt="Speedometer app icon" />

An Expo Android app featuring a classic analog speedometer, rolling odometer and Trip A/B meters, and adjustable instrument lighting.

## Open the web app

Use [Speedometer](https://mbh14.github.io/speedometer/) directly in your phone browser. Allow location permission for GPS tracking. You can add it to your home screen from your browser menu. Keep the screen open while tracking. Browser data is stored separately from the Expo app.

GitHub Pages serves `index.html` from `main` at `/` (repository root). After editing the dashboard, run `npm run build:web` and `node embed.cjs` before publishing.

## Run on your phone

1. Install Node.js and Expo Go (matching Expo SDK 58).
2. Run `npm ci`.
3. Run `npm start`.
4. Open the project in Expo Go on the same Wi-Fi network.
5. Allow foreground location access when starting GPS tracking.

## Features

- Live GPS speed and accuracy indicator, vehicle and walking modes.
- Adaptive scale with a continuous 10-second hold before decreasing, or a fixed custom top speed.
- Seven-segment speed readout with optional decimal digit.
- Rolling kilometer/mile distance meters, separate Trip A/B resets, and average speed.
- Day/night themes, adjustable display brightness, and custom LED colors.
- Red illuminated needle, startup needle and meter self-check, and a simulated driving demo.

Distance units affect the odometer and trip meters; speed and scale remain in km/h. The red distance wheel represents 0.1 km or 0.1 mile. Both trips accumulate while tracking; reset affects the selected trip only.

Keep the app open for GPS tracking. Demo mode adds simulated distance and time to the saved totals. Values are stored locally on the device and are not backed up or synced.

## Edit the dashboard

Edit `dashboard.html`, then run `node embed.cjs` to regenerate the embedded `dashboard.js`. The native wrapper is `App.js`.

## Build an APK

Run `npx eas-cli@latest build --platform android --profile preview` with an Expo account. The preview profile in `eas.json` produces an APK. A standalone APK has not yet been built or verified.

## Verification

The Android development bundle and focused checks of scale timing, meter rollover, trip calculations, demo speed curves, and lighting settings have passed during development. Final appearance and live GPS behavior need verification on a physical phone.
