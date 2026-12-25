const fs = require('fs');
const dashboardSource = require('./dashboard-source.cjs');
fs.writeFileSync('dashboard.js', 'export default ' + JSON.stringify(dashboardSource()) + ';\n');
