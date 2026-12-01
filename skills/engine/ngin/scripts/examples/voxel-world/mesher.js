/**
 * Culled-face mesher with baked ambient occlusion. One chunk becomes one
 * opaque buffer and one water buffer; only faces that touch air (or water,
 * for solids) are emitted. Partial blocks (slabs, the glow plant) are
 * shorter in their cell and never hide a neighbour. Water tops beside land
 * take the foam tile. Pure JS so it runs in the worker.
 */

import * as B from './blocks.js';
import { hash2 } from './noise.js';
import { CHUNK, HEIGHT, PAD, PW, index } from './terrain.js';

/**
 * Column jitter: every column (x, z) carries one small vertical offset, up to a
 * quarter of a slab, and its exposed surface moves as a flat plate: the top of
 * the highest full block, and every partial block or decal resting on it. The
 * blocks below keep the grid. Neighbouring columns differ, so the mesher emits
 * the side strip a plate exposes above a lower neighbour instead of culling it.
 * Water stays flat; the colliders are built from the same vertices.
 */
const JITTER_UP = 0.125;
const JITTER_DOWN = 0.1;
export const jitterAt = (wx, wz, seed) => {
  const r = hash2(wx, wz, seed + 211);
  return r < 0.5 ? -JITTER_DOWN * (1 - r * 2) : JITTER_UP * ((r - 0.5) * 2);
};

/** UV extent of one cell and of the tile inside it; the gutters around the tile are its own wrap. */
const CELL = B.CELL_PX / B.ATLAS_PX;
const CELL_V = B.CELL_PX / (B.ATLAS_ROWS * B.CELL_PX);
const TILE_UV = B.TILE_PX / B.ATLAS_PX;
const TILE_UV_V = B.TILE_PX / (B.ATLAS_ROWS * B.CELL_PX);
const GUTTER_UV = B.GUTTER_PX / B.ATLAS_PX;
const GUTTER_UV_V = B.GUTTER_PX / (B.ATLAS_ROWS * B.CELL_PX);
/** Vertex AO levels: corners never go below 62 % so overcast light still reads. */
const AO_CURVE = [0.72, 0.84, 0.93, 1];
const WATER_DROP = 0.125;

/** [+x, -x, +y, -y, +z, -z]: normal, corners (CCW from outside), uv per corner, shade. */
const FACES = [
  { n: [1, 0, 0], v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], uv: [[0, 0], [0, 1], [1, 1], [1, 0]], shade: 0.9 },
  { n: [-1, 0, 0], v: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], uv: [[0, 0], [0, 1], [1, 1], [1, 0]], shade: 0.9 },
  { n: [0, 1, 0], v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 1 },
  { n: [0, -1, 0], v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.7 },
  { n: [0, 0, 1], v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.84 },
  { n: [0, 0, -1], v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]], shade: 0.84 },
];

const inside = (x, y, z) => y >= 0 && y < HEIGHT && x >= 0 && x < PW && z >= 0 && z < PW;
const opaqueAt = (blocks, x, y, z) => (inside(x, y, z) ? B.OPAQUE[blocks[index(x, y, z)]] : 0);
const blockAt = (blocks, x, y, z) => (inside(x, y, z) ? blocks[index(x, y, z)] : B.AIR);

const makeBuffers = () => ({ pos: [], nrm: [], uv: [], col: [], idx: [], count: 0 });

const pack = (b) => ({
  positions: new Float32Array(b.pos),
  normals: new Float32Array(b.nrm),
  uvs: new Float32Array(b.uv),
  colors: new Float32Array(b.col),
  indices: new Uint32Array(b.idx),
});

