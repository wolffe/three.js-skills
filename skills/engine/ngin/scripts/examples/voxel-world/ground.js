/**
 * The one material every chunk of ground shares. Colour and roughness come
 * from the atlas, the glowing lichen from its emissive sheet, and two weather
 * terms ride on top, both driven by uniforms the game integrates:
 *
 *  - WET, after the Hard Road recipe (procedural-world.js there), minus its
 *    puddles: a wet film on flat ground, none on slopes;
 *    albedo to 65 %; and the sky put back through the emissive as a sheen
 *    weighted by Fresnel^5 on a grainy micro-normal, plus a sun glint.
 *  - SNOW: while it snows, flat upward faces whiten pixel by pixel.
 *
 * All variation is pixelated: the noises are sampled on an 8 cells per metre grid.
 */

import * as THREE from 'three/webgpu';
import { ATLAS_COLS, ATLAS_PX, ATLAS_ROWS, CELL_PX, GUTTER_PX, TILE, TILE_PX } from './blocks.js';
import {
  cameraPosition,
  dot,
  float,
  hash,
  mix,
  select,
  mx_noise_float,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  reflect,
  smoothstep,
  step,
  texture,
  time,
  vec3,
  vertexColor,
} from 'three/tsl';

/** How many crystal clusters the ground lights at once (the nearest ones). */
export const CAUSTIC_SLOTS = 8;

/**
 * @param {{ map: THREE.Texture, roughnessMap: THREE.Texture, emissiveMap: THREE.Texture }} atlas
 * @param {{ wetness: any, snowCover: any, snowLine: any, glow: any, skyTint: any, sunDir: any, sunTint: any, crystals: any }} u uniforms;
 *   `crystals` is a uniformArray of CAUSTIC_SLOTS Vector4 (x, y, z, radius), radius 0 for an empty slot
 * @param {{ doubleSided?: boolean }} [opts] two-sided for the cutout mesh (leaves, reeds), so a leaf shows its back through a hole
 */
