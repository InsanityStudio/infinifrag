// WebSocket-to-TCP bridge so the web client can connect directly to the original Windows server.exe (port 1337)
// Run: npm run proxy -- [--port 8081] [--target 127.0.0.1:1337]
import net from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';

const args = process.argv.slice(2);
let wsPort = 8081;
let targetHost = '127.0.0.1';
let targetPort = 1337;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port' && args[i + 1]) {
    wsPort = parseInt(args[i + 1], 10) || 8081;
    i++;
  } else if (args[i] === '--target' && args[i + 1]) {
    const [h, p] = args[i + 1].split(':');
    if (h) targetHost = h;
    if (p) targetPort = parseInt(p, 10) || 1337;
    i++;
  }
}

const wss = new WebSocketServer({ port: wsPort });
console.log(
  `Infinifrag WS-to-TCP Proxy listening on ws://0.0.0.0:${wsPort} -> tcp://${targetHost}:${targetPort}`
);

wss.on('connection', (ws: WebSocket, req) => {
  const clientIp = req.socket.remoteAddress || 'unknown';
  console.log(`[Proxy] WS client connected from ${clientIp}, dialing ${targetHost}:${targetPort}...`);

  const tcp = net.createConnection({ host: targetHost, port: targetPort }, () => {
    tcp.setNoDelay(true);
    console.log(`[Proxy] TCP connected to ${targetHost}:${targetPort}`);
  });

  ws.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
    const buf = Buffer.isBuffer(raw)
      ? raw
      : Array.isArray(raw)
      ? Buffer.concat(raw)
      : Buffer.from(new Uint8Array(raw));
    if (!tcp.destroyed) {
      tcp.write(buf);
    }
  });

  tcp.on('data', (chunk: Buffer) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(chunk);
    }
  });

  tcp.on('close', () => {
    console.log('[Proxy] TCP closed');
    if (ws.readyState === WebSocket.OPEN) ws.close();
  });

  tcp.on('error', (err) => {
    console.error('[Proxy] TCP error:', err.message);
    if (ws.readyState === WebSocket.OPEN) ws.close(1011, err.message);
  });

  ws.on('close', () => {
    console.log('[Proxy] WS closed');
    if (!tcp.destroyed) tcp.end();
  });

  ws.on('error', () => {
    if (!tcp.destroyed) tcp.destroy();
  });
});
