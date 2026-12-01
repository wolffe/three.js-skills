/**
 * Row of every named particle effect for sandbox comparison.
 */

import * as THREE from 'three/webgpu';
import { float, instanceIndex, texture as tslTexture, uv, varying, vec2 } from 'three/tsl';
import { fillInstances } from '../graphics/Instancing.js';
import { createEffect } from '../graphics/Particles.js';
import { effectNames } from '../graphics/ParticleEffects.js';
import { makeTexture } from '../graphics/ProceduralTextures.js';
import { applyWorldUVs } from '../graphics/WorldUVs.js';
import { createFan } from './Fan.js';

const LABEL_W = 256;
const LABEL_H = 48;
/** An effect sleeps once the character is this far (m) from its pad, and wakes a few metres closer. */
const WAKE_RADIUS = 60;
const WAKE_HYSTERESIS = 3;
const WAKE_OUT2 = (WAKE_RADIUS + WAKE_HYSTERESIS) ** 2;
const WAKE_IN2 = (WAKE_RADIUS - WAKE_HYSTERESIS) ** 2;
/** Frames every effect stays awake after creation, so the boot warm-up builds their render objects. */
const WARM_FRAMES = 30;

/** One canvas for all labels: `names[i]` is atlas row `i` counted from the bottom, so v = (uv.y + i) / n. */
const labelAtlas = (names) => {
  const n = names.length;
  const canvas = document.createElement('canvas');
  canvas.width = LABEL_W;
  canvas.height = LABEL_H * n;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1a1a18';
  ctx.fillRect(0, 0, LABEL_W, LABEL_H * n);
  ctx.fillStyle = '#d8d4c8';
  ctx.font = '22px ui-monospace, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  names.forEach((name, i) => ctx.fillText(name, LABEL_W / 2, (n - 1 - i) * LABEL_H + 26, 240));
  return makeTexture(canvas, { wrap: THREE.ClampToEdgeWrapping, filter: THREE.LinearFilter });
};

/**
 * @param {import('../engine/Engine.js').Engine} engine
 * @param {Awaited<ReturnType<import('../physics/PhysicsWorld.js').createPhysicsWorld>>} physics
 * @param {ReturnType<import('../graphics/MaterialLibrary.js').createMaterialLibrary>} materials
 * @param {{ x?: number, y?: number, z?: number, step?: number }} [opts] `y` is the ground surface the pads sit on
 */
export const createParticleGallery = (engine, physics, materials, opts = {}) => {
  const x0 = opts.x ?? -36;
  const y0 = opts.y ?? 0;
  const z0 = opts.z ?? -20;
  const step = opts.step ?? 4;
  const names = effectNames();
  const n = names.length;
  const slabMat = materials.get('concrete');
  const padZ = (i) => z0 + i * step;

  const padGeo = applyWorldUVs(new THREE.BoxGeometry(1.6, 0.08, 1.6), 1, { x: x0, y: y0 + 0.04, z: z0 });
  const pads = fillInstances(
    new THREE.InstancedMesh(padGeo, materials.get('asphalt'), n),
    names.map((_, i) => [x0, y0 + 0.04, padZ(i)])
  );
  pads.receiveShadow = true;
  engine.add(pads);

  const labelMat = new THREE.MeshBasicNodeMaterial();
  const labelUv = varying(uv().add(vec2(0, float(instanceIndex))).div(vec2(1, n)));
  labelMat.colorNode = tslTexture(labelAtlas(names), labelUv);
  const labels = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.4, 0.32), labelMat, n);
  const dummy = new THREE.Object3D();
  dummy.rotation.x = -Math.PI / 2;
  names.forEach((_, i) => {
    dummy.position.set(x0, y0 + 0.09, padZ(i));
    dummy.updateMatrix();
    labels.setMatrixAt(i, dummy.matrix);
  });
  labels.instanceMatrix.needsUpdate = true;
  labels.computeBoundingSphere();
  engine.add(labels);

  const effects = names.map((name, i) => {
    const z = padZ(i);
    physics.addStaticBox(`fx_pad_${i}`, { x: x0, y: y0 + 0.04, z }, [0.8, 0.04, 0.8]);
    return { z, awake: true, fx: createEffect(engine, name, { position: { x: x0, y: y0 + 0.12, z }, physics }) };
  });

  let warm = WARM_FRAMES;
  engine.onUpdate(() => {
    if (warm > 0) {
      warm--;
      return;
    }
    const p = physics.getCharacterPosition();
    if (!p) return;
    const dx = p.x - x0;
    for (const e of effects) {
      const dz = p.z - e.z;
      const d2 = dx * dx + dz * dz;
      const awake = e.awake ? d2 < WAKE_OUT2 : d2 < WAKE_IN2;
      if (awake === e.awake) continue;
      e.awake = awake;
      e.fx.setEnabled(awake);
    }
  });

  const smokeI = names.indexOf('smoke');
  if (smokeI >= 0) {
    const z = padZ(smokeI);
    const roofGeo = new THREE.BoxGeometry(2.4, 0.16, 2.4);
    applyWorldUVs(roofGeo, 1, { x: x0, y: y0 + 1.55, z });
    const roof = new THREE.Mesh(roofGeo, slabMat);
    roof.position.set(x0, y0 + 1.55, z);
    roof.castShadow = true;
    engine.add(roof);
    physics.addStaticBox('fx_smoke_ceiling', { x: x0, y: y0 + 1.55, z }, [1.2, 0.08, 1.2]);
  }

  const sparkI = names.indexOf('sparks');
  if (sparkI >= 0) {
    const z = padZ(sparkI);
    const wallGeo = new THREE.BoxGeometry(0.2, 2, 2.2);
    applyWorldUVs(wallGeo, 1, { x: x0 + 1.1, y: y0 + 1, z });
    const wall = new THREE.Mesh(wallGeo, slabMat);
    wall.position.set(x0 + 1.1, y0 + 1, z);
    wall.castShadow = true;
    engine.add(wall);
    physics.addStaticBox('fx_spark_wall', { x: x0 + 1.1, y: y0 + 1, z }, [0.1, 1, 1.1]);
  }

  const fireI = names.indexOf('fire');
  if (fireI >= 0) {
    createFan(engine, physics, materials, {
      id: 'fx_gallery_fan',
      x: x0 - 1.6,
      y: y0 + 0.22,
      z: padZ(fireI),
      direction: { x: 1, y: 0.15, z: 0 },
      reach: 6,
      radius: 1.1,
      acceleration: 36,
    });
  }

  return { x: x0, z: z0, step, names };
};
