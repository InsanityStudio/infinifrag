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

const PEER_OPTIONS = {
  debug: 0,
  pingInterval: 5000,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ],
  },
};

async function toUint8Array(raw: unknown): Promise<Uint8Array | null> {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (typeof Blob !== 'undefined' && raw instanceof Blob) {
    const ab = await raw.arrayBuffer();
    return new Uint8Array(ab);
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
  private beforeUnloadHandler: () => void;

  constructor(private mode: GameMode) {
    this.beforeUnloadHandler = () => {
      try {
        this.peer?.destroy();
      } catch {
        // ignore
      }
    };
    window.addEventListener('beforeunload', this.beforeUnloadHandler);
    window.addEventListener('pagehide', this.beforeUnloadHandler);

    // Defer start by 1 microtask so caller can attach onStatus/onData/onClose first
    queueMicrotask(() => {
      if (!this.closed) this.tryBecomeHost();
    });
  }

  private emitStatus(msg: string): void {
    this.onStatus?.(msg);
  }

  private tryBecomeHost(): void {
    const hostId = MODE_HOST_IDS[this.mode];
    const label = MODE_LABELS[this.mode];
    this.emitStatus(`SConnecting to ${label} server...`);

    const peer = new Peer(hostId, PEER_OPTIONS);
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
        () => this.close('Server closed.')
      );

      this.emitStatus(`BYou are hosting ${label}! Others can now join.`);

      for (const pkt of this.queue) {
        this.server.onClientData(this.localClientId, pkt);
      }
      this.queue = [];

      peer.on('disconnected', () => {
        if (!this.closed && !peer.destroyed) {
          try {
            peer.reconnect();
          } catch {
            // ignore
          }
        }
      });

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
                // Send clean ArrayBuffer copy for raw WebRTC DataChannel
                const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
                conn.send(ab);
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
          void toUint8Array(raw).then((bytes) => {
            if (bytes && this.server && remoteId !== -1) {
              this.server.onClientData(remoteId, bytes);
            }
          });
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
        peer.destroy();
        this.peer = null;
        this.joinExistingHost();
      } else {
        this.emitStatus(`SSignaling error (${err.type}). Running in offline solo mode.`);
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

    const clientPeer = new Peer(PEER_OPTIONS);
    this.peer = clientPeer;

    clientPeer.on('open', () => {
      if (this.closed) {
        clientPeer.destroy();
        return;
      }

      const conn = clientPeer.connect(hostId, {
        reliable: true,
        serialization: 'raw',
      });
      this.hostConn = conn;

      this.connectTimer = window.setTimeout(() => {
        if (!this.closed && this.role === 'pending') {
          this.close(
            `Could not reach ${label} host (timed out). Try again in a few seconds.`
          );
        }
      }, 15000);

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
          const ab = pkt.buffer.slice(pkt.byteOffset, pkt.byteOffset + pkt.byteLength);
          conn.send(ab);
        }
        this.queue = [];
      });

      conn.on('data', (raw) => {
        if (this.closed) return;
        void toUint8Array(raw).then((bytes) => {
          if (bytes && !this.closed) {
            this.onData?.(bytes);
          }
        });
      });

      conn.on('close', () => {
        if (!this.closed) {
          this.close('Host disconnected. Click the mode again to host or rejoin.');
        }
      });

      conn.on('error', (err) => {
        if (!this.closed) {
          this.close(`Connection error: ${err?.message || 'lost connection to host'}`);
        }
      });
    });

    clientPeer.on('error', (err) => {
      if (this.closed) return;
      if (err.type === 'peer-unavailable') {
        clientPeer.destroy();
        this.peer = null;
        this.tryBecomeHost();
      } else {
        this.close(`Signaling error: ${err.type}`);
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
      () => this.close('Left solo game.')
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
      const ab = copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
      this.hostConn.send(ab);
    } else {
      this.queue.push(copy);
    }
  }

  close(reason = 'Left server.'): void {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener('beforeunload', this.beforeUnloadHandler);
    window.removeEventListener('pagehide', this.beforeUnloadHandler);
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
    this.onClose?.(reason);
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
