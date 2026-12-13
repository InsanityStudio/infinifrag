// Unified binary transport: PeerJS WebRTC P2P (auto-host / auto-join), WebSocket, and Local offline
import Peer, { DataConnection } from 'peerjs';
import { IFGameServer } from '../server/gameServer.ts';
import {
  GameMode,
  MODE_BUILDANYWHERE,
  MODE_CAPTURETHEFLAG,
  MODE_DEATHMATCH,
  MODE_TEAMDEATHMATCH,
} from '../shared/protocol.ts';

export interface IFTransport {
  send(data: Uint8Array): void;
  close(): void;
  onData: ((data: Uint8Array) => void) | null;
  onClose: ((reason?: string) => void) | null;
  onStatus?: ((status: string) => void) | null;
}

const MODE_HOST_IDS: Record<GameMode, string> = {
  [MODE_DEATHMATCH]: 'ifrag-v1-host-deathmatch',
  [MODE_TEAMDEATHMATCH]: 'ifrag-v1-host-teamdeathmatch',
  [MODE_CAPTURETHEFLAG]: 'ifrag-v1-host-capturetheflag',
  [MODE_BUILDANYWHERE]: 'ifrag-v1-host-buildanywhere',
};

const MODE_LABELS: Record<GameMode, string> = {
  [MODE_DEATHMATCH]: 'Deathmatch',
  [MODE_TEAMDEATHMATCH]: 'Team Deathmatch',
  [MODE_CAPTURETHEFLAG]: 'Capture the Flag',
  [MODE_BUILDANYWHERE]: 'Build Anywhere',
};

