/**
 * World worker. Two jobs:
 *   { cx, cz, seed }                       generate + mesh one chunk, transfer the buffers back
 *   { type: 'map', x, z, size, scale, seed } paint minimap pixels around (x, z)
 */

import { generateChunk, applyEdits } from './terrain.js';
import { meshChunk } from './mesher.js';
import { mapPixels } from './map.js';

self.onmessage = ({ data }) => {
  if (data.type === 'map') {
    const pixels = mapPixels(data.x, data.z, data.size, data.scale, data.seed);
    self.postMessage({ type: 'map', x: data.x, z: data.z, size: data.size, pixels: pixels.buffer }, [pixels.buffer]);
    return;
  }
  const { cx, cz, seed, edits } = data;
  const { blocks, micro, features } = generateChunk(cx, cz, seed);
  if (edits?.length) applyEdits(blocks, micro, edits, cx, cz);
  const { opaque, cutout, glass, water } = meshChunk(blocks, micro, cx, cz, seed);
  // The half grid is sparse: pack (index << 8 | id) for every filled cell.
  let n = 0;
  for (let i = 0; i < micro.length; i++) if (micro[i]) n++;
  const microCells = new Uint32Array(n);
  for (let i = 0, k = 0; i < micro.length; i++) if (micro[i]) microCells[k++] = (i << 8) | micro[i];
  const transfer = [blocks.buffer, microCells.buffer];
  for (const part of [opaque, cutout, glass, water]) for (const k in part) transfer.push(part[k].buffer);
  self.postMessage({ type: 'chunk', cx, cz, opaque, cutout, glass, water, features, blocks, microCells }, transfer);
};
