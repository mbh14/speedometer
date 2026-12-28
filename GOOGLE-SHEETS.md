# Google Sheets sync setup

The browser build uses Google Identity Services with the Drive per-file scope.
Users choose a Google account when connecting. The same OAuth
client must be used for browser builds that should find the same private sheet.

1. In a Google Cloud project, enable the Google Drive API and Google Sheets API.
2. Configure Google Auth Platform and add your testing accounts if the app is in testing.
3. Create a Web application OAuth client with the authorized JavaScript origin
   `https://mbh14.github.io` (the origin has no repository path).
4. In PowerShell at the project root, set
   `$env:SPEEDOMETER_GOOGLE_CLIENT_ID = '<web OAuth client ID>'`
   and run `npm.cmd run build:web`.
5. Publish the generated web page and google-sheets-backup.js. Open Settings,
   expand Google Sheets sync, and verify automatic upload and download with a test account.

The web OAuth client ID is a public identifier. Do not add a client secret,
service account key, or access token to the repository. The app holds an access
token in memory and sends requests directly to Google. Each account gets a
private spreadsheet containing a revision history. Sync runs while the page is open and authorized. A conflicting change pauses sync until the user chooses the device or sheet version. Incoming updates wait for GPS and Demo to stop. The app keeps its working data on the device.


The embedded Android WebView uses separate local storage. Google sign-in there
requires a separate native OAuth flow, so the web backup controls are hidden in
Expo Go and in the standalone Android build.

## Persistent owner connection for GitHub Pages

Configure the Apps Script in hosting/sheets-sync/Code.gs with script properties
SPEEDOMETER_SYNC_SHEET_ID for the existing Speedometer Sync spreadsheet ID and
SPEEDOMETER_SYNC_CODE for a private, randomly generated access code. The code
must contain 32 to 128 letters, digits, hyphens or underscores. Use a separate
code from other Speedometer services. Deploy the Web app to run as the owner
with the approved access setting. The bridge checks the private code before
opening the spreadsheet and appends to the existing first-tab revision log.

Set SPEEDOMETER_SHEETS_SYNC_ENDPOINT to the deployed HTTPS Apps Script URL
when generating Pages. Keep the code in Script Properties. It is never a
build variable. Open Settings > Google Sheets sync on a trusted browser and
link it once using the private code. Clearing site data or choosing Disconnect
forgets the link. A newly linked browser with no saved local dashboard restores
the sheet on open. Conflicting local and sheet edits retain the existing
device-or-sheet choice. The browser syncs every 20 seconds while open and
applies incoming data when GPS and Demo are stopped.

The snapshot includes all persisted web dashboard settings and trip data.
Session state, access codes, GPS positions, destinations, and Android-only
recordings do not belong to the snapshot.
