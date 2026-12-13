import {
  getProjectileDamageFromDesc,
  getProjectileExplodeFromDesc,
  getProjectileSpeedFromDesc,
} from '../shared/projCalc.ts';
import { WP_WAR } from '../shared/protocol.ts';

export type SoundName =
  | 'bomb'
  | 'explode'
  | 'flag'
  | 'hardclick'
  | 'heavy'
  | 'land'
  | 'light'
  | 'medium'
  | 'peace'
  | 'rocket'
  | 'softclick'
  | 'war';

const ALL_SOUNDS: SoundName[] = [
  'bomb',
  'explode',
  'flag',
  'hardclick',
  'heavy',
  'land',
  'light',
  'medium',
  'peace',
  'rocket',
  'softclick',
  'war',
];

export class IFSound {
  private ctx: AudioContext | null = null;
  private buffers = new Map<SoundName, AudioBuffer>();
  private loading = false;
  muted = false;

  unlock(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (!this.loading && this.buffers.size === 0) {
      this.loading = true;
      void this.preloadAll();
    }
  }

  private async preloadAll(): Promise<void> {
    if (!this.ctx) return;
    await Promise.all(
      ALL_SOUNDS.map(async (name) => {
        try {
          const resp = await fetch(`./sound/${name}.wav`);
          if (!resp.ok) return;
          const ab = await resp.arrayBuffer();
          if (!this.ctx) return;
          const decoded = await this.ctx.decodeAudioData(ab);
          this.buffers.set(name, decoded);
        } catch {
          // Ignore missing/decode errors gracefully
        }
      })
    );
  }

  play(name: SoundName, volume = 0.6): void {
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const buf = this.buffers.get(name);
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(0);
  }

  playProjectileSoundFromDesc(desc: string): void {
    if (getProjectileExplodeFromDesc(desc) !== -1) {
      this.play('rocket', 0.65);
      return;
    }
    const score =
      (100 * getProjectileDamageFromDesc(desc)) /
      (30 + getProjectileSpeedFromDesc(desc));
    if (score < 50) {
      this.play('light', 0.5);
    } else if (score > 100) {
      this.play('heavy', 0.65);
    } else {
      this.play('medium', 0.55);
    }
  }

  playWarPeaceSound(wp: number): void {
    if (wp === WP_WAR) {
      this.play('war', 0.55);
    } else {
      this.play('peace', 0.55);
    }
  }
}
