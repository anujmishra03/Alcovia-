
'use strict';

const http = require('node:http');
const { runTool, tools, reset } = require('./service');

const port = Number(process.env.PORT || 3000);

const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');

  let sent = false;

  const send = (status, body) => {
    if (sent) return;

    sent = true;
    res.writeHead(status);
    res.end(JSON.stringify(body));
  };

  if (req.method === 'GET' && req.url === '/tools') {
    return send(200, { tools });
  }

  if (req.method === 'POST' && req.url === '/reset') {
    try {
      reset();
      return send(200, { ok: true, data: { reset: true } });
    } catch {
      return send(500, {
        ok: false,
        error: {
          code: 'invalid_request',
          message: 'Could not reset the dataset.'
        }
      });
    }
  }

  const match =
    req.method === 'POST' &&
    /^\/tools\/([a-z_]+)$/.exec(req.url || '');

  if (!match) {
    return send(404, {
      ok: false,
      error: {
        code: 'not_found',
        message: 'Endpoint not found.'
      }
    });
  }

  let body = '';
  let tooLarge = false;

  req.on('data', (chunk) => {
    if (tooLarge) return;

    body += chunk;

    if (Buffer.byteLength(body) > 1024 * 1024) {
      tooLarge = true;

      send(413, {
        ok: false,
        error: {
          code: 'invalid_request',
          message: 'Request body is too large.'
        }
      });

      req.destroy();
    }
  });

  req.on('end', () => {
    if (tooLarge || sent) return;

    let input;

    try {
      input = JSON.parse(body);
    } catch {
      return send(400, {
        ok: false,
        error: {
          code: 'invalid_request',
          message: 'Request body must contain valid JSON.'
        }
      });
    }

    try {
      return send(200, {
        ok: true,
        data: runTool(match[1], input)
      });
    } catch (error) {
      const known = [
        'forbidden',
        'not_found',
        'invalid_request',
        'needs_clarification'
      ].includes(error && error.code);

      const code = known ? error.code : 'invalid_request';

      const status =
        code === 'forbidden' ? 403 :
        code === 'not_found' ? 404 :
        400;

      const message = known
        ? (error.message || 'Request could not be completed.')
        : 'Request could not be completed.';

      return send(status, {
        ok: false,
        error: { code, message }
      });
    }
  });

  req.on('error', () => {
    if (!sent) {
      send(400, {
        ok: false,
        error: {
          code: 'invalid_request',
          message: 'Request could not be read.'
        }
      });
    }
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Alcovia tools listening on port ${port}`);
});
