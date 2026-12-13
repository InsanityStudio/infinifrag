// Transport-agnostic 1:1 port of server.py (works in Node.js WebSocket server AND in-browser local mode)
import { IFPlayer, IFWorldData } from '../shared/datatypes.ts';
import type { GameMode } from '../shared/protocol.ts';
import {
  IFBuffer,
  MODE_BUILDANYWHERE,
  MODE_CAPTURETHEFLAG,
  MODE_DEATHMATCH,
  MODE_TEAMDEATHMATCH,
  MSG_ADDBLOCK,
  MSG_ADDBULLET,
  MSG_ADDPLAYER,
  MSG_ADDPOINT,
  MSG_ADDVALID,
  MSG_BUILD_ANYWHERE,
  MSG_CHAT,
  MSG_DELBLOCK,
  MSG_DELPLAYER,
  MSG_DELPOINT,
  MSG_FLAGINFO,
  MSG_GAMEINFO_BASIC,
  MSG_GAMEINFO_CTF,
  MSG_KILLCLIENT,
  MSG_LOGIN,
  MSG_PINGPONG,
  MSG_PLAYERINFO,
  MSG_QUIT,
  MSG_SCORE,
  MSG_SETID,
  MSG_SETPLAYERDESC,
  MSG_SOUND,
  MSG_WARPEACE,
  PacketStream,
  TEAM_SPRITES,
  WP_PEACE,
  WP_WAR,
  decodeAscii,
} from '../shared/protocol.ts';

export interface ServerClientChannel {
  id: number;
  isAdmin: boolean;
  send: (data: Uint8Array) => void;
  close?: () => void;
}

export class IFGameServer {
  worldData = new IFWorldData();
  gameMode: GameMode;
  warPeace = WP_WAR;
  teamSpawns: [[number, number], [number, number]];
  nextTeam = 0;
  teamScores: [number, number] = [0, 0];

  private nextId = 0;
  private clients = new Map<number, { channel: ServerClientChannel; stream: PacketStream }>();

  constructor(mode: GameMode = MODE_DEATHMATCH) {
    this.gameMode = mode;
    this.worldData.map.xlen = 60;
    this.worldData.map.ylen = 60;
    this.teamSpawns = [
      [Math.floor(this.worldData.map.xlen / 2), 4],
      [Math.floor(this.worldData.map.xlen / 2), this.worldData.map.ylen - 5],
    ];
  }

  addClient(send: (data: Uint8Array) => void, isAdmin = false, close?: () => void): number {
    const id = this.nextId++;
    const channel: ServerClientChannel = { id, isAdmin, send, close };
    this.clients.set(id, { channel, stream: new PacketStream() });
    return id;
  }

  onClientData(id: number, chunk: Uint8Array): void {
    const entry = this.clients.get(id);
    if (!entry) return;
    const packets = entry.stream.push(chunk);
    for (const pkt of packets) {
      this.handlePacket(entry.channel, pkt);
    }
  }

  onClientDisconnect(id: number, graceful = false): void {
    const entry = this.clients.get(id);
    if (!entry) return;
    const player = this.worldData.players.get(id);
    if (player) {
      if (graceful) {
        this.sendChat(`B${player.name} has left the game.`);
      } else {
        this.sendChat(`B${player.name} has been dropped from the game.`);
      }
    }
    this.clients.delete(id);
    this.worldData.players.delete(id);

    const buf = new IFBuffer();
    buf.addByte(MSG_DELPLAYER);
    buf.addByte(id);
    this.broadcast(buf.toUint8Array());
  }

  broadcast(data: Uint8Array): void {
    for (const { channel } of this.clients.values()) {
      try {
        channel.send(data);
      } catch {
        // Ignore broken sockets
      }
    }
  }

  sendChat(text: string): void {
    const buf = new IFBuffer();
    buf.addByte(MSG_CHAT);
    buf.addByte(Math.min(255, text.length));
    buf.addString(text.slice(0, 255));
    this.broadcast(buf.toUint8Array());
  }

  sendScores(): void {
    if (this.gameMode !== MODE_DEATHMATCH && this.gameMode !== MODE_BUILDANYWHERE) return;
    const buf = new IFBuffer();
    buf.addByte(MSG_SCORE);
    buf.addByte(this.worldData.players.size);
    for (const [k, v] of this.worldData.players.entries()) {
      buf.addByte(k);
      buf.addByte(v.score);
    }
    this.broadcast(buf.toUint8Array());
  }

  toggleWarPeace(): void {
    this.warPeace = this.warPeace === WP_WAR ? WP_PEACE : WP_WAR;
    const buf = new IFBuffer();
    buf.addByte(MSG_WARPEACE);
    buf.addByte(this.warPeace);
    this.broadcast(buf.toUint8Array());
    this.sendChat(
      this.warPeace === WP_WAR
        ? 'BWAR phase has begun!'
        : 'BPEACE phase has begun!'
    );
  }

