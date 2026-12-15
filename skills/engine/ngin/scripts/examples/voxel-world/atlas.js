/**
 * The block atlases, painted at boot from the engine's procedural 16-texel
 * generators: 4 x 8 cells of 128 px, each holding a 64 px tile stamped 3 x 3
 * so the 32 px gutters wrap the tile around itself and mipmaps can be
 * filtered trilinearly without pulling in the next tile. Three textures
 * share the layout: colour, roughness per texel, and emission (only the
 * glowing plant is lit).
 */

import * as THREE from 'three/webgpu';
import { makeTexture, noiseTexture, rustyMetalTexture } from '../../graphics/ProceduralTextures.js';
import { ATLAS_COLS, ATLAS_PX, ATLAS_ROWS, CELL_PX, GUTTER_PX, TILE, TILE_PX } from './blocks.js';

const T = TILE_PX;

const EARTH = [[96, 74, 52], [82, 62, 44], [108, 84, 60], [70, 54, 40], [90, 70, 50]];
const BASALT = [[70, 70, 72], [58, 58, 60], [82, 80, 80], [48, 48, 50]];
const BLACK_SAND = [[46, 44, 46], [38, 36, 38], [54, 52, 52], [32, 30, 32]];
const BARK = [[78, 54, 40], [64, 44, 32], [88, 62, 46], [54, 38, 28]];
const HEARTWOOD = [[150, 118, 80], [134, 104, 70], [164, 130, 90]];
const NEEDLES = [[40, 72, 54], [32, 60, 46], [46, 82, 62], [28, 52, 40], [42, 76, 56]];
const SNOW = [[236, 240, 244], [226, 232, 238], [244, 246, 250], [218, 226, 234]];
const GRAVEL = [[128, 122, 116], [108, 104, 100], [144, 136, 128], [96, 92, 90], [118, 112, 108]];
const BEDROCK = [[52, 52, 54], [42, 42, 44], [62, 60, 62], [34, 34, 36]];
const WATER = [[18, 30, 40], [14, 24, 34], [22, 36, 46]];
const DEAD_BARK = [[118, 112, 104], [104, 98, 90], [130, 124, 114], [90, 86, 80]];
const DEAD_HEART = [[140, 130, 116], [124, 116, 104], [152, 142, 126]];
const MOSS = [[86, 98, 62], [72, 84, 52], [96, 108, 70], [62, 74, 46], [90, 100, 66]];
const CONCRETE = [[128, 126, 122], [112, 110, 106], [140, 138, 132], [100, 98, 96]];
const CONCRETE_DARK = [[74, 74, 76], [62, 62, 64], [84, 82, 82], [52, 52, 54]];
/** Mostly dark lichen; one texel in six is the organ that glows, mid teal by day and lit at night. */
const GLOW_PLANT = [[26, 42, 46], [20, 34, 38], [32, 50, 54], [24, 40, 42], [30, 46, 50], [78, 150, 128]];
const FOAM = [[226, 232, 236], [206, 216, 224], [238, 242, 246], [190, 204, 214]];
/** Weathered erratic: paler than the bedrock, a little warm, lichen-flecked. */
const BOULDER = [[96, 94, 90], [82, 80, 76], [108, 104, 98], [70, 68, 66], [112, 114, 102], [88, 86, 84]];
const LEAVES_DEAD = [[112, 96, 70], [96, 82, 60], [124, 108, 80], [84, 72, 54], [104, 90, 66]];
const LICHEN_SHELF = [[168, 178, 150], [150, 160, 134], [182, 190, 166], [136, 146, 122]];
const BLADDER = [[150, 214, 200], [128, 196, 182], [170, 228, 216], [110, 176, 164], [196, 242, 232]];
const CHIMNEY = [[40, 38, 40], [32, 30, 32], [50, 48, 48], [26, 24, 26], [62, 56, 50]];
const REED = [[214, 206, 186], [196, 188, 170], [226, 220, 200], [180, 172, 156]];
const FUNGUS = [[172, 132, 70], [150, 114, 60], [190, 150, 84], [128, 96, 52]];
const CRYSTAL = [[150, 222, 206], [120, 200, 184], [186, 240, 228], [96, 176, 160], [210, 248, 240]];

/**
 * Roughness per texel, 0 shiny .. 1 matte, from the colour tile. `lum` is the
 * texel's luminance 0..1, `grain` a hash of its position 0..1.
 */
