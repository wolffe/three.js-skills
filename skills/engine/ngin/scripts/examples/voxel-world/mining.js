/**
 * Mining by hand. A voxel walk from the camera along the view finds the
 * first cell within reach, on the full grid or the half grid (leaves, reeds,
 * rock piles), and an outline marks it. Holding the left button breaks it
 * over the block's hardness, with a crack overlay that advances in five
 * stages; the cell becomes air through the world's edit store and a drop is
 * reported. Needs the pointer captured, so a click looks and a hold mines.
 */

import * as THREE from 'three/webgpu';
import { texture as tslTexture, uniform, uv, vec2 } from 'three/tsl';
import * as B from './blocks.js';
import { makeTexture } from '../../graphics/ProceduralTextures.js';

const REACH = 4.5;
const STAGES = 5;

/** Five crack stages in one strip, 16 texels a stage: dark lines that spread from the centre, cutout alpha. */
const crackStrip = () => {
  let state = 7;
  const rnd = () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  const lines = [];
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2;
    lines.push({ a, len: 3 + rnd() * 5, bend: (rnd() - 0.5) * 1.2, from: rnd() });
  }
  const canvas = document.createElement('canvas');
  canvas.width = 16 * STAGES;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, 16);
  ctx.fillStyle = 'rgba(10, 10, 12, 0.95)';
  for (let s = 1; s <= STAGES; s++) {
    const ox = (s - 1) * 16;
    const n = Math.round((lines.length * s) / STAGES);
    for (let i = 0; i < n; i++) {
      const L = lines[i];
      let x = 8 + Math.cos(L.a) * L.from * 2;
      let y = 8 + Math.sin(L.a) * L.from * 2;
      let a = L.a;
      const len = L.len * (0.6 + (0.4 * s) / STAGES);
      for (let k = 0; k < len; k++) {
        if (x >= 0 && x < 16 && y >= 0 && y < 16) ctx.fillRect(ox + Math.round(x), Math.round(y), 1, 1);
        x += Math.cos(a);
        y += Math.sin(a);
        a += L.bend * 0.3;
      }
    }
  }
  return makeTexture(canvas, { wrap: THREE.ClampToEdgeWrapping, mipmaps: false, filter: THREE.NearestFilter });
};

/**
 * @param {import('../../engine/Engine.js').Engine} engine
 * @param {{ blockAt: Function, microAt: Function, setCell: Function }} world
 * @param {{ isMouseDown: (b: number) => boolean, isPointerLocked: () => boolean }} input
 * @param {{ onBreak: (kind: 'b' | 'm', id: number, x: number, y: number, z: number) => void }} opts
 */
