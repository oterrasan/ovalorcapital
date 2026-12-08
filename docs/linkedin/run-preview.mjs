import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import handler from '../../api/linkedin-editorial.js';

const port = Number(process.env.OVC_LINKEDIN_PREVIEW_PORT ?? '4173');
const key = randomBytes(32).toString('hex');
const maxBody = 3 * 1024 * 1024;
const files = new Map([
  ['/admin/linkedin/', ['index.html', 'text/html; charset=utf-8']],
  ['/admin/linkedin/editor.js', ['editor.js', 'text/javascript; charset=utf-8']]
]);

// The local preview must never send a real post, even if run with deployment variables.
process.env.OVC_LINKEDIN_ADMIN_KEY = key;
process.env.OVC_LINKEDIN_LIVE = 'false';

function respond(res, code, payload) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

const server = createServer(async (req, res) => {
  try {
    const path = req.url;
    if (req.method === 'GET' && files.has(path)) {
      const [file, contentType] = files.get(path);
      const content = await readFile(new URL('../../public/admin/linkedin/' + file, import.meta.url));
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      res.end(content);
      return;
    }
    if (path !== '/api/linkedin-editorial') {
      respond(res, 404, { error: 'Página indisponível.' });
      return;
    }
    if (req.method !== 'POST') {
      respond(res, 405, { error: 'Método indisponível.' });
      return;
    }

    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxBody) {
        respond(res, 413, { error: 'O conteúdo ultrapassa o limite da prévia.' });
        return;
      }
      chunks.push(chunk);
    }

    try {
      req.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      respond(res, 400, { error: 'Conteúdo inválido.' });
      return;
    }
    res.status = code => { res.statusCode = code; return res; };
    res.json = payload => respond(res, res.statusCode, payload);
    await handler(req, res);
  } catch {
    if (!res.headersSent) respond(res, 500, { error: 'A prévia ficou indisponível.' });
  }
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Prévia local: http://127.0.0.1:${server.address().port}/admin/linkedin/\nChave da prévia local: ${key}\n`);
});
