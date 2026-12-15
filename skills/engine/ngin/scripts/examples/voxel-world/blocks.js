/**
 * Block ids, which atlas tile each face uses, how tall each block is, and
 * which blocks hide the faces behind them. Pure data, shared by the worker
 * and the main thread.
 *
 * The world is a cold volcanic planet: dirt, basalt, black sand, snow,
 * spruce and dead wood, brutalist concrete and rust, and a plant that glows.
 */

export const AIR = 0;
export const DIRT = 1;
export const STONE = 2;
export const BLACK_SAND = 3;
export const WATER = 4;
export const LOG = 5;
export const NEEDLES = 6;
export const SNOW = 7;
export const GRAVEL = 8;
export const BEDROCK = 9;
export const DEADWOOD = 10;
export const MOSS = 11;
/** Half-height slabs: the lower half of the cell, in the material of the block they terrace. */
export const SLAB_DIRT = 12;
export const SLAB_STONE = 13;
export const SLAB_SAND = 14;
export const SLAB_SNOW = 15;
export const SLAB_MOSS = 16;
export const CONCRETE = 17;
export const CONCRETE_DARK = 18;
export const RUST = 19;
/** A low glowing plant, bioluminescent at night. */
export const GLOW = 20;
export const SLAB_CONCRETE = 21;
export const BOULDER = 22;
export const LEAVES_DEAD = 23;
export const LICHEN_SHELF = 24;
export const BLADDER = 25;
export const CHIMNEY = 26;
export const REED = 27;
export const FUNGUS = 28;
export const CRYSTAL = 29;
export const BLOCK_COUNT = 30;

/**
 * Atlas layout: 4 x 8 cells, index 0 at the bottom-left in UV space. Each
 * 64 px tile sits in a 128 px cell with a 32 px wrap-around gutter on every
 * side, so trilinear minification never bleeds one tile into the next.
 */
export const ATLAS_COLS = 4;
export const ATLAS_ROWS = 8;
export const TILE_PX = 64;
export const GUTTER_PX = 32;
export const CELL_PX = TILE_PX + GUTTER_PX * 2;
export const ATLAS_PX = ATLAS_COLS * CELL_PX;
export const TILE = {
  dirt: 0,
  stone: 1,
  blackSand: 2,
  logSide: 3,
  logTop: 4,
  needles: 5,
  snowTop: 6,
  snowSide: 7,
  gravel: 8,
  bedrock: 9,
  water: 10,
  deadSide: 11,
  deadTop: 12,
  mossTop: 13,
  mossSide: 14,
  concrete: 15,
  concreteDark: 16,
  rust: 17,
  glow: 18,
  foam: 19,
  boulder: 20,
  leavesDead: 21,
  lichenShelf: 22,
  bladder: 23,
  chimney: 24,
  reed: 25,
  fungus: 26,
  crystal: 27,
};

const same = (t) => [t, t, t, t, t, t];
const column = (side, top) => [side, side, top, top, side, side];

/** Per block, the tile for faces [+x, -x, +y, -y, +z, -z]. */
export const FACE_TILES = new Array(BLOCK_COUNT).fill(null);
FACE_TILES[DIRT] = same(TILE.dirt);
FACE_TILES[STONE] = same(TILE.stone);
FACE_TILES[BLACK_SAND] = same(TILE.blackSand);
FACE_TILES[WATER] = same(TILE.water);
FACE_TILES[LOG] = column(TILE.logSide, TILE.logTop);
FACE_TILES[NEEDLES] = same(TILE.needles);
FACE_TILES[SNOW] = [TILE.snowSide, TILE.snowSide, TILE.snowTop, TILE.dirt, TILE.snowSide, TILE.snowSide];
FACE_TILES[GRAVEL] = same(TILE.gravel);
FACE_TILES[BEDROCK] = same(TILE.bedrock);
FACE_TILES[DEADWOOD] = column(TILE.deadSide, TILE.deadTop);
FACE_TILES[MOSS] = [TILE.mossSide, TILE.mossSide, TILE.mossTop, TILE.dirt, TILE.mossSide, TILE.mossSide];
FACE_TILES[CONCRETE] = same(TILE.concrete);
FACE_TILES[CONCRETE_DARK] = same(TILE.concreteDark);
FACE_TILES[RUST] = same(TILE.rust);
FACE_TILES[GLOW] = same(TILE.glow);
FACE_TILES[BOULDER] = same(TILE.boulder);
FACE_TILES[LEAVES_DEAD] = same(TILE.leavesDead);
FACE_TILES[LICHEN_SHELF] = same(TILE.lichenShelf);
FACE_TILES[BLADDER] = same(TILE.bladder);
FACE_TILES[CHIMNEY] = same(TILE.chimney);
FACE_TILES[REED] = same(TILE.reed);
FACE_TILES[FUNGUS] = same(TILE.fungus);
FACE_TILES[CRYSTAL] = same(TILE.crystal);

