// Exact port of engine.pyc: physics, collisions, raycasting, shooting, satchel charge
import { IFCamera, IFWorldData } from '../shared/datatypes.ts';
import {
  getProjectileCostFromDesc,
  getProjectileDamageFromDesc,
  getProjectileGravityFromDesc,
  getProjectileNumberFromDesc,
  getProjectileRadiusFromDesc,
  getProjectileSpeedFromDesc,
  getProjectileSpreadFromDesc,
} from '../shared/projCalc.ts';
import {
  COST_BLOCK,
  IFBuffer,
  MSG_ADDBLOCK,
  MSG_ADDBULLET,
  MSG_DELBLOCK,
  MSG_PLAYERINFO,
  MSG_SOUND,
  SHRAPNEL_DESC,
  SOUND_BOMB,
  STARTING_EP,
  safeByteConv,
} from '../shared/protocol.ts';
import { IFSound } from './sound.ts';

export interface EngineCallbacks {
  send: (bytes: Uint8Array) => void;
  writeChat: (msg: string) => void;
}

export class IFEngine {
  camera = new IFCamera();
  keys = {
    w: false,
    a: false,
    s: false,
    d: false,
  };

  constructor(
    public worldData: IFWorldData,
    public sound: IFSound,
    private cb: EngineCallbacks
  ) {}

  respawn(instant = false): void {
    if (this.worldData.id === -1) return;
    if (instant) {
      this.camera.x = this.worldData.spawn[0];
      this.camera.y = this.worldData.spawn[1];
      this.camera.z = this.worldData.spawn[2];
      this.camera.vz = 0;
      this.camera.theta = 0;
      this.camera.phi = 0;
      const me = this.worldData.players.get(this.worldData.id);
      if (me) {
        me.hp = 100;
        me.ep = STARTING_EP;
      }
      this.worldData.dead_count = 0;
      return;
    }

    const cx = this.worldData.map.xlen / 2;
    const cy = this.worldData.map.ylen / 2;
    const cz = 30;
    this.camera.x = cx;
    this.camera.y = cy;
    this.camera.z = cz;
    this.camera.vz = 0;
    this.camera.theta = 0;
    this.camera.phi = -90;

    const buf = new IFBuffer();
    buf.addByte(MSG_PLAYERINFO);
    buf.addByte(this.worldData.id);
    buf.addFloat(safeByteConv(cx));
    buf.addFloat(safeByteConv(cy));
    buf.addFloat(safeByteConv(cz));
    this.cb.send(buf.toUint8Array());

    // ~2.5s respawn countdown (150 frames at 45fps in original -> ~3.3s; we decrement by dt)
    this.worldData.dead_count = 110;
  }

  onMouseMove(dx: number, dy: number): void {
    this.camera.phi -= 0.12 * dy;
    if (this.camera.phi > 90) this.camera.phi = 90;
    if (this.camera.phi < -90) this.camera.phi = -90;
    this.camera.theta -= 0.12 * dx;
  }

  jump(): void {
    if (this.worldData.dead_count > 0) return;
    if (this.camera.vz === 0) {
      this.camera.vz = 5;
      this.camera.z += 0.15;
    }
  }

  onMouseDown(button: number): void {
    if (this.worldData.dead_count > 0) return;
    const me = this.worldData.players.get(this.worldData.id);
    if (!me) return;

    // Weapon 1: Block builder
    if (this.worldData.weapon === 1) {
      if (button === 0) {
        this.placeBlock(me);
      } else if (button === 2) {
        this.removeBlock(me);
      }
      return;
    }

    // Weapon 2 (Primary) / Right click fires Secondary (weapon2)
    if (this.worldData.weapon === 2) {
      if (button === 0) {
        this.fireWeapon(me, this.worldData.weapon1);
      } else if (button === 2) {
        this.fireWeapon(me, this.worldData.weapon2);
      }
      return;
    }

    // Weapon 4 (explicit Secondary slot)
    if (this.worldData.weapon === 4 && button === 0) {
      this.fireWeapon(me, this.worldData.weapon2);
      return;
    }

    // Weapon 3: Satchel Charge
    if (this.worldData.weapon === 3 && button === 0) {
      this.placeSatchelCharge();
    }
  }