  private sendGameInfoBasic(channel: ServerClientChannel): void {
    const xlen = this.worldData.map.xlen;
    const ylen = this.worldData.map.ylen;

    if (this.gameMode === MODE_DEATHMATCH) {
      const homeR = 4;
      const homeX = homeR + Math.floor(Math.random() * (xlen - 2 * homeR));
      const homeY = homeR + Math.floor(Math.random() * (ylen - 2 * homeR));
      const buf = new IFBuffer();
      buf.addByte(MSG_GAMEINFO_BASIC);
      buf.addByte(channel.id);
      buf.addByte(homeX);
      buf.addByte(homeY);
      buf.addByte(4);
      buf.addByte(xlen);
      buf.addByte(ylen);
      channel.send(buf.toUint8Array());

      const vbuf = new IFBuffer();
      for (let x = homeX - homeR; x <= homeX + homeR; x++) {
        for (let y = homeY - homeR; y <= homeY + homeR; y++) {
          vbuf.addByte(MSG_ADDVALID);
          vbuf.addByte(x);
          vbuf.addByte(y);
        }
      }
      channel.send(vbuf.toUint8Array());
    } else if (this.gameMode === MODE_BUILDANYWHERE) {
      const homeR = 4;
      const homeX = homeR + Math.floor(Math.random() * (xlen - 2 * homeR));
      const homeY = homeR + Math.floor(Math.random() * (ylen - 2 * homeR));
      const buf = new IFBuffer();
      buf.addByte(MSG_GAMEINFO_BASIC);
      buf.addByte(channel.id);
      buf.addByte(homeX);
      buf.addByte(homeY);
      buf.addByte(15);
      buf.addByte(xlen);
      buf.addByte(ylen);
      buf.addByte(MSG_BUILD_ANYWHERE);
      channel.send(buf.toUint8Array());
    } else if (
      this.gameMode === MODE_TEAMDEATHMATCH ||
      this.gameMode === MODE_CAPTURETHEFLAG
    ) {
      const player = this.worldData.players.get(channel.id);
      const team = player ? player.team : 0;
      const spawn = this.teamSpawns[team];
      const buf = new IFBuffer();
      buf.addByte(MSG_GAMEINFO_BASIC);
      buf.addByte(team);
      buf.addByte(spawn[0]);
      buf.addByte(spawn[1]);
      buf.addByte(4);
      buf.addByte(xlen);
      buf.addByte(ylen);
      channel.send(buf.toUint8Array());

      const vbuf = new IFBuffer();
      for (let x = 0; x < xlen; x++) {
        for (let y = spawn[1] - 7; y < spawn[1] + 8; y++) {
          if (this.gameMode === MODE_CAPTURETHEFLAG && x === spawn[0] && y === spawn[1]) {
            continue;
          }
          if (y >= 0 && y < ylen) {
            vbuf.addByte(MSG_ADDVALID);
            vbuf.addByte(x);
            vbuf.addByte(y);
          }
        }
      }
      channel.send(vbuf.toUint8Array());
    }

    if (this.gameMode === MODE_CAPTURETHEFLAG) {
      const buf = new IFBuffer();
      buf.addByte(MSG_GAMEINFO_CTF);
      buf.addByte(this.teamSpawns[0][0]);
      buf.addByte(this.teamSpawns[0][1]);
      buf.addByte(this.teamSpawns[1][0]);
      buf.addByte(this.teamSpawns[1][1]);
      channel.send(buf.toUint8Array());
    }
  }

