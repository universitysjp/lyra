const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const appRoot = app.isPackaged
  ? path.join(process.resourcesPath, 'app')
  : path.resolve(__dirname, '../../renderer/dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function proxyApi(request, response) {
  // Resolve per request: the local-backend launcher can switch this at runtime.
  const gateway = new URL(process.env.LYRA_GATEWAY_URL ?? 'http://localhost:5000');
  const client = gateway.protocol === 'https:' ? require('node:https') : http;
  const upstream = client.request(
    {
      hostname: gateway.hostname,
      port: gateway.port || (gateway.protocol === 'https:' ? 443 : 80),
      path: request.url,
      method: request.method,
      headers: { ...request.headers, host: gateway.host },
    },
    (upstreamResponse) => {
      response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
      upstreamResponse.pipe(response);
    },
  );

  upstream.on('error', () => {
    response.writeHead(502, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ title: 'Gateway unavailable', status: 502 }));
  });

  request.pipe(upstream);
}

function serveStatic(request, response) {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  let pathname = decodeURIComponent(url.pathname);

  if (pathname === '/') {
    pathname = '/index.html';
  }

  const filePath = path.join(appRoot, pathname);
  if (!filePath.startsWith(`${appRoot}${path.sep}`)) {
    response.writeHead(403).end();
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const type = MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': type });
    fs.createReadStream(filePath).pipe(response);
    return;
  }

  // SPA route fallback.
  const index = path.join(appRoot, 'index.html');
  if (fs.existsSync(index)) {
    response.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
    fs.createReadStream(index).pipe(response);
    return;
  }

  response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(
    'The renderer is not built. Run "bun run build:renderer" in clients/lyra-desktop first.',
  );
}

function createAppServer() {
  const server = http.createServer((request, response) => {
    if ((request.url ?? '').startsWith('/api/')) {
      proxyApi(request, response);
      return;
    }

    serveStatic(request, response);
  });

  // A stable origin keeps localStorage (sessions) across app launches. A random port would
  // change the origin every time and sign the user out.
  const port = Number(process.env.LYRA_APP_PORT ?? 47821);

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

module.exports = { createAppServer };
