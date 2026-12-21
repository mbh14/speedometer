const fs = require('fs');
fs.writeFileSync('dashboard.js', 'export default ' + JSON.stringify(fs.readFileSync('dashboard.html','utf8')) + ';\n');
