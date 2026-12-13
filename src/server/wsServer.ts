// Standalone Node.js WebSocket multiplayer server for Infinifrag Web
// Run: npm run server -- [--teamdeathmatch | --capturetheflag | --buildanywhere] [--port 8080]
import { WebSocketServer, WebSocket } from 'ws';
import type { GameMode } from '../shared/protocol.ts';
import {
  MODE_BUILDANYWHERE,
  MODE_CAPTURETHEFLAG,
  MODE_DEATHMATCH,
  MODE_TEAMDEATHMATCH,
} from '../shared/protocol.ts';
import { IFGameServer } from './gameServer.ts';

const args = process.argv.slice(2);
let mode: GameMode = MODE_DEATHMATCH;
let port = 8080;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--teamdeathmatch') mode = MODE_TEAMDEATHMATCH;
  else if (args[i] === '--capturetheflag') mode = MODE_CAPTURETHEFLAG;
  else if (args[i] === '--buildanywhere') mode = MODE_BUILDANYWHERE;
  else if (args[i] === '--port' && args[i + 1]) {
    port = parseInt(args[i + 1], 10) || 8080;
    i++;
  }
}

const modeNames: Record<GameMode, string> = {
  [MODE_DEATHMATCH]: 'Deathmatch',
  [MODE_TEAMDEATHMATCH]: 'Team Deathmatch',
  [MODE_CAPTURETHEFLAG]: 'Capture the Flag',
  [MODE_BUILDANYWHERE]: 'Build Anywhere',
};

const gameServer = new IFGameServer(mode);
const wss = new WebSocketServer({ port });

console.log(`Infinifrag WebSocket Server listening on ws://0.0.0.0:${port}`);
console.log(`Mode: ${modeNames[mode]}`);

wss.on('connection', (ws: WebSocket, req) => {
  const ip = req.socket.remoteAddress || '';
  const isAdmin = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

  const id = gameServer.addClient(
    (data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    },
    isAdmin,
    () => ws.close()
  );

  console.log(`Connection: ID=${id} IP=${ip} admin=${isAdmin}`);

  ws.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
    const bytes =
      raw instanceof Buffer
        ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
        : Array.isArray(raw)
        ? new Uint8Array(Buffer.concat(raw))
        : new Uint8Array(raw);
    gameServer.onClientData(id, bytes);
  });

  ws.on('close', () => {
    console.log(`Disconnected: ID=${id}`);
    gameServer.onClientDisconnect(id, false);
  });

  ws.on('error', () => {
    gameServer.onClientDisconnect(id, false);
  });
});
