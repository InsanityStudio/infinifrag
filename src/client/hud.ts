// Exact 1:1 2D Canvas port of hud.pyc (glOrtho(0, w, 0, h), GLUT_BITMAP_8_BY_13)
import { IFWorldData } from '../shared/datatypes.ts';
import { getProjectileCostFromDesc, myord } from '../shared/projCalc.ts';
import { FLAG_RED } from '../shared/protocol.ts';

const MENU_BLOCKTEXTURE = 1;
const MENU_OUTLINE = 3;
const MENU_WEAPONSELECT = 4;
const MENU_WEAPONOPTION = 5;
const MENU_TEXT = 6;
const MENU_WEAPONPARAM = 7;

interface MenuItem {
  type: number;
  label: string;
  rect: [number, number, number, number]; // [x, y, w, h] in glOrtho (y up from bottom)
  patch?: Record<number, string>;
}

export class IFHud {
  chatText: string[] = ['N', 'N', 'N', 'N', 'N', 'N', 'N'];
  typestr = '';
  typing = false;
  fps = 0;
  drawMenu = false;
  blockMode = true;
  selectedWeapon: 'Primary' | 'Secondary' = 'Primary';
  vmouse: [number, number] = [512, 384];

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 1024;
  private height = 768;
  private menuItems: MenuItem[] = [];