function toUint8Array(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

/**
 * Automatic Host/Join P2P Transport over WebRTC (PeerJS):
 * - Tries to claim the deterministic host ID for the selected game mode.
 * - If free: starts an in-browser IFGameServer and accepts incoming WebRTC peers.
 * - If taken: connects as a client to the existing host peer.
 */
export class P2PModeTransport implements IFTransport {
  onData: ((data: Uint8Array) => void) | null = null;
  onClose: ((reason?: string) => void) | null = null;
  onStatus: ((status: string) => void) | null = null;

  private closed = false;
  private role: 'pending' | 'host' | 'client' = 'pending';
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private server: IFGameServer | null = null;
  private localClientId = -1;
  private remoteConns = new Set<DataConnection>();
  private queue: Uint8Array[] = [];
  private connectTimer: number | null = null;

  constructor(private mode: GameMode) {
    this.tryBecomeHost();
  }

  private emitStatus(msg: string): void {
    this.onStatus?.(msg);
  }

  private tryBecomeHost(): void {
    const hostId = MODE_HOST_IDS[this.mode];
    const label = MODE_LABELS[this.mode];
    this.emitStatus(`SConnecting to ${label} server...`);

    const peer = new Peer(hostId);
    this.peer = peer;

    peer.on('open', () => {
      if (this.closed) {
        peer.destroy();
        return;
      }
      this.role = 'host';
      this.server = new IFGameServer(this.mode);
      this.localClientId = this.server.addClient(
        (data) => {
          if (!this.closed) {
            queueMicrotask(() => {
              if (!this.closed) this.onData?.(data);
            });
          }
        },
        true,
        () => this.close()
      );

      this.emitStatus(`BYou are hosting ${label}! Others can now join.`);

      // Flush queued outgoing packets (e.g. MSG_LOGIN) into our local server
      for (const pkt of this.queue) {
        this.server.onClientData(this.localClientId, pkt);
      }
      this.queue = [];

      // Accept incoming WebRTC players
      peer.on('connection', (conn: DataConnection) => {
        if (this.closed || !this.server) {
          conn.close();
          return;
        }
        this.remoteConns.add(conn);
        let remoteId = -1;

        const register = () => {
          if (remoteId !== -1 || !this.server) return;
          remoteId = this.server.addClient(
            (data) => {
              if (conn.open) {
                conn.send(data);
              }
            },
            false,
            () => conn.close()
          );
        };

        if (conn.open) register();
        conn.on('open', register);

        conn.on('data', (raw) => {
          register();
          if (!this.server || remoteId === -1) return;
          const bytes = toUint8Array(raw);
          if (bytes) {
            this.server.onClientData(remoteId, bytes);
          }
        });

        const drop = () => {
          this.remoteConns.delete(conn);
          if (this.server && remoteId !== -1) {
            const id = remoteId;
            remoteId = -1;
            this.server.onClientDisconnect(id, false);
          }
        };

        conn.on('close', drop);
        conn.on('error', drop);
      });
    });

    peer.on('error', (err) => {
      if (this.closed) return;
      if (err.type === 'unavailable-id') {
        // Someone else is already hosting this mode — join them!
        peer.destroy();
        this.peer = null;
        this.joinExistingHost();
      } else {
        this.emitStatus(`SSignaling error (${err.type}). Falling back to offline solo.`);
        peer.destroy();
        this.peer = null;
        this.fallbackToLocal();
      }
    });
  }

  private joinExistingHost(): void {
    const hostId = MODE_HOST_IDS[this.mode];
    const label = MODE_LABELS[this.mode];
    this.emitStatus(`BFound active ${label} server — joining...`);

    const clientPeer = new Peer();
    this.peer = clientPeer;

    clientPeer.on('open', () => {
      if (this.closed) {
        clientPeer.destroy();
        return;
      }

      const conn = clientPeer.connect(hostId, { reliable: true });
      this.hostConn = conn;

      // Guard against stale host peer IDs that never answer
      this.connectTimer = window.setTimeout(() => {
        if (!this.closed && this.role === 'pending') {
          this.emitStatus('SHost did not respond. Re-select the mode to retry.');
          this.close();
        }
      }, 10000);

      conn.on('open', () => {
        if (this.connectTimer !== null) {
          clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
        if (this.closed) {
          conn.close();
          return;
        }
        this.role = 'client';
        this.emitStatus(`BJoined ${label} server!`);
        for (const pkt of this.queue) {
          conn.send(pkt);
        }
        this.queue = [];
      });

      conn.on('data', (raw) => {
        if (this.closed) return;
        const bytes = toUint8Array(raw);
        if (bytes) {
          this.onData?.(bytes);
        }
      });

      conn.on('close', () => {
        if (!this.closed) {
          this.closed = true;
          this.onClose?.('Host disconnected. Click the mode again to host or rejoin.');
        }
      });

      conn.on('error', () => {
        if (!this.closed) {
          this.closed = true;
          this.onClose?.('Lost connection to host.');
        }
      });
    });

    clientPeer.on('error', (err) => {
      if (this.closed) return;
      if (err.type === 'peer-unavailable') {
        // Host just left right as we tried to join — claim host!
        clientPeer.destroy();
        this.peer = null;
        this.tryBecomeHost();
      } else {
        this.closed = true;
        this.onClose?.(`Connection error: ${err.type}`);
      }
    });
  }

  private fallbackToLocal(): void {
    this.role = 'host';
    this.server = new IFGameServer(this.mode);
    this.localClientId = this.server.addClient(
      (data) => {
        if (!this.closed) {
          queueMicrotask(() => {
            if (!this.closed) this.onData?.(data);
          });
        }
      },
      true,
      () => this.close()
    );
    for (const pkt of this.queue) {
      this.server.onClientData(this.localClientId, pkt);
    }
    this.queue = [];
  }

  send(data: Uint8Array): void {
    if (this.closed) return;
    const copy = data.slice();
    if (this.role === 'host' && this.server) {
      queueMicrotask(() => {
        if (!this.closed && this.server) {
          this.server.onClientData(this.localClientId, copy);
        }
      });
    } else if (this.role === 'client' && this.hostConn?.open) {
      this.hostConn.send(copy);
    } else {
      this.queue.push(copy);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.server && this.localClientId !== -1) {
      this.server.onClientDisconnect(this.localClientId, true);
    }
    for (const c of this.remoteConns) {
      try {
        c.close();
      } catch {
        // ignore
      }
    }
    this.remoteConns.clear();
    try {
      this.hostConn?.close();
    } catch {
      // ignore
    }
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.onClose?.('Left server.');
  }
}

export class WebSocketTransport implements IFTransport {
  private ws: WebSocket;
  private queue: Uint8Array[] = [];
  onData: ((data: Uint8Array) => void) | null = null;
  onClose: ((reason?: string) => void) | null = null;
  onStatus: ((status: string) => void) | null = null;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.binaryType = 'arraybuffer';

    this.ws.addEventListener('open', () => {
      for (const msg of this.queue) {
        this.ws.send(msg);
      }
      this.queue = [];
    });

    this.ws.addEventListener('message', (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        this.onData?.(new Uint8Array(ev.data));
      }
    });

    this.ws.addEventListener('close', (ev) => {
      this.onClose?.(ev.reason || 'Disconnected from server');
    });

    this.ws.addEventListener('error', () => {
      this.onClose?.('Connection failed');
    });
  }

  send(data: Uint8Array): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(data);
    } else if (this.ws.readyState === WebSocket.CONNECTING) {
      this.queue.push(data);
    }
  }

  close(): void {
    this.ws.close();
  }
}

export class LocalTransport implements IFTransport {
  private server: IFGameServer;
  private clientId: number;
  private closed = false;
  onData: ((data: Uint8Array) => void) | null = null;
  onClose: ((reason?: string) => void) | null = null;
  onStatus: ((status: string) => void) | null = null;

  constructor(mode: GameMode) {
    this.server = new IFGameServer(mode);
    this.clientId = this.server.addClient(
      (data) => {
        if (!this.closed) {
          queueMicrotask(() => {
            if (!this.closed) this.onData?.(data);
          });
        }
      },
      true,
      () => this.close()
    );
  }

  send(data: Uint8Array): void {
    if (this.closed) return;
    const copy = data.slice();
    queueMicrotask(() => {
      if (!this.closed) {
        this.server.onClientData(this.clientId, copy);
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.server.onClientDisconnect(this.clientId, true);
    this.onClose?.('Left local game');
  }
}
