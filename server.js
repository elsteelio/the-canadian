const http = require('http');
const fs = require('fs');
const path = require('path');
const page = path.join(__dirname, 'index.html');
const port = process.env.PORT || 3000;
http.createServer((req, res) => {
  if (req.url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  fs.readFile(page, (err, data) => {
    if (err) { res.writeHead(500); return res.end('Page missing'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(port, '0.0.0.0', () => console.log('Listening on ' + port));