const MATTE = () => 1;
const ROUGHNESS = {
  dirt: (lum) => (lum > 0.3 ? 0.74 : 1),
  stone: () => 0.9,
  blackSand: (lum, grain) => (grain > 0.94 ? 0.28 : 1),
  logSide: MATTE,
  logTop: MATTE,
  needles: MATTE,
  snowTop: (lum, grain) => (grain > 0.88 ? 0.22 : 0.6),
  gravel: () => 0.92,
  bedrock: () => 0.95,
  water: () => 0.18,
  deadSide: MATTE,
  deadTop: MATTE,
  mossTop: MATTE,
  concrete: () => 0.9,
  concreteDark: () => 0.95,
  rust: (lum) => (lum > 0.4 ? 0.55 : 0.85),
  glow: (lum) => (lum > 0.45 ? 0.4 : 0.9),
  foam: () => 0.8,
  boulder: (lum) => (lum > 0.42 ? 0.78 : 0.9),
  leavesDead: MATTE,
  lichenShelf: MATTE,
  bladder: (lum) => (lum > 0.8 ? 0.3 : 0.6),
  chimney: () => 0.92,
  reed: () => 0.8,
  fungus: () => 0.7,
  crystal: (lum) => (lum > 0.8 ? 0.1 : 0.25),
};

const texelHash = (x, y) => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y + 1, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