/** Height of the block inside its cell, 0..1. */
export const BLOCK_HEIGHT = new Float32Array(BLOCK_COUNT).fill(1);
/** 1 for a decal: only its top face is drawn, a hair above the ground it grows on. */
export const DECAL = new Uint8Array(BLOCK_COUNT);
BLOCK_HEIGHT[GLOW] = 0.03;
DECAL[GLOW] = 1;

/** Slab id for a full block's material, and the full block a slab is made of. */
export const SLAB_OF = new Uint8Array(BLOCK_COUNT);
export const SLAB_BASE = new Uint8Array(BLOCK_COUNT);
for (const [full, slab] of [
  [DIRT, SLAB_DIRT],
  [STONE, SLAB_STONE],
  [BLACK_SAND, SLAB_SAND],
  [SNOW, SLAB_SNOW],
  [MOSS, SLAB_MOSS],
  [CONCRETE, SLAB_CONCRETE],
]) {
  SLAB_OF[full] = slab;
  SLAB_BASE[slab] = full;
  BLOCK_HEIGHT[slab] = 0.5;
  FACE_TILES[slab] = FACE_TILES[full];
}
SLAB_OF[GRAVEL] = SLAB_DIRT;

/** Item names, for the hotbar. */
export const NAME = new Array(BLOCK_COUNT).fill('block');
NAME[DIRT] = 'dirt';
NAME[STONE] = 'stone';
NAME[BLACK_SAND] = 'black sand';
NAME[LOG] = 'wood';
NAME[NEEDLES] = 'leaves';
NAME[SNOW] = 'snow';
NAME[GRAVEL] = 'gravel';
NAME[BEDROCK] = 'bedrock';
NAME[DEADWOOD] = 'dead wood';
NAME[MOSS] = 'moss';
NAME[SLAB_DIRT] = 'dirt slab';
NAME[SLAB_STONE] = 'stone slab';
NAME[SLAB_SAND] = 'sand slab';
NAME[SLAB_SNOW] = 'snow slab';
NAME[SLAB_MOSS] = 'moss slab';
NAME[CONCRETE] = 'concrete';
NAME[CONCRETE_DARK] = 'dark concrete';
NAME[RUST] = 'rusted metal';
NAME[GLOW] = 'lichen';
NAME[SLAB_CONCRETE] = 'concrete slab';
NAME[BOULDER] = 'rock';
NAME[LEAVES_DEAD] = 'dead leaves';
NAME[LICHEN_SHELF] = 'lichen shelf';
NAME[BLADDER] = 'bladder';
NAME[CHIMNEY] = 'chimney rock';
NAME[REED] = 'reed';
NAME[FUNGUS] = 'fungus';
NAME[CRYSTAL] = 'crystal';

/** Seconds to break by hand, after Minecraft's no-tool times; Infinity never breaks; 0 is not a target. */
export const HARDNESS = new Float32Array(BLOCK_COUNT).fill(0.75);
HARDNESS[AIR] = 0;
HARDNESS[WATER] = 0;
HARDNESS[BEDROCK] = Infinity;
HARDNESS[STONE] = 7.5;
HARDNESS[SLAB_STONE] = 7.5;
HARDNESS[BOULDER] = 7.5;
HARDNESS[CHIMNEY] = 7.5;
HARDNESS[CONCRETE] = 9;
HARDNESS[CONCRETE_DARK] = 9;
HARDNESS[SLAB_CONCRETE] = 9;
HARDNESS[RUST] = 12;
HARDNESS[LOG] = 3;
HARDNESS[DEADWOOD] = 2.2;
HARDNESS[NEEDLES] = 0.35;
HARDNESS[LEAVES_DEAD] = 0.3;
HARDNESS[SNOW] = 0.3;
HARDNESS[SLAB_SNOW] = 0.3;
HARDNESS[GLOW] = 0.2;
HARDNESS[LICHEN_SHELF] = 0.3;
HARDNESS[BLADDER] = 0.3;
HARDNESS[REED] = 0.2;
HARDNESS[FUNGUS] = 0.3;
HARDNESS[CRYSTAL] = 2;

/** 1 for a cutout block (holes in its tile): drawn two-sided in its own buffer, never hiding a solid neighbour's face. */
export const CUTOUT = new Uint8Array(BLOCK_COUNT);
CUTOUT[NEEDLES] = 1;
CUTOUT[LEAVES_DEAD] = 1;
CUTOUT[REED] = 1;

/** 1 for a glass block: drawn by the physical glass material in its own buffer. */
export const GLASS = new Uint8Array(BLOCK_COUNT);
GLASS[CRYSTAL] = 1;

/** 1 when the block hides the faces of its neighbours: everything but air, water and partial blocks. */
export const OPAQUE = new Uint8Array(BLOCK_COUNT).fill(1);
OPAQUE[AIR] = 0;
OPAQUE[WATER] = 0;
for (let id = 0; id < BLOCK_COUNT; id++) if (BLOCK_HEIGHT[id] < 1) OPAQUE[id] = 0;
