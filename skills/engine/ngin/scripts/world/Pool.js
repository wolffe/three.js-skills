/**
 * In-ground pool: four invisible ground slabs around a rectangular hole, a grass
 * quad per metre on top of them, concrete basin, water volume + surface.
 */

import * as THREE from 'three/webgpu';
import { createWaterVolume, createWaterSurface } from '../physics/Water.js';
import { hash2 } from '../engine/Util.js';
import { fillInstances } from '../graphics/Instancing.js';

const addBox = (engine, physics, id, material, x, y, z, hx, hy, hz) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  engine.add(mesh);
  physics.addStaticBox(id, { x, y, z }, [hx, hy, hz], mesh);
  return mesh;
};

/** Only the top of the ground is ever seen: one upward quad per metre cell, three grass shades. */
const coverGrass = (engine, materials, topY, half, hole) => {
  const pack = materials.pack('grass');
  if (!pack?.length) return;
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const buckets = pack.map(() => []);
  const x0 = Math.floor(-half);
  const x1 = Math.ceil(half) - 1;
  const z0 = Math.floor(-half);
  const z1 = Math.ceil(half) - 1;
  for (let ix = x0; ix <= x1; ix++) {
    for (let iz = z0; iz <= z1; iz++) {
      if (ix + 0.5 > hole.x0 && ix + 0.5 < hole.x1 && iz + 0.5 > hole.z0 && iz + 0.5 < hole.z1) continue;
      const v = Math.min(pack.length - 1, (hash2(ix, iz) * pack.length) | 0);
      buckets[v].push([ix + 0.5, topY, iz + 0.5]);
    }
  }
  buckets.forEach((positions, i) => {
    if (!positions.length) return;
    const mesh = fillInstances(new THREE.InstancedMesh(geo, pack[i], positions.length), positions);
    mesh.receiveShadow = true;
    engine.add(mesh);
  });
};

/**
 * @param {import('../engine/Engine.js').Engine} engine
 * @param {Awaited<ReturnType<import('../physics/PhysicsWorld.js').createPhysicsWorld>>} physics
 * @param {ReturnType<import('../graphics/MaterialLibrary.js').createMaterialLibrary>} materials
 * @param {{
 *   groundSize?: number, groundY?: number, groundHy?: number,
 *   cx?: number, cz?: number, innerW?: number, innerL?: number,
 *   wall?: number, depth?: number, waterSurfaceY?: number,
 * }} [opts]
 */
export const createPoolInGround = (engine, physics, materials, opts = {}) => {
  const groundSize = opts.groundSize ?? 80;
  const groundY = opts.groundY ?? -0.2;
  const groundHy = opts.groundHy ?? 0.2;
  const half = groundSize / 2;
  const cx = opts.cx ?? 20;
  const cz = opts.cz ?? 24;
  const innerW = opts.innerW ?? 12;
  const innerL = opts.innerL ?? 8;
  const wall = opts.wall ?? 0.45;
  const depth = opts.depth ?? 1.2;
  const waterSurfaceY = opts.waterSurfaceY ?? -0.08;

  const holeW = innerW + wall * 2;
  const holeL = innerL + wall * 2;
  const x0 = cx - holeW / 2;
  const x1 = cx + holeW / 2;
  const z0 = cz - holeL / 2;
  const z1 = cz + holeL / 2;

  const ground = (id, x, z, hx, hz) => physics.addStaticBox(id, { x, y: groundY, z }, [hx, groundHy, hz]);
  ground('ground_west', (-half + x0) / 2, 0, (x0 - -half) / 2, half);
  ground('ground_east', (x1 + half) / 2, 0, (half - x1) / 2, half);
  ground('ground_south', cx, (-half + z0) / 2, holeW / 2, (z0 - -half) / 2);
  ground('ground_north', cx, (z1 + half) / 2, holeW / 2, (half - z1) / 2);

  coverGrass(engine, materials, groundY + groundHy, half, { x0, x1, z0, z1 });

  const concrete = materials.get('concrete');
  const floorTop = -depth;
  const floorHy = 0.18;
  const floorY = floorTop - floorHy;
  addBox(engine, physics, 'pool_floor', concrete, cx, floorY, cz, innerW / 2, floorHy, innerL / 2);

  const rimY = 0.12;
  const wallBottom = floorY - floorHy;
  const wallHy = (rimY - wallBottom) / 2;
  const wallY = (rimY + wallBottom) / 2;
  const wallZ = innerL / 2 + wall / 2;
  const wallX = innerW / 2 + wall / 2;
  addBox(engine, physics, 'pool_wall_n', concrete, cx, wallY, cz + wallZ, innerW / 2 + wall, wallHy, wall / 2);
  addBox(engine, physics, 'pool_wall_s', concrete, cx, wallY, cz - wallZ, innerW / 2 + wall, wallHy, wall / 2);
  addBox(engine, physics, 'pool_wall_e', concrete, cx + wallX, wallY, cz, wall / 2, wallHy, innerL / 2);
  addBox(engine, physics, 'pool_wall_w', concrete, cx - wallX, wallY, cz, wall / 2, wallHy, innerL / 2);

  const waterPad = 0.08;
  const volume = createWaterVolume(physics, {
    minX: cx - innerW / 2 + waterPad,
    maxX: cx + innerW / 2 - waterPad,
    minZ: cz - innerL / 2 + waterPad,
    maxZ: cz + innerL / 2 - waterPad,
    minY: floorTop,
    maxY: waterSurfaceY + 3,
    surfaceY: waterSurfaceY,
    buoyancy: 1.25,
    linearDrag: 0.55,
    angularDrag: 0.45,
  });

  const surface = createWaterSurface(engine, {
    x: cx,
    z: cz,
    width: innerW + 0.08,
    length: innerL + 0.08,
    y: waterSurfaceY,
  });

  return {
    cx,
    cz,
    innerW,
    innerL,
    waterSurfaceY,
    floorY: floorTop,
    volume,
    surface,
  };
};