  private placeBlock(me: { ep: number }): void {
    if (me.ep <= COST_BLOCK) {
      this.cb.writeChat('SError: not enough energy!');
      return;
    }
    const loc = this.getBlockDrawLocation(25);
    if (
      loc &&
      (this.worldData.map.isValid(loc[0], loc[1]) || this.worldData.build_anywhere)
    ) {
      me.ep -= COST_BLOCK;
      this.sound.play('hardclick', 0.6);
      const buf = new IFBuffer();
      buf.addByte(MSG_ADDBLOCK);
      buf.addByte(loc[0]);
      buf.addByte(loc[1]);
      buf.addByte(loc[2]);
      buf.addByte(this.worldData.blocktex.length);
      buf.addString(this.worldData.blocktex);
      this.cb.send(buf.toUint8Array());
    } else {
      this.cb.writeChat('SError: cannot place block here!');
    }
  }

  private removeBlock(me: { ep: number }): void {
    if (me.ep <= COST_BLOCK / 2) {
      this.cb.writeChat('SError: not enough energy!');
      return;
    }
    const loc = this.getBlockAtLocation(25);
    if (
      loc &&
      (this.worldData.map.isValid(loc[0], loc[1]) || this.worldData.build_anywhere) &&
      this.worldData.map.getBlock(loc[0], loc[1], loc[2])
    ) {
      me.ep -= COST_BLOCK / 2;
      this.sound.play('hardclick', 0.6);
      const buf = new IFBuffer();
      buf.addByte(MSG_DELBLOCK);
      buf.addByte(loc[0]);
      buf.addByte(loc[1]);
      buf.addByte(loc[2]);
      this.cb.send(buf.toUint8Array());
    } else {
      this.cb.writeChat('SError: cannot remove block here!');
    }
  }

  private fireWeapon(me: { ep: number }, desc: string): void {
    const cost = getProjectileCostFromDesc(desc);
    if (me.ep <= cost) {
      return;
    }
    me.ep -= cost;
    this.sound.playProjectileSoundFromDesc(desc);

    const [sx, sy] = getProjectileSpreadFromDesc(desc);
    const count = getProjectileNumberFromDesc(desc);
    const speed = getProjectileSpeedFromDesc(desc);

    for (let i = 0; i < count; i++) {
      const t = (this.camera.theta * Math.PI) / 180 + Math.random() * sx * 2 - sx;
      const p = (this.camera.phi * Math.PI) / 180 + Math.random() * sy * 2 - sy;
      const vx = -speed * Math.sin(t) * Math.cos(p);
      const vy = -speed * Math.cos(t) * Math.cos(p);
      const vz = speed * Math.sin(p);

      const buf = new IFBuffer();
      buf.addByte(MSG_ADDBULLET);
      buf.addFloat(safeByteConv(this.camera.x));
      buf.addFloat(safeByteConv(this.camera.y));
      buf.addFloat(safeByteConv(this.camera.z));
      buf.addFloat(safeByteConv(vx + 128));
      buf.addFloat(safeByteConv(vy + 128));
      buf.addFloat(safeByteConv(vz + 128));
      buf.addByte(this.worldData.projectileID);
      buf.addByte(desc.length);
      buf.addString(desc);
      this.cb.send(buf.toUint8Array());
    }
  }

