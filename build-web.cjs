const fs = require('fs');
const dashboardSource = require('./dashboard-source.cjs');
const clientId = process.env.SPEEDOMETER_GOOGLE_CLIENT_ID || "";
const relayEndpoint = process.env.SPEEDOMETER_LIVE_RELAY_ENDPOINT || '';
if (relayEndpoint && !/^https:\/\/[A-Za-z0-9.\-]+(?::\d+)?(?:\/[A-Za-z0-9_./-]*)?$/.test(relayEndpoint)) throw Error('Invalid live relay URL');
const sheetsEndpoint = process.env.SPEEDOMETER_SHEETS_SYNC_ENDPOINT || "";
if (sheetsEndpoint && !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(sheetsEndpoint)) {
  throw Error("Invalid Speedometer Sheets Apps Script URL");
}
if (clientId && !/^[a-zA-Z0-9.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw Error("Invalid Google Web OAuth client ID");
const browserScript = '<script src="./browser-features.js?v=4"></script>';
const html = dashboardSource().replace(/<script>\s*\/\/ The native WebView injects its own GPS bridge\.[\s\S]*?<\/script>\n/, '').replace('<title>Analog Speedometer &amp; Odometer</title>', '<title>Speedometer</title>\n  <meta name="theme-color" content="#070909" />\n  <link rel="icon" type="image/png" href="./assets/speedometer-favicon.png" />\n  <link rel="apple-touch-icon" href="./assets/speedometer-icon.png" />\n  <link rel="manifest" href="./manifest.webmanifest" />');
fs.writeFileSync(process.env.SPEEDOMETER_INCLUDE_SAVED_STOPS === '1' ? 'index.local.html' : 'index.html', html
  .replace('</head>', '<meta name="speedometer-google-client-id" content="' + clientId + '" />\n<meta name="speedometer-sheets-sync-endpoint" content="' + sheetsEndpoint + '" />\n<meta name="speedometer-live-relay" content="' + relayEndpoint + '" />\n' + browserScript + '\n</head>')
  .replace('</body>', '  <script defer src="./google-sheets-backup.js?v=5"></script>\n</body>'));
fs.writeFileSync('.nojekyll', '');
fs.writeFileSync('manifest.webmanifest', JSON.stringify({name:'Speedometer',short_name:'Speedometer',id:'./',start_url:'./',scope:'./',display:'standalone',background_color:'#070909',theme_color:'#070909',icons:[{src:'./assets/speedometer-icon.png',sizes:'1024x1024',type:'image/png',purpose:'any'}]},null,2)+'\n');
console.log('GitHub Pages web app generated at index.html');
