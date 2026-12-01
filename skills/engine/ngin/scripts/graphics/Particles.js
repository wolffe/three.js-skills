/**
 * CPU particles — camera-facing quads driven by named effect rows.
 */

import * as THREE from 'three/webgpu';
import {
  float,
  fract,
  instanceIndex,
  instancedBufferAttribute,
  mx_noise_float,
  rangeFogFactor,
  sin,
  smoothstep,
  texture as tslTexture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { fogFar, fogNear } from './Environment.js';
import { EFFECTS } from './ParticleEffects.js';
import { makeTexture } from './ProceduralTextures.js';

/** Longest simulated step; longer frames (tab switch, hitch) are clamped, not caught up. */
export const DT_CAP = 0.05;
/** Camera layer for particles and weather; the shadow cascades render layer 0 only. */
export const PARTICLE_LAYER = 1;

const fogFade = rangeFogFactor(fogNear, fogFar).oneMinus();

const dummy = new THREE.Object3D();
const plane = new THREE.PlaneGeometry(1, 1);
const GRAVITY = 18;
const velDir = new THREE.Vector3();
const camInv = new THREE.Quaternion();

/** @type {WeakSet<THREE.Camera>} */
const layerCameras = new WeakSet();

/** Puts `mesh` on the particle layer and enables that layer on the engine camera once. */
export const enableParticleLayer = (engine, mesh) => {
  mesh.layers.set(PARTICLE_LAYER);
  if (layerCameras.has(engine.camera)) return;
  layerCameras.add(engine.camera);
  engine.camera.layers.enable(PARTICLE_LAYER);
};

let discTex = null;
const discTexture = () => {
  if (discTex) return discTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.35, 'rgba(255, 255, 255, 0.65)');
  g.addColorStop(0.7, 'rgba(255, 255, 255, 0.18)');
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  discTex = makeTexture(canvas, { wrap: THREE.ClampToEdgeWrapping, filter: THREE.LinearFilter });
  return discTex;
};

const jitter = (span) => (Math.random() * 2 - 1) * span;

/** The sprites are unlit: this scales their colour with the daylight so a bubble is not white at night. */
const particleLight = uniform(1);
export const setParticleLight = (v) => {
  particleLight.value = Math.max(0, Math.min(1, v));
};

/**
 * The 'sheet' orientation's material, after the Hard Road wheel spray: a tall
 * soft-edged quad whose body is two octaves of noise scrolled by age, solid at
 * the base and breaking into drops at the top, fading with the remaining life
 * the emitter writes per instance. Pale mist grey, never white.
 * @param {number} hex
 * @param {THREE.InstancedBufferAttribute} lifeAttr 1 fresh .. 0 gone
 */
const createSheetMaterial = (hex, lifeAttr) => {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
  });
  const life = instancedBufferAttribute(lifeAttr);
  const c = uv().mul(2).sub(1);
  const seed = fract(sin(float(instanceIndex).mul(12.9898)).mul(43758.5453)).mul(37.0);
  const age = float(1).sub(life);
  const bottom = float(0.5).sub(c.y.mul(0.5));
  const pN = vec2(c.x.mul(1.7).add(seed).add(age.mul(0.35)), c.y.mul(2.6).sub(age.mul(1.8)));
  const n1 = mx_noise_float(vec3(pN, seed)).mul(0.5).add(0.5);
  const n2 = mx_noise_float(vec3(pN.mul(2.9).add(vec2(3.7, 1.3)), seed.add(5.0))).mul(0.5).add(0.5);
  const body = smoothstep(0.28, 0.72, n1.mul(0.65).add(n2.mul(0.35)).add(bottom.mul(0.45)).sub(0.12));
  const drops = smoothstep(0.62, 0.72, n2).mul(float(1).sub(bottom)).mul(0.9);
  const mass = body.add(drops).min(1).mul(float(0.5).add(bottom.mul(0.5)));
  const sheet = float(1)
    .sub(smoothstep(0.5, 1.0, c.x.abs()))
    .mul(float(1).sub(smoothstep(0.55, 1.0, c.y.abs())))
    .mul(mass);
  mat.colorNode = uniform(new THREE.Color(hex)).mul(particleLight);
  mat.opacityNode = sheet.mul(life.mul(0.62));
  return mat;
};