export const createGroundMaterial = (atlas, u, opts = {}) => {
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: 1,
    metalness: 0,
    vertexColors: true,
    fog: true,
    side: opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
  material.map = atlas.map;
  // The atlas alpha is 1 everywhere except the lichen's dark body, which is cut out.
  material.alphaTest = 0.5;
  material.opacityNode = texture(atlas.map).a;

  const Pw = positionWorld;
  const N0 = normalize(normalWorld);
  const cell = vec3(Pw.x.mul(8).floor().div(8), Pw.z.mul(8).floor().div(8), 0);
  const speck = mx_noise_float(cell.mul(vec3(1.3, 1.3, 1)).add(vec3(0, 0, 3.0))).mul(0.5).add(0.5);
  const flat = smoothstep(0.55, 0.95, N0.y);

  // Wet film.
  const wet = u.wetness.mul(flat).mul(float(0.6).add(speck.mul(0.4)));
  const bq = (p, o) => mx_noise_float(vec3(p.x, p.y, o)).mul(0.5);
  const pA = cell.xy.mul(2.2);
  const pB = cell.xy.mul(7.1);
  const Nb = normalize(
    N0.add(vec3(bq(pA, 0.0), bq(pA, 31.0), bq(pA, 67.0)).mul(0.9))
      .add(vec3(bq(pB, 11.0), bq(pB, 47.0), bq(pB, 83.0)).mul(0.55))
  );
  const V = normalize(cameraPosition.sub(Pw));
  const R = reflect(V.negate(), Nb);
  const fresW = pow(float(1).sub(dot(Nb, V).max(0)), 5.0);
  const skySheen = u.skyTint.mul(mix(0.3, 0.92, R.y.mul(0.5).add(0.5)));
  const sunSpec = pow(dot(R, u.sunDir).max(0), 60.0).mul(dot(N0, u.sunDir).max(0));
  const sheen = skySheen
    .mul(wet.mul(wet).mul(float(0.068).add(fresW.mul(0.45))))
    .add(u.sunTint.mul(sunSpec).mul(wet).mul(0.6))
    .mul(0.6);

  // Snow cover, settling from the top down on flat faces, and only above the
  // snow line (it snows in the mountains, it rains below).
  // Snow falls above (line - 3), so the cover is full from (line - 4) and gone by (line - 12).
  const aboveLine = smoothstep(u.snowLine.sub(12), u.snowLine.sub(4), Pw.y);
  const snow = u.snowCover
    .mul(aboveLine)
    .mul(smoothstep(0.7, 0.98, N0.y))
    .mul(smoothstep(0.0, 0.6, speck.mul(0.5).add(u.snowCover.mul(0.6))));
  const snowColour = vec3(0.9, 0.92, 0.95).mul(vertexColor());
  const groundColour = texture(atlas.map).mul(vertexColor()).mul(mix(1, 0.65, wet));

  // Cold drift: the ground greys toward blue in the last twelve metres under the snow line.
  const cold = smoothstep(u.snowLine.sub(12), u.snowLine.sub(1), Pw.y).mul(0.4);
  const coldColour = mix(groundColour, groundColour.mul(vec3(0.8, 0.9, 1.0)).add(vec3(0.03, 0.045, 0.06)), cold);
  material.colorNode = mix(coldColour, snowColour, snow);
  material.roughnessNode = mix(mix(texture(atlas.roughnessMap).r, float(0.3), wet), float(0.62), snow).max(0.05);
  // Crystal caustics: the lichen tile, tiled a metre a cell and turned a random quarter
  // per cell, lit in rays that run out from the nearest cluster to ragged ends, every
  // texel pulsing on its own phase.
  const cellXZ = vec3(Pw.x.floor(), Pw.z.floor(), 0).xy;
  const quarter = hash(cellXZ.x.mul(127.1).add(cellXZ.y.mul(311.7)).add(17.0)).mul(4).floor();
  const f = vec3(Pw.x.fract(), Pw.z.fract(), 0).xy;
  const fu = select(quarter.lessThan(0.5), f.x, select(quarter.lessThan(1.5), f.y, select(quarter.lessThan(2.5), float(1).sub(f.x), float(1).sub(f.y))));
  const fv = select(quarter.lessThan(0.5), f.y, select(quarter.lessThan(1.5), float(1).sub(f.x), select(quarter.lessThan(2.5), float(1).sub(f.y), f.x)));
  const glowCell = vec3((TILE.glow % ATLAS_COLS) * (CELL_PX / ATLAS_PX) + GUTTER_PX / ATLAS_PX, Math.floor(TILE.glow / ATLAS_COLS) * (CELL_PX / (ATLAS_ROWS * CELL_PX)) + GUTTER_PX / (ATLAS_ROWS * CELL_PX), 0);
  const glowUv = glowCell.xy.add(vec3(fu.mul(TILE_PX / ATLAS_PX), fv.mul(TILE_PX / (ATLAS_ROWS * CELL_PX)), 0).xy);
  const texel = vec3(Pw.x.mul(32).floor(), Pw.z.mul(32).floor(), 0).xy;
  const phase = hash(texel.x.mul(31.7).add(texel.y.mul(73.1)).add(5.0)).mul(6.2832);
  const pulse = float(0.65).add(time.mul(1.3).add(phase).sin().mul(0.35));
  const tile = texture(atlas.emissiveMap, glowUv).g.mul(pulse);
  // The nearest lit cluster: its offset, radius and height.
  let bestD = float(1e4);
  let bestOff = vec3(0, 0, 0).xy;
  let bestR = float(0);
  let bestY = float(0);
  for (let i = 0; i < CAUSTIC_SLOTS; i++) {
    const c = u.crystals.element(i);
    const off = Pw.xz.sub(vec3(c.x, c.z, 0).xy);
    const d = off.length().add(step(c.w, 0.01).mul(1e4));
    const closer = d.lessThan(bestD);
    bestD = select(closer, d, bestD);
    bestOff = select(closer, off, bestOff);
    bestR = select(closer, c.w, bestR);
    bestY = select(closer, c.y, bestY);
  }
  // Rays: a noise that is constant along lines out of the centre sets each ray's
  // strength and length; the edge wanders with a second noise, so nothing is a circle.
  const dir = bestOff.div(bestD.max(0.05));
  const ray = mx_noise_float(vec3(dir.mul(2.6), bestY.mul(0.37))).mul(0.5).add(0.5);
  const rayOn = smoothstep(0.22, 0.55, ray);
  const edge = mx_noise_float(vec3(Pw.x.mul(1.9), Pw.z.mul(1.9), bestY)).mul(0.5).add(0.5);
  const reachLen = bestR.mul(float(0.35).add(ray.mul(1.1))).mul(float(0.75).add(edge.mul(0.5)));
  const falloff = float(1).sub(smoothstep(reachLen.mul(0.25), reachLen, bestD)).pow(1.4);
  const level = float(1).sub(smoothstep(0.8, 1.6, Pw.y.sub(bestY).abs()));
  const caustic = vec3(0.54, 0.94, 0.88).mul(tile).mul(rayOn).mul(falloff).mul(level).mul(flat).mul(u.glow.mul(0.35).add(0.4)).mul(3.4);
  material.emissiveNode = texture(atlas.emissiveMap).mul(u.glow).add(sheen.mul(float(1).sub(snow))).add(caustic);
  return material;
};
