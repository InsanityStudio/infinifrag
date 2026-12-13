// Exact Infinifrag v1.1 binary wire protocol constants & IFBuffer implementation
// 100% wire-compatible with the original Python 2.4 server.exe (port 1337)

export const COST_BLOCK = 10;
export const LENGTH_WAR = 180;
export const LENGTH_PEACE = 180;
export const WDESC_LENGTH = 13;

export const MSG_LOGIN = 1;
export const MSG_QUIT = 2;
export const MSG_SETID = 3;
export const MSG_ADDPLAYER = 4;
export const MSG_DELPLAYER = 5;
export const MSG_SETPOS = 6;
export const MSG_CLEARMAP = 7;
export const MSG_ADDBLOCK = 8;
export const MSG_PINGPONG = 9;
export const MSG_KILLCLIENT = 10;
export const MSG_CHAT = 11;
export const MSG_PLAYERINFO = 12;
export const MSG_ADDBULLET = 13;
export const MSG_ADDPOINT = 14;
export const MSG_SCORE = 15;
export const MSG_DELBLOCK = 16;
export const MSG_SETPLAYERDESC = 17;
export const MSG_GAMEINFO_BASIC = 18;
export const MSG_ADDVALID = 19;
export const MSG_DELPOINT = 20;
export const MSG_WARPEACE = 21;
export const MSG_GAMEINFO_CTF = 22;
export const MSG_FLAGINFO = 23;
export const MSG_SOUND = 24;
export const MSG_BUILD_ANYWHERE = 25;

export const MODE_DEATHMATCH = 1;
export const MODE_TEAMDEATHMATCH = 2;
export const MODE_CAPTURETHEFLAG = 3;
export const MODE_BUILDANYWHERE = 4;

export type GameMode =
  | typeof MODE_DEATHMATCH
  | typeof MODE_TEAMDEATHMATCH
  | typeof MODE_CAPTURETHEFLAG
  | typeof MODE_BUILDANYWHERE;

export const SOUND_BOMB = 0;

export const SHAPE_DIAMOND = 1;
export const SHAPE_STAR = 2;

export const WP_WAR = 1;
export const WP_PEACE = 2;

export const STARTING_EP = 40;
export const MAX_EP = 300;

export const FLAG_RED = 1;
export const FLAG_BLUE = 2;

export const DEFAULT_SPRITE =
  'xxxrrxxxyxxxxxxxyxrrrrxxyrxrrxrxrxxrrxxrxxrxxrxyxxrxxrxyxxrxxrxy';

export const TEAM_SPRITES: readonly [string, string] = [
  'xxxrrxxxyxxxxxxxyxrrrrxxyrxrrxrxrxxrrxxrxxrxxrxyxxrxxrxyxxrxxrxy',
  'bxxbbxxxcbxxxxxxcxbbbbbxcxxbbxxbcxxbbxxxcxbxxbxxcxbxxbxxcxbxxbxx',
];

export const DEFAULT_WEAPON1 = 'S0525X0012999';
export const DEFAULT_WEAPON2 = 'D0525X2088090';
export const SHRAPNEL_DESC = 'S0725X0016900';

export const SPRITE_COLORS: Record<string, [number, number, number]> = {
  r: [1, 0, 0],
  y: [1, 1, 0],
  c: [0, 1, 1],
  b: [0, 0, 1],
  g: [0, 1, 0],
  f: [0, 0.5, 0],
  p: [1, 0, 1],
  u: [0.5, 0, 0.5],
  w: [1, 1, 1],
  '1': [0.75, 0.75, 0.75],
  '2': [0.5, 0.5, 0.5],
  x: [0, 0, 0],
};

export const BLOCK_PALETTE = [
  '999', '900', '090', '009',
  '990', '099', '909', '666',
  '740', '505', '055', '333',
] as const;

export function safeByteConv(num: number): number {
  if (num < 0) return 0;
  if (num > 255.99) return 255.99;
  return num;
}

export function fixFloat(intByte: number, decByte: number): number {
  return intByte + decByte / 256.0;
}

export class IFBuffer {
  private bytes: number[] = [];

