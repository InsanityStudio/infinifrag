// Interactive 8x8 Sprite Editor (1:1 port of spriteEditor.pyc)
import { DEFAULT_SPRITE, SPRITE_COLORS } from '../shared/protocol.ts';

const PALETTE_KEYS = ['r', 'y', 'c', 'b', 'g', 'f', 'p', 'u', 'w', '1', '2', 'x'] as const;

export class SpriteEditorWidget {
  private desc: string[];
  private activeColor = 'r';
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private strInput: HTMLInputElement;
  private painting = false;
  private eraseMode = false;

  constructor(
    container: HTMLElement,
    initialSprite: string,
    private onChange: (sprite: string) => void
  ) {
    const clean =
      initialSprite.length === 64 ? initialSprite : DEFAULT_SPRITE;
    this.desc = clean.split('');

    const wrap = document.createElement('div');
    wrap.className = 'se-wrap';
    wrap.innerHTML = `
      <canvas class="se-canvas" width="224" height="224"></canvas>
      <div class="se-palette"></div>
      <div class="se-controls">
        <input class="se-string" type="text" maxlength="64" value="${clean}" title="64-character sprite string" />
        <button type="button" class="se-btn" data-act="default">Default</button>
        <button type="button" class="se-btn" data-act="clear">Clear</button>
      </div>
      <div class="se-hint">Left-click to paint · Right-click to erase</div>
    `;
    container.appendChild(wrap);

    this.canvas = wrap.querySelector('.se-canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.strInput = wrap.querySelector('.se-string')!;

    const paletteEl = wrap.querySelector('.se-palette')!;
    for (const k of PALETTE_KEYS) {
      const [r, g, b] = SPRITE_COLORS[k];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `se-swatch ${k === this.activeColor ? 'active' : ''}`;
      btn.style.background =
        k === 'x'
          ? 'repeating-conic-gradient(#2a2a2a 0% 25%, #161616 0% 50%) 50% / 10px 10px'
          : `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
      btn.title = k === 'x' ? 'Transparent (x)' : `Color '${k}'`;
      btn.addEventListener('click', () => {
        this.activeColor = k;
        paletteEl.querySelectorAll('.se-swatch').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
      });
      paletteEl.appendChild(btn);
    }

    const paintAt = (ev: MouseEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = Math.floor(((ev.clientX - rect.left) / rect.width) * 8);
      const y = Math.floor(((ev.clientY - rect.top) / rect.height) * 8);
      if (x < 0 || x >= 8 || y < 0 || y >= 8) return;
      const idx = y * 8 + x;
      this.desc[idx] = this.eraseMode ? 'x' : this.activeColor;
      this.sync();
    };

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.painting = true;
      this.eraseMode = e.button === 2;
      paintAt(e);
    });
    window.addEventListener('mouseup', () => {
      this.painting = false;
    });
    this.canvas.addEventListener('mousemove', (e) => {
      if (this.painting) paintAt(e);
    });

    this.strInput.addEventListener('input', () => {
      const v = this.strInput.value;
      if (v.length === 64) {
        this.desc = v.split('');
        this.draw();
        this.onChange(v);
      }
    });

    wrap.querySelector('[data-act="default"]')?.addEventListener('click', () => {
      this.desc = DEFAULT_SPRITE.split('');
      this.sync();
    });
    wrap.querySelector('[data-act="clear"]')?.addEventListener('click', () => {
      this.desc = Array(64).fill('x');
      this.sync();
    });

    this.draw();
  }

  getValue(): string {
    return this.desc.join('');
  }

  private sync(): void {
    const val = this.desc.join('');
    this.strInput.value = val;
    this.draw();
    this.onChange(val);
  }

  private draw(): void {
    const cell = this.canvas.width / 8;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const ch = this.desc[y * 8 + x];
        if (ch === 'x') {
          this.ctx.fillStyle = (x + y) % 2 === 0 ? '#1c202a' : '#14171f';
        } else {
          const [r, g, b] = SPRITE_COLORS[ch] ?? [1, 1, 1];
          this.ctx.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
        }
        this.ctx.fillRect(x * cell, y * cell, cell, cell);
        this.ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        this.ctx.strokeRect(x * cell + 0.5, y * cell + 0.5, cell - 1, cell - 1);
      }
    }
  }
}