  private handlePacket(channel: ServerClientChannel, pkt: Uint8Array): void {
    const op = pkt[0];

    if (op === MSG_LOGIN) {
      const nameLen = pkt[1];
      const name = decodeAscii(pkt, 2, 2 + nameLen);

      // Broadcast new player to everyone (including self)
      const addBuf = new IFBuffer();
      addBuf.addByte(MSG_ADDPLAYER);
      addBuf.addByte(channel.id);
      addBuf.addByte(name.length);
      addBuf.addString(name);
      this.broadcast(addBuf.toUint8Array());

      // Send existing players to the newcomer
      for (const [k, v] of this.worldData.players.entries()) {
        const b = new IFBuffer();
        b.addByte(MSG_ADDPLAYER);
        b.addByte(k);
        b.addByte(v.name.length);
        b.addString(v.name);
        b.addByte(MSG_SETPLAYERDESC);
        b.addByte(k);
        b.addByte(v.desc.length);
        b.addString(v.desc);
        b.addByte(MSG_FLAGINFO);
        b.addByte(k);
        b.addByte(v.flag);
        channel.send(b.toUint8Array());
      }

      // Send MSG_SETID
      const idBuf = new IFBuffer();
      idBuf.addByte(MSG_SETID);
      idBuf.addByte(channel.id);
      channel.send(idBuf.toUint8Array());

      this.sendChat(`B${name} has joined the game!`);

      const player = new IFPlayer(channel.id, name);
      player.team = this.nextTeam;
      this.nextTeam = 1 - this.nextTeam;
      this.worldData.players.set(channel.id, player);

      this.sendGameInfoBasic(channel);

      // Send all existing map blocks
      if (this.worldData.map.data.size > 0) {
        const mbuf = new IFBuffer();
        for (const blk of this.worldData.map.data.values()) {
          mbuf.addByte(MSG_ADDBLOCK);
          mbuf.addByte(blk.x);
          mbuf.addByte(blk.y);
          mbuf.addByte(blk.z);
          mbuf.addByte(blk.desc.length);
          mbuf.addString(blk.desc);
        }
        channel.send(mbuf.toUint8Array());
      }

      this.sendScores();

      const wpBuf = new IFBuffer();
      wpBuf.addByte(MSG_WARPEACE);
      wpBuf.addByte(this.warPeace);
      channel.send(wpBuf.toUint8Array());
      return;
    }

    if (op === MSG_QUIT) {
      this.onClientDisconnect(channel.id, true);
      return;
    }

    if (op === MSG_PINGPONG) {
      return;
    }

    if (op === MSG_CHAT) {
      const len = pkt[1];
      const text = decodeAscii(pkt, 2, 2 + len);
      if (channel.isAdmin) {
        if (text === 'admin_clear_map') {
          const delBuf = new IFBuffer();
          for (const blk of this.worldData.map.data.values()) {
            delBuf.addByte(MSG_DELBLOCK);
            delBuf.addByte(blk.x);
            delBuf.addByte(blk.y);
            delBuf.addByte(blk.z);
          }
          this.broadcast(delBuf.toUint8Array());
          this.worldData.map.clearMap();
          this.sendChat('BThe map has been cleared!');
          return;
        }
        if (text === 'admin_war_peace') {
          this.toggleWarPeace();
          return;
        }
      }
      const player = this.worldData.players.get(channel.id);
      const pname = player ? player.name : `Player${channel.id}`;
      this.sendChat(`N<${pname}> ${text}`);
      return;
    }

    if (op === MSG_ADDBLOCK) {
      const x = pkt[1];
      const y = pkt[2];
      const z = pkt[3];
      const len = pkt[4];
      const desc = decodeAscii(pkt, 5, 5 + len);
      this.worldData.map.setBlock(x, y, z, desc);
      this.broadcast(pkt);
      return;
    }

    if (op === MSG_DELBLOCK) {
      const x = pkt[1];
      const y = pkt[2];
      const z = pkt[3];
      if (this.worldData.map.delBlock(x, y, z)) {
        this.broadcast(pkt);
      }
      return;
    }

    if (op === MSG_PLAYERINFO) {
      this.broadcast(pkt);
      return;
    }

    if (op === MSG_SETPLAYERDESC) {
      const pid = pkt[1];
      const len = pkt[2];
      const desc = decodeAscii(pkt, 3, 3 + len);
      const player = this.worldData.players.get(pid);
      if (!player) return;

      if (this.gameMode === MODE_DEATHMATCH || this.gameMode === MODE_BUILDANYWHERE) {
        player.desc = desc;
        this.broadcast(pkt);
      } else {
        const teamSprite = TEAM_SPRITES[player.team];
        player.desc = teamSprite;
        const buf = new IFBuffer();
        buf.addByte(MSG_SETPLAYERDESC);
        buf.addByte(channel.id);
        buf.addByte(teamSprite.length);
        buf.addString(teamSprite);
        this.broadcast(buf.toUint8Array());
      }
      return;
    }

    if (op === MSG_ADDBULLET) {
      this.broadcast(pkt);
      return;
    }

    if (op === MSG_ADDPOINT) {
      const target = pkt[1];
      if (this.gameMode === MODE_DEATHMATCH || this.gameMode === MODE_BUILDANYWHERE) {
        const victim = this.worldData.players.get(channel.id);
        if (victim) this.sendChat(`B${victim.name} was killed`);
        const killer = this.worldData.players.get(target);
        if (killer) {
          killer.score += 1;
          this.sendScores();
        }
      } else {
        if (target === 0 || target === 1) {
          this.teamScores[target] += 1;
          this.sendChat(`BScore: RED (${this.teamScores[0]})  BLUE (${this.teamScores[1]})`);
        }
      }
      return;
    }

    if (op === MSG_DELPOINT) {
      const target = pkt[1];
      if (this.gameMode === MODE_DEATHMATCH || this.gameMode === MODE_BUILDANYWHERE) {
        const victim = this.worldData.players.get(channel.id);
        if (victim) this.sendChat(`B${victim.name} killed himself`);
        const p = this.worldData.players.get(target);
        if (p) {
          p.score = Math.max(0, p.score - 1);
          this.sendScores();
        }
      }
      return;
    }

    if (op === MSG_FLAGINFO) {
      const pid = pkt[1];
      const flag = pkt[2];
      const player = this.worldData.players.get(pid);
      if (player) {
        player.flag = flag;
        this.broadcast(pkt);
      }
      return;
    }

    if (op === MSG_SOUND) {
      this.broadcast(pkt);
      return;
    }

    if (op === MSG_KILLCLIENT) {
      channel.close?.();
    }
  }
}
