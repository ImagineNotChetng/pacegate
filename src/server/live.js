// Server-sent events hub for the admin live feed.
export class LiveHub {
  constructor() {
    this.clients = new Set();
    this.timer = setInterval(() => { for (const res of this.clients) res.write(': ping\n\n'); }, 25_000);
    this.timer.unref();
  }
  attach(req, res, hello) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff',
    });
    res.write('retry: 3000\n\n');
    this.clients.add(res);
    this.write(res, 'hello', hello);
    const drop = () => this.clients.delete(res);
    req.on('close', drop); res.on('error', drop);
  }
  write(res, type, data) { res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); }
  broadcast(type, data) { for (const res of this.clients) { try { this.write(res, type, data); } catch { this.clients.delete(res); } } }
  close() { clearInterval(this.timer); for (const res of this.clients) { try { res.end(); } catch { /* gone */ } } this.clients.clear(); }
}
