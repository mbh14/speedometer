const fs = require('node:fs');

module.exports = function dashboardSource() {
  const html = fs.readFileSync('dashboard.html', 'utf8');
  const configured = process.env.SPEEDOMETER_ROUTES_ENDPOINT;
  if (!configured) return html;
  const endpoint = new URL(configured);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) {
    throw new Error('SPEEDOMETER_ROUTES_ENDPOINT must be an HTTPS URL without credentials or a fragment');
  }
  const content = endpoint.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return html.replace('</head>', '<meta name="speedometer-routes-endpoint" content="' + content + '" />\n</head>');
};