/** Vertex AO: 0 (darkest corner) .. 3 (open); `solid(x, y, z)` says what occludes. */
const vertexAO = (solid, x, y, z, face, corner) => {
  const n = face.n;
  const nx = x + n[0];
  const ny = y + n[1];
  const nz = z + n[2];
  // The two tangent axes are the ones the normal does not use.
  const ax = corner[0] ? 1 : -1;
  const ay = corner[1] ? 1 : -1;
  const az = corner[2] ? 1 : -1;
  let s1;
  let s2;
  let c;
  if (n[0] !== 0) {
    s1 = solid(nx, ny + ay, nz);
    s2 = solid(nx, ny, nz + az);
    c = solid(nx, ny + ay, nz + az);
  } else if (n[1] !== 0) {
    s1 = solid(nx + ax, ny, nz);
    s2 = solid(nx, ny, nz + az);
    c = solid(nx + ax, ny, nz + az);
  } else {
    s1 = solid(nx + ax, ny, nz);
    s2 = solid(nx, ny + ay, nz);
    c = solid(nx + ax, ny + ay, nz);
  }
  return s1 && s2 ? 0 : 3 - (s1 + s2 + c);
};

/**
 * One quad. `height` below 1 makes a partial block's face: the top drops to
 * that height and the side faces are cropped to the lower part of their tile.
 */
const emitFace = (buf, x, y, z, face, tile, ao, yDrop = 0, height = 1, tint = 1, liftTop = 0, liftBottom = 0) => {
  const base = buf.count;
  const tu = (tile % B.ATLAS_COLS) * CELL + GUTTER_UV;
  const tv = ((tile / B.ATLAS_COLS) | 0) * CELL_V + GUTTER_UV_V;
  const sideScale = face.n[1] === 0 ? height : 1;
  for (let k = 0; k < 4; k++) {
    const v = face.v[k];
    const lift = v[1] ? liftTop : liftBottom;
    buf.pos.push(x + v[0] - PAD, y + v[1] * height - (v[1] ? yDrop : 0) + lift, z + v[2] - PAD);
    buf.nrm.push(face.n[0], face.n[1], face.n[2]);
    buf.uv.push(tu + face.uv[k][0] * TILE_UV, tv + face.uv[k][1] * TILE_UV_V * sideScale);
    // Without AO (water) the colour channel carries `tint`: the shader reads it as the foam mask.
    const light = ao ? face.shade * AO_CURVE[ao[k]] : tint;
    buf.col.push(light, light, light);
  }
  if (!ao || ao[0] + ao[2] >= ao[1] + ao[3]) {
    buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  } else {
    buf.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
  }
  buf.count += 4;
};

const MW = PW * 2;
const MH = HEIGHT * 2;

/** One quad of a half-grid cell. A half cell shows one quarter of its tile, picked by parity, so texels stay the ground's size. */
const emitMicroFace = (buf, mx, my, mz, face, tile, ao) => {
  const base = buf.count;
  const tu = (tile % B.ATLAS_COLS) * CELL + GUTTER_UV;
  const tv = ((tile / B.ATLAS_COLS) | 0) * CELL_V + GUTTER_UV_V;
  const qu = (face.n[1] !== 0 ? mx : face.n[0] !== 0 ? mz : mx) & 1;
  const qv = (face.n[1] !== 0 ? mz : my) & 1;
  for (let k = 0; k < 4; k++) {
    const v = face.v[k];
    buf.pos.push((mx + v[0]) * 0.5 - PAD, (my + v[1]) * 0.5, (mz + v[2]) * 0.5 - PAD);
    buf.nrm.push(face.n[0], face.n[1], face.n[2]);
    buf.uv.push(tu + (qu + face.uv[k][0]) * 0.5 * TILE_UV, tv + (qv + face.uv[k][1]) * 0.5 * TILE_UV_V);
    const light = face.shade * AO_CURVE[ao[k]];
    buf.col.push(light, light, light);
  }
  if (ao[0] + ao[2] >= ao[1] + ao[3]) {
    buf.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  } else {
    buf.idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
  }
  buf.count += 4;
};

/**
 * @param {Uint8Array} blocks padded chunk from generateChunk
 * @param {Uint8Array | null} micro the half-grid layer from generateChunk, or null
 * @param {number} [cx] chunk x, for the column jitter (omit for a flat mesh)
 * @param {number} [cz]
 * @param {number} [seed]
 */
