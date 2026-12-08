import { handleApiRequest } from '../addon/http.js';

export default async function handler(req, res) {
  try {
    const handled = await handleApiRequest(req, res);
    if (!handled) {
      res.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: 'Not found' }));
    }
  } catch (error) {
    console.error(error?.name || 'Error');
    if (!res.headersSent) {
      res.writeHead(500, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      });
    }
    if (!res.writableEnded) {
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ error: 'Internal server error' }));
    }
  }
}
