// Serves a production build (npm run build --output-path <dir>) like IIS does with public/web.config:
// static files, index.html for every other path (deep links), and /api forwarded to the API.
//
//   node serve-build.mjs <dist/browser folder> <port> <api base, e.g. http://localhost:5310>
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, normalize } from 'node:path';

const [, , root, port = '4300', api = 'http://localhost:5310'] = process.argv;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain',
};
const apiUrl = new URL(api);

createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    const upstream = httpRequest(
      { hostname: apiUrl.hostname, port: apiUrl.port, path: req.url, method: req.method, headers: { ...req.headers, host: apiUrl.host } },
      (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => res.writeHead(502).end());
    req.pipe(upstream);
    return;
  }
  const path = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[\\/])+/, '');
  let file = join(root, path);
  if (!file.startsWith(normalize(root)) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  const type = types[extname(file)] ?? 'application/octet-stream';
  // Hashed bundles are cached for a year; index.html never (as IIS serves them).
  const cache = /\.[0-9A-Z]{8}\.(js|css)$/i.test(file) || /-[0-9A-Z]{8}\.(js|css)$/i.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
  createReadStream(file).pipe(res);
}).listen(Number(port), () => console.log(`serving ${root} on http://localhost:${port}, /api → ${api}`));
