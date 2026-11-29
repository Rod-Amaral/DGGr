// "Digital rain" skin background: columns of falling glyphs on a canvas behind
// the chat. Light on purpose: low frame rate, one canvas pixel per CSS pixel,
// stops when the page is hidden (requestAnimationFrame) and, with reduced
// motion, draws one still frame instead of animating.

import type { RainSpeed } from '../core/skins/model';
import { h } from './dom';

const GLYPHS = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:.=*+-<>¦';
const FPS: Record<RainSpeed, number> = { slow: 12, normal: 20, fast: 32 };
const CELL = 16;

export class DigitalRain {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private drops: number[] = [];
  private color = '#00ff41';
  private speed: RainSpeed = 'normal';
  private still = false;
  private raf = 0;
  private last = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(parent: HTMLElement) {
    this.canvas = h('canvas', { class: 'skin-rain', 'aria-hidden': 'true' });
    parent.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    this.resize();
  }

  configure(color: string, speed: RainSpeed, still: boolean): void {
    this.color = color;
    this.speed = speed;
    this.still = still;
    cancelAnimationFrame(this.raf);
    if (still) this.drawStill();
    else this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.canvas.remove();
  }

  private resize(): void {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const hgt = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    if (this.canvas.width === w && this.canvas.height === hgt) return;
    this.canvas.width = w;
    this.canvas.height = hgt;
    const rows = Math.ceil(hgt / CELL);
    this.drops = Array.from({ length: Math.ceil(w / CELL) }, () => -Math.floor(Math.random() * rows));
    if (this.still) this.drawStill();
  }

  private glyph(): string {
    return GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!;
  }

  private frame(time: number): void {
    this.raf = requestAnimationFrame((t) => this.frame(t));
    if (time - this.last < 1000 / FPS[this.speed]) return;
    this.last = time;
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height } = this.canvas;
    // Fade what's there (trails), then draw each column's next glyph.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.09)';
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = `${CELL - 2}px monospace`;
    ctx.textBaseline = 'top';
    const rows = Math.ceil(height / CELL);
    for (let i = 0; i < this.drops.length; i += 1) {
      const y = this.drops[i]!;
      if (y >= 0) {
        // The newest glyph of a column is brighter.
        ctx.fillStyle = '#d9ffe6';
        ctx.fillText(this.glyph(), i * CELL, y * CELL);
        if (y > 0) {
          ctx.fillStyle = this.color;
          ctx.fillText(this.glyph(), i * CELL, (y - 1) * CELL);
        }
      }
      this.drops[i] = y > rows && Math.random() > 0.96 ? -Math.floor(Math.random() * 20) : y + 1;
    }
  }

  private drawStill(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height } = this.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.font = `${CELL - 2}px monospace`;
    ctx.textBaseline = 'top';
    const rows = Math.ceil(height / CELL);
    for (let x = 0; x < width; x += CELL) {
      const len = 4 + Math.floor(Math.random() * 14);
      const end = Math.floor(Math.random() * (rows + len));
      for (let k = 0; k < len; k += 1) {
        ctx.globalAlpha = 1 - k / len;
        ctx.fillStyle = k === 0 ? '#d9ffe6' : this.color;
        ctx.fillText(this.glyph(), x, (end - k) * CELL);
      }
    }
    ctx.globalAlpha = 1;
  }
}