  constructor(container: HTMLElement, private worldData: IFWorldData) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'if-hud-canvas';
    this.canvas.style.cssText =
      'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:10;';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.resize(window.innerWidth, window.innerHeight);
  }

  destroy(): void {
    this.canvas.remove();
  }

  resize(w: number, h: number): void {
    this.width = Math.max(1, Math.floor(w));
    this.height = Math.max(1, Math.floor(h));
    if (this.canvas.width !== this.width || this.canvas.height !== this.height) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
    }
    this.vmouse = [Math.floor(this.width / 2), Math.floor(this.height / 2)];
    this.buildMenuItems();
  }

  private buildMenuItems(): void {
    const x = Math.floor(this.width / 2);
    const y = Math.floor(this.height / 2);
    // Exact coordinates from hud.pyc lines 27-95
    this.menuItems = [
      { type: MENU_OUTLINE, label: '', rect: [x - 250, y - 260, 500, 460] },
      { type: MENU_BLOCKTEXTURE, label: '999', rect: [x + 100, y + 150, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '900', rect: [x + 100, y + 100, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '090', rect: [x + 100, y + 50, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '009', rect: [x + 100, y, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '990', rect: [x + 150, y + 150, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '099', rect: [x + 150, y + 100, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '909', rect: [x + 150, y + 50, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '666', rect: [x + 150, y, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '740', rect: [x + 200, y + 150, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '505', rect: [x + 200, y + 100, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '055', rect: [x + 200, y + 50, 40, 40] },
      { type: MENU_BLOCKTEXTURE, label: '333', rect: [x + 200, y, 40, 40] },
      { type: MENU_WEAPONPARAM, label: 'DESC', rect: [x + 80, y - 140, 140, 40] },
      { type: MENU_WEAPONPARAM, label: 'COST', rect: [x + 80, y - 160, 140, 40] },
      { type: MENU_WEAPONSELECT, label: 'Primary', rect: [x + 90, y - 200, 140, 40] },

      { type: MENU_TEXT, label: 'Shape:', rect: [x - 250, y + 150, 40, 40] },
      { type: MENU_WEAPONOPTION, label: 'Star', rect: [x - 150, y + 150, 40, 40], patch: { 0: 'S' } },
      { type: MENU_WEAPONOPTION, label: 'Dmd.', rect: [x - 100, y + 150, 40, 40], patch: { 0: 'D' } },

      { type: MENU_TEXT, label: 'Damage:', rect: [x - 250, y + 100, 40, 40] },
      { type: MENU_WEAPONOPTION, label: '5', rect: [x - 150, y + 100, 40, 40], patch: { 1: '0', 2: '5' } },
      { type: MENU_WEAPONOPTION, label: '10', rect: [x - 100, y + 100, 40, 40], patch: { 1: '1', 2: '0' } },
      { type: MENU_WEAPONOPTION, label: '20', rect: [x - 50, y + 100, 40, 40], patch: { 1: '2', 2: '0' } },
      { type: MENU_WEAPONOPTION, label: '50', rect: [x, y + 100, 40, 40], patch: { 1: '5', 2: '0' } },

      { type: MENU_TEXT, label: 'Size:', rect: [x - 250, y + 50, 40, 40] },
      { type: MENU_WEAPONOPTION, label: '1', rect: [x - 150, y + 50, 40, 40], patch: { 3: '1' } },
      { type: MENU_WEAPONOPTION, label: '2', rect: [x - 100, y + 50, 40, 40], patch: { 3: '2' } },
      { type: MENU_WEAPONOPTION, label: '4', rect: [x - 50, y + 50, 40, 40], patch: { 3: '4' } },
      { type: MENU_WEAPONOPTION, label: '8', rect: [x, y + 50, 40, 40], patch: { 3: '8' } },

      { type: MENU_TEXT, label: 'Gravity:', rect: [x - 250, y, 40, 40] },
      { type: MENU_WEAPONOPTION, label: 'Up', rect: [x - 150, y, 40, 40], patch: { 4: '4' } },
      { type: MENU_WEAPONOPTION, label: 'None', rect: [x - 100, y, 40, 40], patch: { 4: '5' } },
      { type: MENU_WEAPONOPTION, label: 'Down', rect: [x - 50, y, 40, 40], patch: { 4: '6' } },

      { type: MENU_TEXT, label: 'Explode:', rect: [x - 250, y - 50, 40, 40] },
      { type: MENU_WEAPONOPTION, label: 'None', rect: [x - 150, y - 50, 40, 40], patch: { 5: 'X' } },
      { type: MENU_WEAPONOPTION, label: '0.5s', rect: [x - 100, y - 50, 40, 40], patch: { 5: '2' } },
      { type: MENU_WEAPONOPTION, label: '1.0s', rect: [x - 50, y - 50, 40, 40], patch: { 5: '4' } },
      { type: MENU_WEAPONOPTION, label: '2.0s', rect: [x, y - 50, 40, 40], patch: { 5: '9' } },

      { type: MENU_TEXT, label: 'Spray:', rect: [x - 250, y - 100, 40, 40] },
      { type: MENU_WEAPONOPTION, label: 'None', rect: [x - 150, y - 100, 40, 40], patch: { 6: '0', 7: '0' } },
      { type: MENU_WEAPONOPTION, label: 'X', rect: [x - 100, y - 100, 40, 40], patch: { 6: '1', 7: '0' } },
      { type: MENU_WEAPONOPTION, label: 'Y', rect: [x - 50, y - 100, 40, 40], patch: { 6: '0', 7: '1' } },
      { type: MENU_WEAPONOPTION, label: 'XY', rect: [x, y - 100, 40, 40], patch: { 6: '1', 7: '1' } },

      { type: MENU_TEXT, label: 'Number:', rect: [x - 250, y - 150, 40, 40] },
      { type: MENU_WEAPONOPTION, label: '1', rect: [x - 150, y - 150, 40, 40], patch: { 8: '1' } },
      { type: MENU_WEAPONOPTION, label: '2', rect: [x - 100, y - 150, 40, 40], patch: { 8: '2' } },
      { type: MENU_WEAPONOPTION, label: '4', rect: [x - 50, y - 150, 40, 40], patch: { 8: '4' } },
      { type: MENU_WEAPONOPTION, label: '8', rect: [x, y - 150, 40, 40], patch: { 8: '8' } },

      { type: MENU_TEXT, label: 'Speed:', rect: [x - 250, y - 200, 40, 40] },
      { type: MENU_WEAPONOPTION, label: '1', rect: [x - 150, y - 200, 40, 40], patch: { 9: '1' } },
      { type: MENU_WEAPONOPTION, label: '2', rect: [x - 100, y - 200, 40, 40], patch: { 9: '2' } },
      { type: MENU_WEAPONOPTION, label: '4', rect: [x - 50, y - 200, 40, 40], patch: { 9: '4' } },
      { type: MENU_WEAPONOPTION, label: '8', rect: [x, y - 200, 40, 40], patch: { 9: '8' } },

      { type: MENU_TEXT, label: 'Color:', rect: [x - 250, y - 250, 40, 40] },
      { type: MENU_WEAPONOPTION, label: 'Red', rect: [x - 150, y - 250, 40, 40], patch: { 10: '9', 11: '0', 12: '0' } },
      { type: MENU_WEAPONOPTION, label: 'Grn.', rect: [x - 100, y - 250, 40, 40], patch: { 10: '0', 11: '9', 12: '0' } },
      { type: MENU_WEAPONOPTION, label: 'Blue', rect: [x - 50, y - 250, 40, 40], patch: { 10: '0', 11: '0', 12: '9' } },
      { type: MENU_WEAPONOPTION, label: 'Wht.', rect: [x, y - 250, 40, 40], patch: { 10: '9', 11: '9', 12: '9' } },
    ];
  }

  writeChat(text: string): void {
    for (let i = 6; i >= 1; i--) {
      this.chatText[i] = this.chatText[i - 1];
    }
    this.chatText[0] = text;
  }

  getSelectedWeaponDesc(): string {
    return this.selectedWeapon === 'Primary'
      ? this.worldData.weapon1
      : this.worldData.weapon2;
  }

  setSelectedWeaponDesc(desc: string): void {
    if (this.selectedWeapon === 'Primary') {
      this.worldData.weapon1 = desc;
    } else {
      this.worldData.weapon2 = desc;
    }
  }

  moveVirtualMouse(dx: number, dy: number): void {
    this.vmouse[0] += dx;
    this.vmouse[1] -= dy;
    if (this.vmouse[0] < 0) this.vmouse[0] = 0;
    if (this.vmouse[0] >= this.width) this.vmouse[0] = this.width - 1;
    if (this.vmouse[1] < 0) this.vmouse[1] = 0;
    if (this.vmouse[1] >= this.height) this.vmouse[1] = this.height - 1;
  }

  click(x: number, y: number): void {
    for (const m of this.menuItems) {
      const [rx, ry, rw, rh] = m.rect;
      if (x > rx && x < rx + rw && y > ry && y < ry + rh) {
        if (m.type === MENU_BLOCKTEXTURE) {
          this.worldData.blocktex = m.label;
        } else if (m.type === MENU_WEAPONSELECT) {
          this.selectedWeapon = m.label as 'Primary' | 'Secondary';
        } else if (m.type === MENU_WEAPONOPTION && m.patch) {
          const chars = this.getSelectedWeaponDesc().split('');
          for (const [idxStr, ch] of Object.entries(m.patch)) {
            chars[Number(idxStr)] = ch;
          }
          this.setSelectedWeaponDesc(chars.join(''));
        }
      }
    }
  }

  /**
   * Exact port of hud.pyc drawBox(x, y, w, h, r, g, b, filled)
   * In OpenGL glOrtho(0, W, 0, H): quad goes from (x, y) to (x + w, y - h)
   */
  private drawBox(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    filled: boolean
  ): void {
    const ctx = this.ctx;
    const H = this.height;
    // OpenGL y1 = y, y2 = y - h -> Canvas cy1 = H - y, cy2 = H - (y - h) = H - y + h
    const cy1 = H - y;
    const cy2 = H - (y - h);
    const top = Math.min(cy1, cy2);
    const height = Math.abs(cy2 - cy1);
    const left = x;
    const color = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

    if (filled) {
      ctx.fillStyle = color;
      ctx.fillRect(left, top, w, height);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, top + 0.5, w, height);
    }
  }

  /**
   * Exact port of hud.pyc drawPrint(x, y, text) using GLUT_BITMAP_8_BY_13 style
   */
  private drawPrint(x: number, y: number, text: string): void {
    if (!text || text.length < 2) return;
    const code = text[0];
    const body = text.slice(1);
    const ctx = this.ctx;

    if (code === 'B') ctx.fillStyle = '#ff0000';
    else if (code === 'S') ctx.fillStyle = '#00ff00';
    else if (code === 'U') ctx.fillStyle = '#0000ff';
    else if (code === 'K') ctx.fillStyle = '#000000';
    else ctx.fillStyle = '#ffffff';

    ctx.font = '13px "Courier New", Consolas, monospace';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(body, x, this.height - y);
  }

  draw(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.clearRect(0, 0, w, h);

    const me = this.worldData.players.get(this.worldData.id);
    const hp = me ? me.hp : 100;
    const ep = me ? me.ep : 0;

    // 1. Vertical HP & EP bars (hud.pyc lines 144-151)
    if (this.worldData.id !== -1) {
      this.drawBox(10, 10, 20, -3 * hp, 1, 0.5, 0.5, true);
      this.drawBox(10, 10, 20, -3 * hp, 0, 0, 0, false);
      this.drawBox(40, 10, 20, -1 * ep, 0.5, 0.5, 1, true);
      this.drawBox(40, 10, 20, -1 * ep, 0, 0, 0, false);
    }

    // 2. Top-right weapon / block swatch (hud.pyc lines 154-164)
    if (this.worldData.weapon === 1) {
      const sz = this.blockMode ? 110 : 50;
      const bt = this.worldData.blocktex;
      const br = 0.1 * myord(bt[0]);
      const bg = 0.1 * myord(bt[1]);
      const bb = 0.1 * myord(bt[2]);
      this.drawBox(610, h, sz, sz, br, bg, bb, true);
      this.drawBox(610, h, sz, sz, 0, 0, 0, false);
    } else if (this.worldData.weapon === 2) {
      this.drawPrint(610, h - 20, 'NPrimary Weapon');
    } else {
      this.drawPrint(610, h - 20, 'NSatchel Charge');
    }

    // 3. CTF Flag & Team indicator (hud.pyc lines 167-192)
    if (this.worldData.playingCTF && this.worldData.id !== -1 && me) {
      if (me.flag !== 0) {
        ctx.fillStyle = me.flag === FLAG_RED ? '#ff0000' : '#0000ff';
        ctx.beginPath();
        ctx.moveTo(730, 10);
        ctx.lineTo(730, 40);
        ctx.lineTo(800, 25);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = me.flag === FLAG_RED ? '#ffff00' : '#00ffff';
        ctx.beginPath();
        ctx.moveTo(740, 20);
        ctx.lineTo(740, 30);
        ctx.lineTo(790, 25);
        ctx.closePath();
        ctx.fill();
      }
      if (this.worldData.projectileID === 0) {
        this.drawPrint(730, h - 70, 'BRed Team');
      } else {
        this.drawPrint(730, h - 70, 'UBlue Team');
      }
    }

    // 4. Chat box & 6 chat lines (hud.pyc lines 197-199)
    this.drawBox(0, h, 600, 110, 1, 1, 1, false);
    for (let i = 0; i < 6; i++) {
      this.drawPrint(10, h - 85 + 14 * i, this.chatText[i]);
    }

    // 5. Typing console + Scoreboard (only when Tab typing is open! hud.pyc lines 200-208)
    if (this.typing) {
      this.drawPrint(10, h - 100, `N>${this.typestr}|`);
      const n = this.worldData.players.size;
      this.drawBox(10, h - 150, 500, 14 * n + 20, 0, 0, 0, true);
      let i = 0;
      for (const p of this.worldData.players.values()) {
        this.drawPrint(20, h - 170 - 14 * i, `N${p.name} (${p.score})`);
        i++;
      }
    }

    // 6. FPS, HP, EP, Satchel text (hud.pyc lines 211-217)
    this.drawPrint(10, h - 125, `NFPS: ${Math.floor(this.fps)}`);
    this.drawPrint(10, 340, `BHP: ${Math.floor(hp)}/100`);
    this.drawPrint(10, 325, `UEP: ${Math.floor(ep)}/${Math.floor(this.worldData.max_ep)}`);
    if (this.worldData.have_bomb) {
      this.drawPrint(10, 360, 'N[SATCHEL CHARGE]');
    }

    // 7. In-game E Menu (hud.pyc lines 224-257)
    if (this.drawMenu) {
      const desc = this.getSelectedWeaponDesc();
      for (const m of this.menuItems) {
        const [rx, ry, rw, rh] = m.rect;
        if (m.type === MENU_BLOCKTEXTURE) {
          this.drawBox(
            rx, ry, rw, -rh,
            0.1 * myord(m.label[0]),
            0.1 * myord(m.label[1]),
            0.1 * myord(m.label[2]),
            true
          );
          this.drawBox(rx, ry, rw, -rh, 0, 0, 0, false);
        } else if (m.type === MENU_OUTLINE) {
          this.drawBox(rx, ry, rw, -rh, 1, 1, 1, false);
        } else if (m.type === MENU_WEAPONSELECT) {
          this.drawBox(rx, ry, rw, -rh, 1, 1, 1, true);
          if (this.selectedWeapon === m.label) {
            this.drawBox(rx, ry, rw, -rh, 1, 0, 0, false);
          } else {
            this.drawBox(rx, ry, rw, -rh, 0, 0, 0, false);
          }
          this.drawPrint(rx + 30, ry + 15, `K${m.label}`);
        } else if (m.type === MENU_WEAPONPARAM) {
          if (m.label === 'COST') {
            this.drawPrint(rx, ry + 15, `NCost: ${getProjectileCostFromDesc(desc).toFixed(2)}`);
          } else if (m.label === 'DESC') {
            this.drawPrint(rx, ry + 15, `NDesc: ${desc}`);
          }
        } else if (m.type === MENU_WEAPONOPTION && m.patch) {
          let selected = true;
          for (const [k, v] of Object.entries(m.patch)) {
            if (desc[Number(k)] !== v) selected = false;
          }
          this.drawBox(rx, ry, rw, -rh, 1, 1, 1, true);
          if (selected) {
            this.drawBox(rx, ry, rw, -rh, 1, 0, 0, false);
          } else {
            this.drawBox(rx, ry, rw, -rh, 0, 0, 0, false);
          }
          this.drawPrint(rx + 5, ry + 15, `K${m.label}`);
        } else if (m.type === MENU_TEXT) {
          this.drawPrint(rx + 20, ry + 15, `N${m.label}`);
        }
      }
    }

    // 8. Respawning text OR Crosshair (hud.pyc lines 260-276)
    if (this.worldData.dead_count > 0) {
      this.drawPrint(Math.floor(w / 2) - 45, Math.floor(h / 2) + 30, 'BRespawning...');
    } else {
      if (this.worldData.playingCTF) {
        ctx.strokeStyle = this.worldData.projectileID === 0 ? '#ff0000' : '#0000ff';
      } else {
        ctx.strokeStyle = '#00ff00';
      }
      ctx.lineWidth = 1;
      const vx = this.vmouse[0];
      const vy = h - this.vmouse[1];
      ctx.beginPath();
      ctx.moveTo(vx - 10, vy);
      ctx.lineTo(vx + 10, vy);
      ctx.moveTo(vx, vy - 10);
      ctx.lineTo(vx, vy + 10);
      ctx.stroke();
    }
  }
}