/**
 * One material per emitter, but the tint is a uniform rather than a baked
 * constant, so every emitter of a blend mode compiles to the same WGSL and
 * shares one program and one render pipeline.
 */
let pixelTex = null;
/** A plain white square, nearest-filtered: a particle in the world's own pixel grammar. */
const pixelTexture = () => {
  if (pixelTex) return pixelTex;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 4;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 4, 4);
  pixelTex = makeTexture(canvas, { wrap: THREE.ClampToEdgeWrapping, mipmaps: false, filter: THREE.NearestFilter });
  return pixelTex;
};

/**
 * @param {number} hex
 * @param {boolean} additive
 * @param {THREE.InstancedBufferAttribute | null} [lifeAttr] per-instance alpha (1 .. 0), for rows that fade out
 * @param {boolean} [square] a hard pixel instead of the soft disc
 */
const createMaterial = (hex, additive, lifeAttr = null, square = false, alpha = 1) => {
  const tex = tslTexture(square ? pixelTexture() : discTexture());
  const tint = uniform(new THREE.Color(hex)).mul(tex);
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  mat.colorNode = additive ? tint.mul(fogFade) : tint.mul(particleLight);
  if (lifeAttr) mat.opacityNode = tex.a.mul(instancedBufferAttribute(lifeAttr)).mul(alpha);
  else if (alpha !== 1) mat.opacityNode = tex.a.mul(alpha);
  return mat;
};

/**
 * @param {import('../engine/Engine.js').Engine} engine
 * @param {object} spec one row of `EFFECTS`
 * @param {{
 *   position?: {x:number,y:number,z:number},
 *   rate?: number,
 *   physics?: object,
 *   getOrigin?: () => {x:number,y:number,z:number},
 *   getDrift?: () => {x:number,y:number,z:number},
 * }} opts
 */
