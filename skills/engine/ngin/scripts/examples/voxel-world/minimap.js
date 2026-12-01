/**
 * Minimap overlay: a worker paints the terrain around the player, the main
 * thread draws the player heading and marks on top. North is up.
 */

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ seed: number, size?: number, scale?: number }} opts
 */
export const createMinimap = (canvas, opts) => {
  const { seed } = opts;
  const size = opts.size ?? 144;
  const scale = opts.scale ?? 2;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let busy = false;
  /** @type {{ x: number, z: number } | null} */
  let pending = null;
  /** @type {ImageData | null} */
  let image = null;
  let imageX = 0;
  let imageZ = 0;
  let lastX = Infinity;
  let lastZ = Infinity;
  let px = 0;
  let pz = 0;
  let heading = 0;
  /** @type {{ x: number, z: number, color: string }[]} */
  const marks = [];

  const request = (x, z) => {
    if (busy) {
      pending = { x, z };
      return;
    }
    busy = true;
    worker.postMessage({ type: 'map', x, z, size, scale, seed });
  };

  const draw = () => {
    ctx.clearRect(0, 0, size, size);
    if (!image) return;
    // The image is centred on (imageX, imageZ); shift it so the player stays centred.
    const ox = -(px - imageX) / scale;
    const oz = -(pz - imageZ) / scale;
    ctx.putImageData(image, Math.round(ox), Math.round(oz));
    const half = size / 2;
    for (const m of marks) {
      const mx = half + (m.x - px) / scale;
      const mz = half + (m.z - pz) / scale;
      if (mx < 2 || mz < 2 || mx > size - 2 || mz > size - 2) continue;
      ctx.fillStyle = m.color;
      ctx.fillRect(Math.round(mx) - 2, Math.round(mz) - 2, 4, 4);
    }
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(heading);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  worker.onmessage = ({ data }) => {
    busy = false;
    image = new ImageData(new Uint8ClampedArray(data.pixels), data.size, data.size);
    imageX = data.x;
    imageZ = data.z;
    draw();
    if (pending) {
      const p = pending;
      pending = null;
      request(p.x, p.z);
    }
  };

  return {
    /**
     * @param {number} x player x
     * @param {number} z player z
     * @param {number} yaw heading in radians, 0 = north (-z), clockwise positive
     */
    update(x, z, yaw) {
      px = x;
      pz = z;
      heading = yaw;
      if (Math.hypot(x - lastX, z - lastZ) > 12) {
        lastX = x;
        lastZ = z;
        request(x, z);
      }
      draw();
    },
    addMark(x, z, color) {
      marks.push({ x, z, color });
    },
    dispose() {
      worker.terminate();
    },
  };
};
