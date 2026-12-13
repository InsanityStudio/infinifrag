// Exact port of datatypes.pyc & camera.pyc
import {
  DEFAULT_WEAPON1,
  DEFAULT_WEAPON2,
  STARTING_EP,
  WP_WAR,
} from './protocol.ts';

export function blockKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function validKey(x: number, y: number): string {
  return `${x},${y}`;
}

export interface BlockEntry {
  x: number;
  y: number;
  z: number;
  desc: string;
}

export class IFMap {
  data = new Map<string, BlockEntry>();
  xlen = 60;
  ylen = 60;
  valid = new Set<string>();
  validList: Array<[number, number]> = [];
  dirty = true;

  getBlock(x: number, y: number, z: number): BlockEntry | undefined {
    return this.data.get(blockKey(x, y, z));
  }

  setBlock(x: number, y: number, z: number, desc: string): void {
    this.data.set(blockKey(x, y, z), { x, y, z, desc });
    this.dirty = true;
  }

  delBlock(x: number, y: number, z: number): boolean {
    const ok = this.data.delete(blockKey(x, y, z));
    if (ok) this.dirty = true;
    return ok;
  }

  addValid(x: number, y: number): void {
    const k = validKey(x, y);
    if (!this.valid.has(k)) {
      this.valid.add(k);
      this.validList.push([x, y]);
      this.dirty = true;
    }
  }

  isValid(x: number, y: number): boolean {
    return this.valid.has(validKey(x, y));
  }

  clearMap(): void {
    this.data.clear();
    this.dirty = true;
  }
}

export class IFPlayer {
  id: number;
  name: string;
  x = 0;
  y = 0;
  z = 0;
  r = 0;
  hp = 100;
  ep = STARTING_EP;
  desc = '';
  score = 0;
  team = 0;
  flag = 0;

  constructor(id = 0, name = '') {
    this.id = id;
    this.name = name;
  }
}

export interface IFProjectile {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  desc: string;
  ownerId: number;
  explodeTimer: number; // -1 if no explosion
}

export class IFCamera {
  x = 0;
  y = 0;
  z = 1.5;
  theta = 0;
  readonly HEIGHT = 1.5;
  phi = 0;
  vz = 0;
}

export class IFWorldData {
  map = new IFMap();
  players = new Map<number, IFPlayer>();
  projectiles: IFProjectile[] = [];
  id = -1;
  blocktex = '999';
  spawn: [number, number, number] = [0, 0, 0];
  weapon = 2; // 1 = block builder, 2 = primary weapon, 3 = satchel charge, 4 = secondary weapon
  lastHit = -1;
  weapon1 = DEFAULT_WEAPON1;
  weapon2 = DEFAULT_WEAPON2;
  warPeace = WP_WAR;
  flagLocations: [[number, number], [number, number]] = [
    [0, 0],
    [0, 0],
  ];
  playingCTF = false;
  projectileID = -1;
  max_ep = STARTING_EP;
  have_bomb = true;
  dead_count = 0;
  build_anywhere = false;
}
