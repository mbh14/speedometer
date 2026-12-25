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

## Google Maps navigation and ETA

**Maps** opens the destination picker. **Open Google Maps** hands the destination to Google Maps for directions and turn-by-turn guidance where available. This works without a Routes API key. On Android, start the floating overlay from Settings first if you want the speed readout over Maps.

**Show ETA** uses the latest accurate GPS position and refreshes the traffic-aware driving estimate once per minute while the dashboard is visible. It sends the current coordinates and entered destination to the configured ETA server, which forwards them to Google Maps. Estimates are held in memory for the active route and are hidden when there is no fresh GPS fix.

### Test in Expo Go on Wi-Fi

Save a [Maps Demo Key](https://developers.google.com/maps/demo-key) or an existing Routes API key as `GOOGLE_ROUTES_API_KEY` in the ignored `.env.local` file. On your own Wi-Fi, set `HOST` to the development PC's private IPv4 address and `SPEEDOMETER_ROUTE_ORIGINS` to `http://<PC-IP>:8787`, then run `node --env-file=.env.local routes-server.cjs`. Start Expo with `EXPO_PUBLIC_SPEEDOMETER_LAN_ETA_ORIGIN` set to that same origin. The LAN preview keeps its dashboard data under a separate WebView origin. Only the local endpoint address goes into the Expo bundle.

To enable dashboard ETA:

1. Enable Google Maps Platform Routes API and billing. Create a server-side key restricted to Routes API and to the server's outbound IP where supported. Configure Google Cloud quotas for your expected traffic.
2. Run `node routes-server.cjs` on Node.js 22 or newer. Set `GOOGLE_ROUTES_API_KEY` on the server and `SPEEDOMETER_ROUTE_ORIGINS` to a comma-separated list of allowed origins, including `https://speedometer.local` for the Android WebView and the web app's origin if applicable. The server listens on loopback port 8787 by default. Expose `/eta` through an HTTPS reverse proxy. The origin allowlist controls browser access and the server caps requests per process. Before public rollout, configure access and request limits at the hosting layer and publish the terms and privacy notices required by the [Google Routes API policies](https://developers.google.com/maps/documentation/routes/policies).
3. Set `SPEEDOMETER_ROUTES_ENDPOINT` to the public HTTPS URL ending in `/eta`. Run `node embed.cjs` before the Android build and `node build-web.cjs` for the web build. Preserve the existing `SPEEDOMETER_GOOGLE_CLIENT_ID` when building the web app with Sheets sync. Only the endpoint URL is embedded in the client builds.