const createEmitter = (engine, spec, opts) => {
  const count = Math.max(1, spec.count ?? 32);
  const origin = { ...(opts.position ?? { x: 0, y: 0, z: 0 }) };
  let enabled = true;
  let rate = opts.rate ?? (spec.burst ? 0 : (spec.rate ?? 1));
  const physics = opts.physics ?? engine.get?.('physics') ?? null;
  const getOrigin = opts.getOrigin ?? null;
  const getDrift = opts.getDrift ?? null;
  let [life0, life1] = spec.life;
  let avgLife = (life0 + life1) * 0.5;
  const size0 = spec.size ?? 0.3;
  const size1 = size0 + (spec.sizeincrease ?? 0);
  const off = spec.originoffset ?? [0, 0, 0];
  const oj = spec.originjitter ?? [0, 0, 0];
  const voff = spec.velocityoffset ?? [0, 0, 0];
  const vj = spec.velocityjitter ?? [0, 0, 0];
  const vmul = spec.velocitymultiplier ?? 1;
  const bounce = spec.bounce ?? 0;
  const slide = !!spec.slide;
  const wind = spec.wind ?? 0;
  const gravity = spec.gravity ?? 0;
  const friction = spec.airfriction ?? 0;
  const spark = spec.orientation === 'spark';
  const sheet = spec.orientation === 'sheet';
  const fades = sheet || spec.fade === true;
  const lifeAttr = fades ? new THREE.InstancedBufferAttribute(new Float32Array(count), 1) : null;

  const mesh = new THREE.InstancedMesh(
    plane,
    sheet
      ? createSheetMaterial(spec.color ?? 0xffffff, lifeAttr)
      : createMaterial(spec.color ?? 0xffffff, !!spec.additive, lifeAttr, spec.square === true, spec.alpha ?? 1),
    count
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  enableParticleLayer(engine, mesh);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  engine.add(mesh);

  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const ages = new Float32Array(count);
  const lives = new Float32Array(count);
  const seeds = new Float32Array(count);
  const spins = new Float32Array(count);
  const live = new Uint8Array(count);
  const scratch = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  let emitAcc = 0;
  let retrigger = 0;

  const park = (i) => {
    live[i] = 0;
    dummy.position.set(0, -999, 0);
    dummy.scale.setScalar(0);
    dummy.quaternion.set(0, 0, 0, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  };

  const respawn = (i) => {
    if (getOrigin) {
      const p = getOrigin();
      scratch.x = p.x;
      scratch.y = p.y;
      scratch.z = p.z;
    } else {
      scratch.x = origin.x;
      scratch.y = origin.y;
      scratch.z = origin.z;
    }
    scratch.x += off[0] + jitter(oj[0]);
    scratch.y += off[1] + jitter(oj[1]);
    scratch.z += off[2] + jitter(oj[2]);
    vel.x = (voff[0] + jitter(vj[0])) * vmul;
    vel.y = (voff[1] + jitter(vj[1])) * vmul;
    vel.z = (voff[2] + jitter(vj[2])) * vmul;
    if (getDrift) {
      const d = getDrift();
      vel.x += d.x;
      vel.y += d.y;
      vel.z += d.z;
    }
    positions[i * 3] = scratch.x;
    positions[i * 3 + 1] = scratch.y;
    positions[i * 3 + 2] = scratch.z;
    velocities[i * 3] = vel.x;
    velocities[i * 3 + 1] = vel.y;
    velocities[i * 3 + 2] = vel.z;
    ages[i] = 0;
    lives[i] = life0 + Math.random() * (life1 - life0);
    seeds[i] = 0.85 + Math.random() * 0.3;
    spins[i] = Math.random() * Math.PI * 2;
    live[i] = 1;
  };

  const burst = () => {
    for (let i = 0; i < count; i++) respawn(i);
    mesh.instanceMatrix.needsUpdate = true;
  };

  dummy.scale.setScalar(0);
  for (let i = 0; i < count; i++) park(i);
  if (spec.burst) burst();
  else if (rate > 0) {
    for (let i = 0; i < count; i++) {
      respawn(i);
      ages[i] = Math.random() * lives[i];
    }
  }
  mesh.instanceMatrix.needsUpdate = true;

  /** A height particles never pass: they stop there and drift until they die (a bubble at the surface). */
  let ceiling = opts.ceiling ?? null;
  const integrate = (o, v, dt) => {
    if (ceiling !== null && o.y >= ceiling) {
      o.y = ceiling;
      v.y = 0;
      v.x *= 0.96;
      v.z *= 0.96;
      o.x += v.x * dt;
      o.z += v.z * dt;
      return true;
    }
    if (gravity) v.y -= GRAVITY * gravity * dt;
    if (friction) {
      const drag = friction < 0 ? 1 - friction * dt : Math.max(0, 1 - friction * dt);
      v.x *= drag;
      v.y *= drag;
      v.z *= drag;
    }
    if (wind && physics?.fieldAccel) {
      const a = physics.fieldAccel(o.x, o.y, o.z);
      v.x += a.ax * wind * dt;
      v.y += a.ay * wind * dt;
      v.z += a.az * wind * dt;
    }
    const step = Math.hypot(v.x, v.y, v.z) * dt;
    if (bounce !== 0 && physics?.castRay && step > 1e-4) {
      const hit = physics.castRay(o.x, o.y, o.z, v.x, v.y, v.z, step + 0.03);
      if (hit) {
        if (bounce < 0) return false;
        o.x = hit.x + hit.nx * 0.02;
        o.y = hit.y + hit.ny * 0.02;
        o.z = hit.z + hit.nz * 0.02;
        const vn = v.x * hit.nx + v.y * hit.ny + v.z * hit.nz;
        if (slide) {
          v.x -= hit.nx * vn;
          v.y -= hit.ny * vn;
          v.z -= hit.nz * vn;
        } else {
          v.x -= 2 * vn * hit.nx;
          v.y -= 2 * vn * hit.ny;
          v.z -= 2 * vn * hit.nz;
          v.x *= bounce;
          v.y *= bounce;
          v.z *= bounce;
        }
        return true;
      }
    }
    o.x += v.x * dt;
    o.y += v.y * dt;
    o.z += v.z * dt;
    return true;
  };

  engine.onUpdate((dt) => {
    mesh.visible = enabled;
    if (!enabled) return;
    const cap = Math.min(dt, DT_CAP);
    const camQ = engine.camera.quaternion;
    if (spark) camInv.copy(camQ).invert();
    let dirty = false;

    if (spec.burst && spec.retrigger > 0) {
      retrigger += cap;
      if (retrigger >= spec.retrigger) {
        retrigger = 0;
        burst();
      }
    }

    for (let i = 0; i < count; i++) {
      if (!live[i]) continue;
      dirty = true;
      ages[i] += cap;
      if (ages[i] > lives[i]) {
        park(i);
        continue;
      }
      scratch.x = positions[i * 3];
      scratch.y = positions[i * 3 + 1];
      scratch.z = positions[i * 3 + 2];
      vel.x = velocities[i * 3];
      vel.y = velocities[i * 3 + 1];
      vel.z = velocities[i * 3 + 2];
      if (!integrate(scratch, vel, cap)) {
        park(i);
        continue;
      }
      positions[i * 3] = scratch.x;
      positions[i * 3 + 1] = scratch.y;
      positions[i * 3 + 2] = scratch.z;
      velocities[i * 3] = vel.x;
      velocities[i * 3 + 1] = vel.y;
      velocities[i * 3 + 2] = vel.z;
      const t = ages[i] / lives[i];
      // A sheet grows for its whole life and fades in its shader; the others swell in and shrink out.
      // A fading row keeps its size and goes out in alpha over its last quarter.
      const envelope = sheet || fades ? 1 : t < 0.12 ? t / 0.12 : t > 0.55 ? 1 - (t - 0.55) / 0.45 : 1;
      if (fades && !sheet) lifeAttr.array[i] = Math.min(1, (1 - t) * 4);
      const size = Math.max(0.01, (size0 + t * (size1 - size0)) * seeds[i] * envelope);
      dummy.position.set(scratch.x, scratch.y, scratch.z);
      dummy.quaternion.copy(camQ);
      if (sheet) {
        lifeAttr.array[i] = 1 - t;
        dummy.scale.set(size, size * 1.65, 1);
      } else if (spark) {
        const spd = Math.hypot(vel.x, vel.y, vel.z);
        velDir.set(vel.x, vel.y, vel.z).applyQuaternion(camInv);
        dummy.rotateZ(Math.atan2(velDir.y, velDir.x));
        dummy.scale.set(size * (0.45 + spd * 0.14), size * 0.28, 1);
      } else {
        dummy.rotateZ(spins[i]);
        dummy.scale.setScalar(size);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    if (lifeAttr) lifeAttr.needsUpdate = true;

    if (rate > 0) {
      emitAcc += rate * (count / avgLife) * cap;
      if (emitAcc > 4) emitAcc = 4;
      while (emitAcc >= 1) {
        let slot = -1;
        for (let i = 0; i < count; i++) {
          if (!live[i]) {
            slot = i;
            break;
          }
        }
        if (slot < 0) break;
        emitAcc -= 1;
        respawn(slot);
      }
    }

    if (dirty) mesh.instanceMatrix.needsUpdate = true;
  });

  return {
    burst,
    setEnabled(v) {
      enabled = v;
    },
    setRate(v) {
      rate = Math.max(0, Math.min(1, v));
    },
    setPosition(x, y, z) {
      origin.x = x;
      origin.y = y;
      origin.z = z;
    },
    /** A new life range for particles spawned from now on (a bubble column's depth, for one). */
    setLife(a, b) {
      life0 = a;
      life1 = b;
      avgLife = (a + b) * 0.5;
    },
    setCeiling(y) {
      ceiling = y;
    },
    get enabled() {
      return enabled;
    },
  };
};

/**
 * Spawn every row of a named effect. The returned handle fans each call out to all rows.
 * @param {import('../engine/Engine.js').Engine} engine
 * @param {string} name key of `EFFECTS`
 * @param {Parameters<typeof createEmitter>[2]} [opts]
 */
export const createEffect = (engine, name, opts = {}) => {
  const rows = EFFECTS[name];
  if (!rows?.length) throw new Error(`Unknown particle effect "${name}"`);
  const emitters = rows.map((spec) => createEmitter(engine, spec, opts));
  return {
    name,
    emitters,
    burst() {
      for (const e of emitters) e.burst();
    },
    setEnabled(v) {
      for (const e of emitters) e.setEnabled(v);
    },
    setRate(v) {
      for (const e of emitters) e.setRate(v);
    },
    setPosition(x, y, z) {
      for (const e of emitters) e.setPosition(x, y, z);
    },
    setLife(a, b) {
      for (const e of emitters) e.setLife(a, b);
    },
    setCeiling(y) {
      for (const e of emitters) e.setCeiling(y);
    },
    get enabled() {
      return emitters[0].enabled;
    },
  };
};
