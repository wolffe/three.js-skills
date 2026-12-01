/**
 * World worker. Two jobs:
 *   { cx, cz, seed }                       generate + mesh one chunk, transfer the buffers back
 *   { type: 'map', x, z, size, scale, seed } paint minimap pixels around (x, z)
 */

import { generateChunk } from './terrain.js';
import { meshChunk } from './mesher.js';
import { mapPixels } from './map.js';

self.onmessage = ({ data }) => {
  if (data.type === 'map') {
    const pixels = mapPixels(data.x, data.z, data.size, data.scale, data.seed);
    self.postMessage({ type: 'map', x: data.x, z: data.z, size: data.size, pixels: pixels.buffer }, [pixels.buffer]);
    return;
  }
  const { cx, cz, seed } = data;
  const { blocks, micro, features } = generateChunk(cx, cz, seed);
  const { opaque, cutout, glass, water } = meshChunk(blocks, micro, cx, cz, seed);
  const transfer = [];
  for (const part of [opaque, cutout, glass, water]) for (const k in part) transfer.push(part[k].buffer);
  self.postMessage({ type: 'chunk', cx, cz, opaque, cutout, glass, water, features }, transfer);
};