export const meshChunk = (blocks, micro = null, cx = null, cz = null, seed = 0) => {
  const opaque = makeBuffers();
  const cutout = makeBuffers();
  const glass = makeBuffers();
  const water = makeBuffers();
  const ao = [0, 0, 0, 0];
  const solidFull = (x, y, z) => opaqueAt(blocks, x, y, z);
  const microAt = (mx, my, mz) => (mx >= 0 && mx < MW && mz >= 0 && mz < MW && my >= 0 && my < MH ? micro[(mx * MW + mz) * MH + my] : 0);
  /** The ground fills this micro cell: inside a full opaque block, or the lower half of a slab. */
  const groundFills = (mx, my, mz) => {
    const id = blockAt(blocks, mx >> 1, my >> 1, mz >> 1);
    if (B.OPAQUE[id]) return 1;
    const h = B.BLOCK_HEIGHT[id];
    return id !== B.AIR && id !== B.WATER && h >= 0.5 && h < 1 && (my & 1) === 0 && !B.DECAL[id] ? 1 : 0;
  };
  /** A micro cell occludes when it is filled, or lies inside a full opaque block. */
  const solidMicro = (mx, my, mz) => {
    if (my < 0 || my >= MH) return 0;
    if (microAt(mx, my, mz)) return 1;
    return groundFills(mx, my, mz);
  };
  /** For a solid cell: a cutout or glass neighbour does not hide its face; for a cutout or glass cell: any neighbour does. */
  const hidesMicro = (mx, my, mz, selfSoft) => {
    if (my < 0 || my >= MH) return 0;
    const nid = microAt(mx, my, mz);
    if (nid) return selfSoft || (!B.CUTOUT[nid] && !B.GLASS[nid]) ? 1 : 0;
    return groundFills(mx, my, mz);
  };
  const ox = cx === null ? 0 : cx * CHUNK - PAD;
  const oz = cz === null ? 0 : cz * CHUNK - PAD;
  // One offset per padded column; zero when meshing without a chunk position.
  const lifts = new Float32Array(PW * PW);
  if (cx !== null) {
    for (let lx = 0; lx < PW; lx++) for (let lz = 0; lz < PW; lz++) lifts[lx * PW + lz] = jitterAt(ox + lx, oz + lz, seed);
  }
  // A column with something standing on it (a trunk, a boulder) keeps its plate at the grid, so nothing floats or sinks.
  if (micro) {
    for (let lx = 0; lx < PW; lx++) {
      for (let lz = 0; lz < PW; lz++) {
        let top = HEIGHT - 1;
        while (top >= 0 && !opaqueAt(blocks, lx, top, lz)) top--;
        const my = (top + 1) * 2;
        if (my >= MH) continue;
        const c00 = ((lx * 2) * MW + lz * 2) * MH + my;
        const c10 = ((lx * 2 + 1) * MW + lz * 2) * MH + my;
        if (micro[c00] || micro[c00 + MH] || micro[c10] || micro[c10 + MH]) lifts[lx * PW + lz] = 0;
      }
    }
  }
  const liftOf = (lx, lz) => (lx < 0 || lz < 0 || lx >= PW || lz >= PW ? 0 : lifts[lx * PW + lz]);
  /** A full block whose top is exposed: nothing opaque directly above it. */
  const isSurface = (lx, y, lz) => {
    const id = blockAt(blocks, lx, y, lz);
    return B.OPAQUE[id] === 1 && B.BLOCK_HEIGHT[id] >= 1 && !opaqueAt(blocks, lx, y + 1, lz);
  };
  /** World-space top edge of the block at (lx, y, lz) once its column lift is applied. */
  const topEdgeOf = (lx, y, lz) => {
    const id = blockAt(blocks, lx, y, lz);
    const h = B.BLOCK_HEIGHT[id];
    if (h < 1) return y + h + liftOf(lx, lz);
    return y + 1 + (isSurface(lx, y, lz) ? liftOf(lx, lz) : 0);
  };

  for (let x = PAD; x < PAD + CHUNK; x++) {
    for (let z = PAD; z < PAD + CHUNK; z++) {
      const column = index(x, 0, z);
      const lift = lifts[x * PW + z];
      for (let y = 0; y < HEIGHT; y++) {
        const id = blocks[column + y];
        if (id === B.AIR) continue;

        if (id === B.WATER) {
          if (blockAt(blocks, x, y + 1, z) !== B.AIR) continue;
          // A thin surf line: water beside land at its own level takes the foam tile.
          const shore =
            opaqueAt(blocks, x + 1, y, z) || opaqueAt(blocks, x - 1, y, z) ||
            opaqueAt(blocks, x, y, z + 1) || opaqueAt(blocks, x, y, z - 1);
          emitFace(water, x, y, z, FACES[2], shore ? B.TILE.foam : B.TILE.water, null, WATER_DROP, 1, shore ? 1 : 0);
          continue;
        }

        const tiles = B.FACE_TILES[id];
        const height = B.BLOCK_HEIGHT[id];
        const partial = height < 1;
        // Partial blocks and decals ride the plate whole; a full surface block lifts its top edge only.
        const surface = !partial && isSurface(x, y, z);
        const liftTop = partial || surface ? lift : 0;
        const liftBottom = partial ? lift : 0;
        if (B.DECAL[id]) {
          // A decal is its top face alone, lying on whatever it grew on.
          for (let k = 0; k < 4; k++) ao[k] = vertexAO(solidFull, x, y - 1, z, FACES[2], FACES[2].v[k]);
          emitFace(opaque, x, y, z, FACES[2], tiles[2], ao, 0, height, 1, liftTop, liftBottom);
          continue;
        }
        const myTop = y + height + liftTop;
        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nx = x + face.n[0];
          const ny = y + face.n[1];
          const nz = z + face.n[2];
          if (f === 2) {
            if (!partial && opaqueAt(blocks, nx, ny, nz)) continue;
          } else if (f === 3) {
            if (opaqueAt(blocks, nx, ny, nz)) continue;
          } else {
            // A side hides behind a full neighbour, unless that neighbour is a surface
            // block whose lifted top sits below our top edge: then the strip between shows.
            const nid = blockAt(blocks, nx, ny, nz);
            if (B.OPAQUE[nid]) {
              if (!(isSurface(nx, ny, nz) && topEdgeOf(nx, ny, nz) < myTop - 1e-4)) continue;
            }
          }
          // A partial top sits inside its cell, so its occluders are the blocks beside it, not above.
          const aoY = partial && f === 2 ? y - 1 : y;
          for (let k = 0; k < 4; k++) ao[k] = vertexAO(solidFull, x, aoY, z, face, face.v[k]);
          emitFace(opaque, x, y, z, face, tiles[f], ao, 0, height, 1, liftTop, liftBottom);
        }
      }
    }
  }

  // The half grid: trees and boulders. Cells buried in a full block are skipped; a face
  // hides behind a filled neighbour cell or a full block.
  if (micro) {
    for (let mx = PAD * 2; mx < (PAD + CHUNK) * 2; mx++) {
      for (let mz = PAD * 2; mz < (PAD + CHUNK) * 2; mz++) {
        const col = (mx * MW + mz) * MH;
        for (let my = 0; my < MH; my++) {
          const id = micro[col + my];
          if (!id || groundFills(mx, my, mz)) continue;
          const tiles = B.FACE_TILES[id];
          const cut = B.CUTOUT[id] === 1;
          const gl = B.GLASS[id] === 1;
          const target = gl ? glass : cut ? cutout : opaque;
          for (let f = 0; f < 6; f++) {
            const face = FACES[f];
            if (hidesMicro(mx + face.n[0], my + face.n[1], mz + face.n[2], cut || gl)) continue;
            for (let k = 0; k < 4; k++) ao[k] = vertexAO(solidMicro, mx, my, mz, face, face.v[k]);
            emitMicroFace(target, mx, my, mz, face, tiles[f], ao);
          }
        }
      }
    }
  }

  return { opaque: pack(opaque), cutout: pack(cutout), glass: pack(glass), water: pack(water) };
};