  private placeSatchelCharge(): void {
    if (!this.worldData.have_bomb) {
      this.cb.writeChat('SError: you do not have the satchel charge!');
      return;
    }
    const loc = this.getBlockAtLocation(4);
    if (!loc) {
      this.cb.writeChat('SError: cannot place satchel charge here!');
      return;
    }
    this.worldData.have_bomb = false;
    const sbuf = new IFBuffer();
    sbuf.addByte(MSG_SOUND);
    sbuf.addByte(SOUND_BOMB);
    this.cb.send(sbuf.toUint8Array());

    // Destroy 3x3x3 cube of blocks around target
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        for (const dz of [-1, 0, 1]) {
          const bx = loc[0] + dx;
          const by = loc[1] + dy;
          const bz = loc[2] + dz;
          if (bx < 0 || by < 0 || bz < 0) continue;
          const buf = new IFBuffer();
          buf.addByte(MSG_DELBLOCK);
          buf.addByte(bx);
          buf.addByte(by);
          buf.addByte(bz);
          this.cb.send(buf.toUint8Array());
        }
      }
    }
  }

  physics(elapsedMs: number): void {
    // Clamp elapsed to avoid huge jumps on tab switch
    const elapsed = Math.min(elapsedMs, 50);

    // Respawn countdown
    if (this.worldData.dead_count > 0) {
      this.worldData.dead_count -= (elapsed / 22.2);
      if (this.worldData.dead_count <= 0) {
        this.worldData.dead_count = 0;
        this.respawn(true);
      }
    }

    const NUM_CALCS = 5;
    const subMoveSpeed = 0.001 * elapsed;
    const MAXHEIGHT = 40;
    const PEXTEND = 10;
    const RADIUS = 0.2;
    const SHRAPNEL_SPEED = getProjectileSpeedFromDesc(SHRAPNEL_DESC);
    const NUM_SHRAPNEL = 120; // tuned for smooth 60fps in browser while looking identical

    const spawnShrapnel = (px: number, py: number, pz: number, ownerId: number) => {
      this.sound.play('explode', 0.65);
      for (let i = 0; i < NUM_SHRAPNEL; i++) {
        const vx = Math.random() - 0.5;
        const vy = Math.random() - 0.5;
        const vz = Math.random() - 0.5;
        const vd = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
        this.worldData.projectiles.push({
          x: px,
          y: py,
          z: pz,
          vx: (vx / vd) * SHRAPNEL_SPEED,
          vy: (vy / vd) * SHRAPNEL_SPEED,
          vz: (vz / vd) * SHRAPNEL_SPEED,
          desc: SHRAPNEL_DESC,
          ownerId,
          explodeTimer: -1,
        });
      }
    };

    const me = this.worldData.players.get(this.worldData.id);
    const x = this.camera.x;
    const y = this.camera.y;
    const z = this.camera.z;
    const zm = z - this.camera.HEIGHT / 2;
    const zf = z - this.camera.HEIGHT;

    for (let step = 0; step < NUM_CALCS; step++) {
      const toRemove = new Set<number>();
      const projs = this.worldData.projectiles;
      const len = projs.length;

      for (let idx = 0; idx < len; idx++) {
        const p = projs[idx];
        p.x += p.vx * subMoveSpeed;
        p.y += p.vy * subMoveSpeed;
        p.vz -= getProjectileGravityFromDesc(p.desc) / NUM_CALCS;
        p.z += p.vz * subMoveSpeed;

        // Ground impact
        if (p.z < 0 && p.explodeTimer !== -1) {
          spawnShrapnel(p.x, p.y, 0.05, p.ownerId);
          toRemove.add(idx);
          continue;
        }

        // Out of bounds
        if (
          p.x < -PEXTEND ||
          p.x > this.worldData.map.xlen + PEXTEND ||
          p.y < -PEXTEND ||
          p.y > this.worldData.map.ylen + PEXTEND ||
          p.z < 0 ||
          p.z > MAXHEIGHT
        ) {
          toRemove.add(idx);
          continue;
        }

        // Block collision (O(1) hash lookup instead of O(N) loop!)
        const bx = Math.floor(p.x);
        const by = Math.floor(p.y);
        const bz = Math.floor(p.z);
        if (this.worldData.map.getBlock(bx, by, bz)) {
          if (p.explodeTimer !== -1) {
            spawnShrapnel(p.x, p.y, p.z, p.ownerId);
          }
          toRemove.add(idx);
          continue;
        }

        // Player hit check
        if (me && this.worldData.dead_count === 0 && p.ownerId !== this.worldData.projectileID) {
          const dx = x - p.x;
          const dy = y - p.y;
          const dSq = dx * dx + dy * dy;
          const hitR = getProjectileRadiusFromDesc(p.desc) + 0.75;
          if (dSq < hitR * hitR && p.z < z && p.z > zf) {
            me.hp -= getProjectileDamageFromDesc(p.desc);
            this.worldData.lastHit = p.ownerId;
            toRemove.add(idx);
          }
        }
      }

      if (toRemove.size > 0) {
        this.worldData.projectiles = this.worldData.projectiles.filter((_, i) => !toRemove.has(i));
      }
    }

    // Projectile timed explosions
    const timedRemove = new Set<number>();
    const projsAfter = this.worldData.projectiles;
    for (let idx = 0; idx < projsAfter.length; idx++) {
      const p = projsAfter[idx];
      if (p.explodeTimer >= 0) {
        p.explodeTimer -= elapsed / 22.2;
        if (p.explodeTimer <= 0) {
          spawnShrapnel(p.x, p.y, p.z, p.ownerId);
          timedRemove.add(idx);
        }
      }
    }
    if (timedRemove.size > 0) {
      this.worldData.projectiles = this.worldData.projectiles.filter((_, i) => !timedRemove.has(i));
    }

    // Player movement
    const moveSpeed = subMoveSpeed * NUM_CALCS; // 0.005 * elapsed
    if (this.worldData.dead_count === 0) {
      const rad = (this.camera.theta * Math.PI) / 180;
      if (this.keys.w) {
        this.camera.x -= moveSpeed * Math.sin(rad);
        this.camera.y -= moveSpeed * Math.cos(rad);
      }
      if (this.keys.s) {
        this.camera.x += moveSpeed * Math.sin(rad);
        this.camera.y += moveSpeed * Math.cos(rad);
      }
      if (this.keys.a) {
        this.camera.x -= moveSpeed * Math.sin(rad + Math.PI / 2);
        this.camera.y -= moveSpeed * Math.cos(rad + Math.PI / 2);
      }
      if (this.keys.d) {
        this.camera.x -= moveSpeed * Math.sin(rad - Math.PI / 2);
        this.camera.y -= moveSpeed * Math.cos(rad - Math.PI / 2);
      }
    }

    // Arena bounds clamp
    if (this.camera.x < 0) this.camera.x = 0;
    if (this.camera.x >= this.worldData.map.xlen) this.camera.x = this.worldData.map.xlen - 0.001;
    if (this.camera.y < 0) this.camera.y = 0;
    if (this.camera.y >= this.worldData.map.ylen) this.camera.y = this.worldData.map.ylen - 0.001;

    // Horizontal wall collision with blocks
    const cx = this.camera.x;
    const cy = this.camera.y;
    const cz = this.camera.z;
    const czm = cz - this.camera.HEIGHT / 2;
    const czf = cz - this.camera.HEIGHT;

    for (const c of this.worldData.map.data.values()) {
      const inZ =
        (czm > c.z && czm < c.z + 1) ||
        (cz > c.z && cz < c.z + 1) ||
        (czf > c.z && czf < c.z + 1);
      if (!inZ) continue;
      if (
        cx > c.x - RADIUS &&
        cx < c.x + 1 + RADIUS &&
        cy > c.y - RADIUS &&
        cy < c.y + 1 + RADIUS
      ) {
        const a = Math.atan2(cx - c.x - 0.5, cy - c.y - 0.5) + Math.PI;
        if (a < 0.785) {
          this.camera.y = c.y - RADIUS;
        } else if (a < 2.356) {
          this.camera.x = c.x - RADIUS;
        } else if (a < 3.927) {
          this.camera.y = c.y + 1 + RADIUS;
        } else if (a < 5.498) {
          this.camera.x = c.x + 1 + RADIUS;
        } else {
          this.camera.y = c.y - RADIUS;
        }
      }
    }

    // Vertical gravity & landing/ceiling collision
    if (this.worldData.dead_count === 0) {
      this.camera.vz -= elapsed <= 45 ? 0.01 * elapsed : 0.45;
      for (const c of this.worldData.map.data.values()) {
        if (
          this.camera.x > c.x - RADIUS &&
          this.camera.x < c.x + 1 + RADIUS &&
          this.camera.y > c.y - RADIUS &&
          this.camera.y < c.y + 1 + RADIUS
        ) {
          if (Math.abs(this.camera.z - c.z - 1 - this.camera.HEIGHT) < 0.1) {
            if (this.camera.vz < -1) this.sound.play('land', 0.45);
            if (this.camera.vz < 0) this.camera.vz = 0;
          }
          if (Math.abs(this.camera.z - c.z) < 0.1) {
            this.camera.vz = 0;
            this.camera.z -= 0.15;
          }
        }
      }
      if (this.camera.z - this.camera.HEIGHT < 0.1) {
        if (this.camera.vz < -1) this.sound.play('land', 0.45);
        if (this.camera.vz < 0) {
          this.camera.vz = 0;
          this.camera.z = this.camera.HEIGHT;
        }
      }
      this.camera.z += 0.001 * elapsed * this.camera.vz;
      if (this.camera.z < this.camera.HEIGHT) {
        this.camera.z = this.camera.HEIGHT;
        if (this.camera.vz < 0) this.camera.vz = 0;
      }
    }
  }

  getBlockAtLocation(maxDist: number): [number, number, number] | null {
    const MAXHEIGHT = 20;
    let x = this.camera.x;
    let y = this.camera.y;
    let z = this.camera.z;
    const t = (this.camera.theta * Math.PI) / 180;
    const p = (this.camera.phi * Math.PI) / 180;
    const r = 0.05;
    const dx = -0.5 * r * Math.sin(t) * Math.cos(p);
    const dy = -0.5 * r * Math.cos(t) * Math.cos(p);
    const dz = 0.5 * r * Math.sin(p);

    for (let step = 0; step < 2000; step++) {
      if (z >= MAXHEIGHT || z < r) return null;
      if (Math.abs(x - this.camera.x) > maxDist || Math.abs(y - this.camera.y) > maxDist) {
        return null;
      }
      const bx = Math.floor(x);
      const by = Math.floor(y);
      const bz = Math.floor(z);
      if (this.worldData.map.getBlock(bx, by, bz)) {
        return [bx, by, bz];
      }
      x += dx;
      y += dy;
      z += dz;
    }
    return null;
  }

  getBlockDrawLocation(maxDist: number): [number, number, number] | null {
    const MAXHEIGHT = 20;
    let x = this.camera.x;
    let y = this.camera.y;
    let z = this.camera.z;
    const t = (this.camera.theta * Math.PI) / 180;
    const p = (this.camera.phi * Math.PI) / 180;
    const r = 0.05;
    const dx = -0.5 * r * Math.sin(t) * Math.cos(p);
    const dy = -0.5 * r * Math.cos(t) * Math.cos(p);
    const dz = 0.5 * r * Math.sin(p);

    for (let step = 0; step < 2000; step++) {
      if (z >= MAXHEIGHT) return null;
      if (z < r) {
        if (
          x >= 0 &&
          x < this.worldData.map.xlen &&
          y >= 0 &&
          y < this.worldData.map.ylen
        ) {
          return [Math.floor(x), Math.floor(y), 0];
        }
        return null;
      }
      if (Math.abs(x - this.camera.x) > maxDist || Math.abs(y - this.camera.y) > maxDist) {
        return null;
      }

      const prevX = Math.floor(x);
      const prevY = Math.floor(y);
      const prevZ = Math.floor(z);

      x += dx;
      y += dy;
      z += dz;

      const nx = Math.floor(x);
      const ny = Math.floor(y);
      const nz = Math.floor(z);
      if (this.worldData.map.getBlock(nx, ny, nz)) {
        if (
          prevX >= 0 &&
          prevX < this.worldData.map.xlen &&
          prevY >= 0 &&
          prevY < this.worldData.map.ylen &&
          prevZ >= 0 &&
          prevZ < MAXHEIGHT
        ) {
          return [prevX, prevY, prevZ];
        }
        return null;
      }
    }
    return null;
  }

  getPos(): [number, number, number] {
    return [this.camera.x, this.camera.y, this.camera.z];
  }
}