const luminance = (data, i) => (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;

/**
 * @returns {{ map: THREE.CanvasTexture, roughnessMap: THREE.CanvasTexture, emissiveMap: THREE.CanvasTexture }}
 */
export const createBlockAtlas = () => {
  const sheet = () => {
    const c = document.createElement('canvas');
    c.width = ATLAS_PX;
    c.height = ATLAS_ROWS * CELL_PX;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    return { canvas: c, ctx };
  };
  const colour = sheet();
  const rough = sheet();
  const emissive = sheet();
  emissive.ctx.fillStyle = '#000';
  emissive.ctx.fillRect(0, 0, emissive.canvas.width, emissive.canvas.height);

  const noise = (seed, palette, extra = {}) => noiseTexture({ size: T, seed, palette, ...extra }).image;

  /** A 64 px tile canvas: the source as is, rotated a quarter turn, or with a cap strip. */
  const compose = (image, { rotate = false, cap = null } = {}) => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = T;
    const c = tile.getContext('2d', { willReadFrequently: true });
    c.imageSmoothingEnabled = false;
    if (rotate) {
      c.translate(T / 2, T / 2);
      c.rotate(Math.PI / 2);
      c.drawImage(image, -T / 2, -T / 2, T, T);
      c.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      c.drawImage(image, 0, 0, T, T);
    }
    if (cap) c.drawImage(cap, 0, 0, T, 16, 0, 0, T, 16);
    return tile;
  };

  /** Derived grey tiles from a colour tile, through `rule(lum, grain, x, y)`; the cap rows follow the cap's rule. */
  const derive = (tile, rule, capRule, paint) => {
    const out = document.createElement('canvas');
    out.width = out.height = T;
    const c = out.getContext('2d', { willReadFrequently: true });
    const src = tile.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, T, T).data;
    const img = c.createImageData(T, T);
    for (let y = 0; y < T; y++) {
      for (let x = 0; x < T; x++) {
        const i = (y * T + x) * 4;
        const r = (capRule && y < 16 ? capRule : rule)(luminance(src, i), texelHash(x >> 2, y >> 2));
        paint(img.data, i, r, src);
      }
    }
    c.putImageData(img, 0, 0);
    return out;
  };
  const greyPaint = (data, i, r) => {
    const v = Math.round(Math.max(0, Math.min(1, r)) * 255);
    data[i] = data[i + 1] = data[i + 2] = v;
    data[i + 3] = 255;
  };

  /** Stamp a tile 3 x 3 into its cell: the centre is the tile, the gutters are its wrapped neighbours. */
  const stamp = (target, index, tile) => {
    const col = index % ATLAS_COLS;
    const row = (index / ATLAS_COLS) | 0;
    // Cell row 0 is at the bottom of the UV space, so at the bottom of the canvas.
    const x0 = col * CELL_PX;
    const y0 = (ATLAS_ROWS - 1 - row) * CELL_PX;
    target.save();
    target.beginPath();
    target.rect(x0, y0, CELL_PX, CELL_PX);
    target.clip();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        target.drawImage(tile, x0 + GUTTER_PX + dx * T, y0 + GUTTER_PX + dy * T);
      }
    }
    target.restore();
  };
  /** Cutouts: which texels exist, by the tile's luminance or its grain. Leaves are holed like Minecraft's. */
  const CUTOUT = {
    glow: (lum) => lum > 0.3,
    needles: (lum, grain) => grain < 0.52,
    leavesDead: (lum, grain) => grain < 0.55,
  };
  /** Emitters: the luminance above which a texel glows. */
  const EMIT = { glow: 0.3, bladder: 0.72, crystal: 0.78 };
  const alphaPaint = (data, i, on, src) => {
    data[i] = src[i];
    data[i + 1] = src[i + 1];
    data[i + 2] = src[i + 2];
    data[i + 3] = on ? 255 : 0;
  };
  /** Emission is teal whatever the tile: the red channel is held back so the glow never whitens. */
  const emitPaint = (data, i, on, src) => {
    data[i] = on ? Math.min(255, src[i] * 0.7) : 0;
    data[i + 1] = on ? Math.min(255, src[i + 1] * 1.5) : 0;
    data[i + 2] = on ? Math.min(255, src[i + 2] * 1.35) : 0;
    data[i + 3] = 255;
  };
  const place = (name, tile, capName = null) => {
    const cut = CUTOUT[name];
    stamp(colour.ctx, TILE[name], cut ? derive(tile, cut, null, alphaPaint) : tile);
    stamp(rough.ctx, TILE[name], derive(tile, ROUGHNESS[name] ?? MATTE, capName ? ROUGHNESS[capName] : null, greyPaint));
    if (EMIT[name] != null) stamp(emissive.ctx, TILE[name], derive(tile, (lum) => lum > EMIT[name], null, emitPaint));
  };

  const earth = noise(2101, EARTH, { spread: 12 });
  const snow = noise(2701, SNOW, { spread: 6, rim: 'grid' });
  const moss = noise(3301, MOSS, { spread: 14, rim: 'grid' });

  place('dirt', compose(earth));
  place('stone', compose(noise(2201, BASALT, { spread: 10, cracks: true })));
  place('blackSand', compose(noise(2301, BLACK_SAND, { spread: 6, rim: 'grid' })));
  place('logSide', compose(noise(2401, BARK, { spread: 10, ridges: 3 }), { rotate: true }));
  place('logTop', compose(noise(2501, HEARTWOOD, { spread: 8, ridges: 4 })));
  place('needles', compose(noise(2601, NEEDLES, { spread: 20, rim: 'grid' })));
  place('snowTop', compose(snow));
  place('snowSide', compose(earth, { cap: snow }), 'snowTop');
  place('gravel', compose(noise(2801, GRAVEL, { spread: 18 })));
  place('bedrock', compose(noise(2901, BEDROCK, { spread: 10, cracks: true })));
  place('water', compose(noise(3001, WATER, { spread: 5, rim: 'grid' })));
  place('deadSide', compose(noise(3101, DEAD_BARK, { spread: 10, ridges: 3 }), { rotate: true }));
  place('deadTop', compose(noise(3201, DEAD_HEART, { spread: 8, ridges: 5 })));
  place('mossTop', compose(moss));
  place('mossSide', compose(earth, { cap: moss }), 'mossTop');
  place('concrete', compose(noise(3401, CONCRETE, { spread: 8, cracks: true })));
  place('concreteDark', compose(noise(3501, CONCRETE_DARK, { spread: 8, rim: 'grid', cracks: true })));
  place('rust', compose(rustyMetalTexture({ size: T, seed: 3601, rust: 0.62 }).image));
  place('glow', compose(noise(3701, GLOW_PLANT, { spread: 10, rim: 'grid' })));
  place('foam', compose(noise(3801, FOAM, { spread: 10, rim: 'grid' })));
  place('boulder', compose(noise(3901, BOULDER, { spread: 12, cracks: true })));
  place('leavesDead', compose(noise(4001, LEAVES_DEAD, { spread: 16, rim: 'grid' })));
  place('lichenShelf', compose(noise(4101, LICHEN_SHELF, { spread: 10 })));
  place('bladder', compose(noise(4201, BLADDER, { spread: 8 })));
  place('chimney', compose(noise(4301, CHIMNEY, { spread: 8, rim: 'grid', cracks: true })));
  // Reeds: two stems per tile, the rest transparent.
  const reedTile = compose(noise(4401, REED, { spread: 10, ridges: 2 }), { rotate: true });
  const rc = reedTile.getContext('2d', { willReadFrequently: true });
  rc.clearRect(0, 0, 8, T);
  rc.clearRect(18, 0, 22, T);
  rc.clearRect(50, 0, 14, T);
  place('reed', reedTile);
  place('fungus', compose(noise(4501, FUNGUS, { spread: 10, ridges: 2 })));
  place('crystal', compose(noise(4601, CRYSTAL, { spread: 10, cracks: true })));

  // Crisp texels up close, trilinear when the ground is far or at a grazing angle.
  const filter = (texture) => {
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    return texture;
  };
  const linear = (canvas) => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.NoColorSpace;
    return filter(texture);
  };
  const map = filter(makeTexture(colour.canvas, { wrap: THREE.ClampToEdgeWrapping }));
  const emissiveMap = filter(makeTexture(emissive.canvas, { wrap: THREE.ClampToEdgeWrapping }));
  return { map, roughnessMap: linear(rough.canvas), emissiveMap };
};