  constructor(initial?: Uint8Array) {
    if (initial) {
      for (let i = 0; i < initial.length; i++) {
        this.bytes.push(initial[i]);
      }
    }
  }

  addByte(data: number): this {
    let v = Math.trunc(data);
    if (v < 0) v = 0;
    if (v > 255) v = 255;
    this.bytes.push(v);
    return this;
  }

  addString(data: string): this {
    for (let i = 0; i < data.length; i++) {
      this.bytes.push(data.charCodeAt(i) & 0xff);
    }
    return this;
  }

  addFloat(data: number): this {
    const clamped = Math.max(0, Math.min(255.996, data));
    const intPart = Math.floor(clamped);
    let decPart = Math.floor((clamped - intPart) * 256);
    if (decPart < 0) decPart = 0;
    if (decPart > 255) decPart = 255;
    this.bytes.push(intPart);
    this.bytes.push(decPart);
    return this;
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

export function decodeAscii(bytes: Uint8Array, start: number, end: number): string {
  let s = '';
  for (let i = start; i < end; i++) {
    s += String.fromCharCode(bytes[i]);
  }
  return s;
}

/**
 * Returns the exact byte length of the next complete Infinifrag packet at offset 0,
 * or -1 if more bytes are needed, or 0 if the opcode is unrecognized.
 */
export function peekPacketLength(buf: Uint8Array, offset = 0): number {
  const avail = buf.length - offset;
  if (avail <= 0) return -1;
  const op = buf[offset];
  switch (op) {
    case MSG_QUIT:
    case MSG_CLEARMAP:
    case MSG_PINGPONG:
    case MSG_KILLCLIENT:
    case MSG_BUILD_ANYWHERE:
      return 1;
    case MSG_SETID:
    case MSG_DELPLAYER:
    case MSG_ADDPOINT:
    case MSG_DELPOINT:
    case MSG_WARPEACE:
    case MSG_SOUND:
      return avail >= 2 ? 2 : -1;
    case MSG_ADDVALID:
    case MSG_FLAGINFO:
      return avail >= 3 ? 3 : -1;
    case MSG_DELBLOCK:
      return avail >= 4 ? 4 : -1;
    case MSG_GAMEINFO_CTF:
      return avail >= 5 ? 5 : -1;
    case MSG_GAMEINFO_BASIC:
      return avail >= 7 ? 7 : -1;
    case MSG_PLAYERINFO:
      return avail >= 8 ? 8 : -1;
    case MSG_LOGIN:
    case MSG_CHAT: {
      if (avail < 2) return -1;
      const len = 2 + buf[offset + 1];
      return avail >= len ? len : -1;
    }
    case MSG_ADDPLAYER:
    case MSG_SETPLAYERDESC: {
      if (avail < 3) return -1;
      const len = 3 + buf[offset + 2];
      return avail >= len ? len : -1;
    }
    case MSG_ADDBLOCK: {
      if (avail < 5) return -1;
      const len = 5 + buf[offset + 4];
      return avail >= len ? len : -1;
    }
    case MSG_ADDBULLET: {
      if (avail < 15) return -1;
      const len = 15 + buf[offset + 14];
      return avail >= len ? len : -1;
    }
    case MSG_SCORE: {
      if (avail < 2) return -1;
      const len = 2 + 2 * buf[offset + 1];
      return avail >= len ? len : -1;
    }
    default:
      return 0;
  }
}

/**
 * Buffers incoming byte chunks and yields complete packets one by one.
 */
export class PacketStream {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): Uint8Array[] {
    if (chunk.length === 0) return [];
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    this.buf = merged;

    const packets: Uint8Array[] = [];
    let offset = 0;
    while (offset < this.buf.length) {
      const plen = peekPacketLength(this.buf, offset);
      if (plen < 0) break; // incomplete packet, wait for more data
      if (plen === 0) {
        // Unknown opcode: skip 1 byte to resync
        offset += 1;
        continue;
      }
      packets.push(this.buf.slice(offset, offset + plen));
      offset += plen;
    }

    if (offset > 0) {
      this.buf = this.buf.slice(offset);
    }
    return packets;
  }
}
