const fs = require('fs');
const html = fs.readFileSync('dashboard.html', 'utf8').replace('<title>Analog Speedometer &amp; Odometer</title>', '<title>Speedometer</title>\n  <meta name="theme-color" content="#070909" />\n  <link rel="icon" type="image/png" href="./assets/speedometer-favicon.png" />\n  <link rel="apple-touch-icon" href="./assets/speedometer-icon.png" />\n  <link rel="manifest" href="./manifest.webmanifest" />');
fs.writeFileSync('index.html', html);
fs.writeFileSync('.nojekyll', '');
fs.writeFileSync('manifest.webmanifest', JSON.stringify({name:'Speedometer',short_name:'Speedometer',id:'./',start_url:'./',scope:'./',display:'standalone',background_color:'#070909',theme_color:'#070909',icons:[{src:'./assets/speedometer-icon.png',sizes:'1024x1024',type:'image/png',purpose:'any'}]},null,2)+'\n');
console.log('GitHub Pages web app generated at index.html');
