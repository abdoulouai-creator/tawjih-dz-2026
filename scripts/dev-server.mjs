import http from 'node:http';
import worker from '../src/worker.js';

const PORT = Number(process.env.PORT || 8787);
const env = {
  ALLOWED_ORIGINS: `http://localhost:${PORT},https://jolly-grass-f0e7.abdoulouai.workers.dev`,
  API_RATE_LIMIT: '120',
  WEB_RATE_LIMIT: '300'
};

const server = http.createServer(async (req, res) => {
  try {
    const url = `http://localhost:${PORT}${req.url || '/'}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    }
    const request = new Request(url, { method: req.method, headers });
    const response = await worker.fetch(request, env);
    const resHeaders = {};
    response.headers.forEach((val, key) => {
      resHeaders[key] = val;
    });
    res.writeHead(response.status, resHeaders);
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(String(err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Tawjih DZ v2 local server listening on http://localhost:${PORT}`);
});
