import type { DataManager } from './DataManager';
import { JELLY_PURE_RGB, rgbToCss } from './DataManager';
import type { JellyManager } from './JellyManager';
import type { Player } from './Player';
import type { BuiltWorld } from './WorldBuilder';

export class MinimapRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private expanded = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  toggleSize(): boolean {
    this.expanded = !this.expanded;
    return this.expanded;
  }

  isExpanded(): boolean {
    return this.expanded;
  }

  render(
    world: BuiltWorld,
    player: Player,
    jellyManager: JellyManager,
    data: DataManager,
    elapsed: number
  ): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, w, h);

    // Chocolate sea backdrop
    ctx.fillStyle = '#3b1c0e';
    ctx.fillRect(0, 0, w, h);

    const b = world.mapBounds;
    const spanX = Math.max(10, b.maxX - b.minX);
    const spanZ = Math.max(10, b.maxZ - b.minZ);
    const pad = 12;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);

    const toMini = (wx: number, wz: number): [number, number] => {
      // Match isometric camera orientation cleanly
      const mx = w - pad - (wx - b.minX) * scale;
      const my = h - pad - (wz - b.minZ) * scale;
      return [mx, my];
    };

    // Draw cookie walkable footprint grid
    ctx.fillStyle = '#d9a468';
    ctx.strokeStyle = '#9c6631';
    ctx.lineWidth = 1;
    const [x0, y0] = toMini(b.maxX, b.maxZ);
    const [x1, y1] = toMini(b.minX, b.minZ);
    ctx.beginPath();
    ctx.roundRect(x0, y0, x1 - x0, y1 - y0, 10);
    ctx.fill();
    ctx.stroke();

    // Milk puddles
    ctx.fillStyle = '#f1f8ff';
    for (const mp of world.milkPuddles) {
      if (!mp.active) continue;
      const [mx, my] = toMini(mp.position.x, mp.position.z);
      ctx.beginPath();
      ctx.arc(mx, my, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Machines
    for (const m of world.machines) {
      const [mx, my] = toMini(m.root.position.x, m.root.position.z);
      ctx.fillStyle = rgbToCss(JELLY_PURE_RGB[m.color]);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(mx - 4, my - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    }

    // Edible Jellies
    for (const j of jellyManager.jellies) {
      const [mx, my] = toMini(j.pos.x, j.pos.z);
      ctx.fillStyle = rgbToCss(JELLY_PURE_RGB[j.color]);
      ctx.beginPath();
      ctx.arc(mx, my, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Weighing Scale Goal (pulsing golden ring)
    const [sx, sy] = toMini(world.scaleBasePos.x, world.scaleBasePos.z);
    const pulse = 6 + Math.sin(elapsed * 5) * 2;
    ctx.strokeStyle = data.isClearConditionMet() ? '#5ef27b' : '#ffd166';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(sx, sy, pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(sx, sy, 4, 0, Math.PI * 2);
    ctx.fill();

    // Player arrow (MinimapArrow.cs)
    const [px, py] = toMini(player.root.position.x, player.root.position.z);
    ctx.save();
    ctx.translate(px, py);
    // Extract player yaw from quaternion
    const q = player.root.quaternion;
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
    ctx.rotate(yaw + Math.PI);

    ctx.fillStyle = rgbToCss(data.currentColor);
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