export const createMining = (engine, world, input, opts) => {
  /** The plate lift of a column (the mesher's jitter), so the outline and cracks sit on the lifted top. */
  const liftAt = opts.liftAt ?? (() => 0);
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)),
    new THREE.LineBasicNodeMaterial({ color: 0x0b0d0e, transparent: true, opacity: 0.85, depthTest: true, fog: false })
  );
  outline.visible = false;
  outline.renderOrder = 5;
  engine.add(outline);

  // One material, the stage a uniform that slides the strip: no shader rebuilds while mining.
  const strip = crackStrip();
  const stage = uniform(0);
  const crackMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const stripUv = vec2(uv().x.add(stage).div(STAGES), uv().y);
  const crackTex = tslTexture(strip, stripUv);
  crackMat.colorNode = crackTex;
  crackMat.opacityNode = crackTex.a;
  crackMat.polygonOffset = true;
  crackMat.polygonOffsetFactor = -2;
  const crack = new THREE.Mesh(new THREE.BoxGeometry(1.01, 1.01, 1.01), crackMat);
  crack.visible = false;
  crack.renderOrder = 4;
  engine.add(crack);
  let crackStage = -1;
  const setStage = (s) => {
    if (s === crackStage) return;
    crackStage = s;
    if (s < 0) {
      crack.visible = false;
      return;
    }
    stage.value = s;
    crack.visible = true;
  };

  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  /** The targeted cell, or null: kind, id, cell coordinates (half grid for 'm'), the face hit, world centre and size. */
  let target = null;
  let progress = 0;
  let lastKey = '';
  // The press must begin on a block: a button held since the sky, or since before capture, never mines.
  let wasDown = false;
  let armed = false;

  /**
   * Walk the half grid along the view. A filled half-grid cell is a hit; a
   * full block is a hit when its cell is solid (a slab only in its lower half).
   */
  const findTarget = () => {
    const cam = engine.camera;
    cam.getWorldPosition(origin);
    cam.getWorldDirection(dir);
    // Half-grid cell coordinates and the DDA state.
    let cx = Math.floor(origin.x * 2);
    let cy = Math.floor(origin.y * 2);
    let cz = Math.floor(origin.z * 2);
    const stepX = dir.x > 0 ? 1 : -1;
    const stepY = dir.y > 0 ? 1 : -1;
    const stepZ = dir.z > 0 ? 1 : -1;
    const tdx = Math.abs(1 / (dir.x * 2 || 1e-9));
    const tdy = Math.abs(1 / (dir.y * 2 || 1e-9));
    const tdz = Math.abs(1 / (dir.z * 2 || 1e-9));
    const fx = origin.x * 2 - cx;
    const fy = origin.y * 2 - cy;
    const fz = origin.z * 2 - cz;
    let tx = (dir.x > 0 ? 1 - fx : fx) * tdx;
    let ty = (dir.y > 0 ? 1 - fy : fy) * tdy;
    let tz = (dir.z > 0 ? 1 - fz : fz) * tdz;
    let face = [0, 0, 0];
    let t = 0;
    for (let i = 0; i < 40 && t < REACH; i++) {
      // Advance to the next cell boundary.
      if (tx < ty && tx < tz) {
        cx += stepX;
        t = tx;
        tx += tdx;
        face = [-stepX, 0, 0];
      } else if (ty < tz) {
        cy += stepY;
        t = ty;
        ty += tdy;
        face = [0, -stepY, 0];
      } else {
        cz += stepZ;
        t = tz;
        tz += tdz;
        face = [0, 0, -stepZ];
      }
      if (t > REACH) break;
      const mid = world.microAt(cx, cy, cz);
      if (mid && B.HARDNESS[mid] > 0) {
        return { kind: 'm', id: mid, x: cx, y: cy, z: cz, face, centre: new THREE.Vector3(cx * 0.5 + 0.25, cy * 0.5 + 0.25, cz * 0.5 + 0.25), size: 0.5 };
      }
      const bx = cx >> 1;
      const by = cy >> 1;
      const bz = cz >> 1;
      const bid = world.blockAt(bx, by, bz);
      if (bid && B.HARDNESS[bid] > 0) {
        const h = B.BLOCK_HEIGHT[bid];
        if (h >= 1 || (cy & 1) === 0) {
          // A surface block's top rides its column's plate: the box spans from the grid to that top.
          const top = h + (h >= 1 && world.blockAt(bx, by + 1, bz) === B.AIR ? liftAt(bx, bz) : 0);
          return { kind: 'b', id: bid, x: bx, y: by, z: bz, face, centre: new THREE.Vector3(bx + 0.5, by + top * 0.5, bz + 0.5), size: 1, height: top };
        }
      }
    }
    return null;
  };

  return {
    /** Tests: when true the game loop leaves the target and cracks as they are. */
    frozen: false,
    get target() {
      return target;
    },
    get progress() {
      return progress;
    },
    /** Break the current target at once (tests, or a tool later). */
    breakTarget() {
      if (!target) return false;
      const { kind, id, x, y, z } = target;
      world.setCell(kind, x, y, z, 0);
      opts.onBreak(kind, id, x, y, z);
      target = null;
      progress = 0;
      setStage(-1);
      outline.visible = false;
      return true;
    },
    /** `force` mines without the button, for tests. */
    update(dt, active, force = false) {
      target = active ? findTarget() : null;
      if (!target) {
        const down = input.isMouseDown(0) && input.isPointerLocked();
        if (down && !wasDown) armed = false;
        if (!down) armed = false;
        wasDown = down;
        outline.visible = false;
        setStage(-1);
        progress = 0;
        lastKey = '';
        return;
      }
      const k = `${target.kind}${target.x},${target.y},${target.z}`;
      if (k !== lastKey) {
        lastKey = k;
        progress = 0;
      }
      outline.visible = true;
      outline.position.copy(target.centre);
      outline.scale.set(target.size, target.kind === 'b' ? target.height ?? 1 : target.size, target.size);
      const down = input.isMouseDown(0) && input.isPointerLocked();
      if (down && !wasDown) armed = !!target;
      if (!down) armed = false;
      wasDown = down;
      const mining = force || (down && armed);
      if (mining && Number.isFinite(B.HARDNESS[target.id])) {
        progress += dt / B.HARDNESS[target.id];
        crack.position.copy(target.centre);
        crack.scale.copy(outline.scale).multiplyScalar(1.012);
        setStage(Math.min(STAGES - 1, Math.floor(progress * STAGES)));
        if (progress >= 1) this.breakTarget();
      } else {
        progress = 0;
        setStage(-1);
      }
    },
  };
};
