/**
 * Camera-local rain (vertical streaks) and snow (camera-facing flakes).
 * Small nearest-filtered pixel-art maps; the framebuffer stays full resolution.
 */

import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  color as tslColor,
  float,
  instancedBufferAttribute,
  positionWorld,
  smoothstep,
  texture as tslTexture,
} from 'three/tsl';
import { DT_CAP, enableParticleLayer } from './Particles.js';
import { makeTexture } from './ProceduralTextures.js';

const dummy = new THREE.Object3D();
const yaw = new THREE.Euler();
const yawQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
const RANGE2 = 46 * 46;

const pixelTex = (w, h, paint) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d'), w, h);
  return makeTexture(canvas, { wrap: THREE.ClampToEdgeWrapping, mipmaps: false });
};

/** A thin streak that fades at both ends: one soft column, no pixel steps. */
const rainMap = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.7)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(1, 0, 2, 32);
  const tex = makeTexture(canvas, { wrap: THREE.ClampToEdgeWrapping, mipmaps: false, filter: THREE.LinearFilter });
  return tex;
})();

const snowMap = pixelTex(8, 8, (ctx) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(3, 2, 2, 1);
  ctx.fillRect(2, 3, 4, 2);
  ctx.fillRect(3, 5, 2, 1);
});

/**
 * Blended sprite: a flat colour, the map's alpha, a fixed opacity, and
 * optionally a per-instance fade attribute (written by the field from the
 * particle's remaining life) and a horizontal fade toward the field's edge, so
 * neither the end of a life nor the edge of the box reads as a hard cut.
 * @param {THREE.Texture} map
 * @param {number} hex
 * @param {number} opacity
 * @param {{ fade?: THREE.InstancedBufferAttribute, edge?: [number, number], tint?: boolean }} [opts]
 */
const blendedSprite = (map, hex, opacity, opts = {}) => {
  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
  });
  mat.colorNode = opts.tint ? tslTexture(map).mul(tslColor(hex)) : tslColor(hex);
  let a = tslTexture(map).a.mul(opacity);
  if (opts.fade) a = a.mul(instancedBufferAttribute(opts.fade));
  if (opts.edge) {
    const d = positionWorld.xz.sub(cameraPosition.xz).length();
    a = a.mul(float(1).sub(smoothstep(opts.edge[0], opts.edge[1], d)));
  }
  mat.opacityNode = a;
  return mat;
};
const streakSprite = (map, hex, opacity) => blendedSprite(map, hex, opacity);

/**
 * Camera-relative instanced field. Unlike a particle emitter every slot is
 * always live: a flake that dies, drops below or leaves the camera range respawns at once.
 * @param {import('../engine/Engine.js').Engine} engine
 * @param {{
 *   count: number,
 *   geo: THREE.BufferGeometry,
 *   mat: THREE.Material,
 *   spawn: (o: {x:number,y:number,z:number}, vel: {x:number,y:number,z:number}, cam: {x:number,y:number,z:number}) => void,
 *   integrate: (o: {x:number,y:number,z:number}, vel: {x:number,y:number,z:number}, dt: number, age: number) => void,
 *   life: [number, number],
 *   billboard?: boolean,
 *   yawBillboard?: boolean,
 *   fade?: THREE.InstancedBufferAttribute, one float per instance, written as the particle's remaining life over fadeTime
 *   fadeTime?: number,
 * }} spec
 */
const createInstancedField = (engine, spec) => {
  const count = spec.count;
  const mesh = new THREE.InstancedMesh(spec.geo, spec.mat, count);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  enableParticleLayer(engine, mesh);
  engine.add(mesh);

  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const ages = new Float32Array(count);
  const lives = new Float32Array(count);
  const fade = spec.fade ? spec.fade.array : null;
  const fadeTime = spec.fadeTime ?? 0.5;
  /** Per slot: the surface under where it was born (spec.floorAt), so it stops on the ground, not under it. */
  const floors = new Float32Array(count).fill(spec.floorY ?? -Infinity);
  const o = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const cam = { x: 0, y: 0, z: 0 };
  let enabled = false;
  /** The live fraction of slots, eased toward the switch, so rain and snow come on gradually. */
  let level = 0;
  const RAMP_IN = 12;
  const RAMP_OUT = 8;

  const respawn = (i) => {
    cam.x = engine.camera.position.x;
    cam.y = engine.camera.position.y;
    cam.z = engine.camera.position.z;
    o.x = 0;
    o.y = 0;
    o.z = 0;
    vel.x = 0;
    vel.y = 0;
    vel.z = 0;
    spec.spawn(o, vel, cam);
    if (spec.floorAt) floors[i] = Math.max(spec.floorY ?? -Infinity, spec.floorAt(o.x, o.z));
    positions[i * 3] = o.x;
    positions[i * 3 + 1] = o.y;
    positions[i * 3 + 2] = o.z;
    velocities[i * 3] = vel.x;
    velocities[i * 3 + 1] = vel.y;
    velocities[i * 3 + 2] = vel.z;
    ages[i] = 0;
    lives[i] = spec.life[0] + Math.random() * (spec.life[1] - spec.life[0]);
  };

  for (let i = 0; i < count; i++) {
    respawn(i);
    ages[i] = Math.random() * lives[i];
  }

  engine.onUpdate((dt) => {
    level = enabled ? Math.min(1, level + dt / RAMP_IN) : Math.max(0, level - dt / RAMP_OUT);
    mesh.visible = level > 0.002;
    if (!mesh.visible) return;
    const active = Math.floor(level * count);
    const cap = Math.min(dt, DT_CAP);
    const camPos = engine.camera.position;
    const camQ = engine.camera.quaternion;
    if (spec.billboard) dummy.quaternion.copy(camQ);
    else if (spec.yawBillboard) {
      yaw.setFromQuaternion(camQ, 'YXZ');
      dummy.quaternion.copy(yawQ.setFromAxisAngle(UP, yaw.y));
    } else dummy.quaternion.identity();
    dummy.scale.set(1, 1, 1);
    for (let i = 0; i < count; i++) {
      if (i >= active) {
        // Not yet live (or going out): parked, and born fresh when its turn comes.
        dummy.position.set(0, -999, 0);
        dummy.scale.setScalar(0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        dummy.scale.set(1, 1, 1);
        ages[i] = lives[i] + 1;
        if (fade) fade[i] = 0;
        continue;
      }
      ages[i] += cap;
      const dx = positions[i * 3] - camPos.x;
      const dz = positions[i * 3 + 2] - camPos.z;
      if (
        ages[i] > lives[i] ||
        positions[i * 3 + 1] < camPos.y - 8 ||
        positions[i * 3 + 1] < floors[i] ||
        dx * dx + dz * dz > RANGE2
      ) {
        respawn(i);
      } else {
        o.x = positions[i * 3];
        o.y = positions[i * 3 + 1];
        o.z = positions[i * 3 + 2];
        vel.x = velocities[i * 3];
        vel.y = velocities[i * 3 + 1];
        vel.z = velocities[i * 3 + 2];
        spec.integrate(o, vel, cap, ages[i]);
        positions[i * 3] = o.x;
        positions[i * 3 + 1] = o.y;
        positions[i * 3 + 2] = o.z;
        velocities[i * 3] = vel.x;
        velocities[i * 3 + 1] = vel.y;
        velocities[i * 3 + 2] = vel.z;
      }
      dummy.position.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (fade) fade[i] = Math.min(1, (lives[i] - ages[i]) / fadeTime);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (spec.fade) spec.fade.needsUpdate = true;
  });

  return {
    mesh,
    setEnabled(v) {
      enabled = !!v;
    },
    get enabled() {
      return enabled;
    },
  };
};

/** A pale square: a drop hitting the ground, in the world's own pixel grammar. */
const splashMap = pixelTex(4, 4, (ctx) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 4, 4);
});

/**
 * @param {import('../engine/Engine.js').Engine} engine
 * @param {{ groundHeight?: (x: number, z: number) => number, floorY?: number }} [opts]
 *   groundHeight gives the surface under a point; with it, rain pops splashes and snow settles on the ground.
 *   floorY is a height nothing falls below (the water line): a drop or flake there is gone.
 */
export const createWeather = (engine, opts = {}) => {
  const groundHeight = opts.groundHeight ?? null;
  const floorY = opts.floorY ?? -Infinity;
  const rain = createInstancedField(engine, {
    count: 3200,
    geo: new THREE.PlaneGeometry(0.025, 0.7),
    mat: streakSprite(rainMap, 0x8f99a3, 0.55),
    yawBillboard: true,
    // Dense and close: a 22 m box around the camera, streaks that live long
    // enough to fall from the ceiling to below the eye, none spawned within
    // arm's reach where a streak would fill the screen.
    life: [1.3, 2.1],
    floorY,
    floorAt: groundHeight,
    spawn: (o, vel, cam) => {
      let dx = (Math.random() - 0.5) * 44;
      let dz = (Math.random() - 0.5) * 44;
      if (Math.abs(dx) < 1.2 && Math.abs(dz) < 1.2) {
        dx += dx < 0 ? -1.2 : 1.2;
        dz += dz < 0 ? -1.2 : 1.2;
      }
      o.x = cam.x + dx;
      o.y = cam.y + 3 + Math.random() * 14;
      o.z = cam.z + dz;
      vel.x = 1.2;
      vel.y = -20 - Math.random() * 8;
      vel.z = 0.4;
    },
    integrate: (o, vel, dt) => {
      o.x += vel.x * dt;
      o.y += vel.y * dt;
      o.z += vel.z * dt;
    },
  });

  // Snow: a disc of flakes around the camera, spawned from below the eye to
  // well above it so the volume you look down into is full from the start;
  // each flake fades out over its last second and the disc's rim fades over
  // its outer third, so no edge of the field is ever a hard line.
  const snowFade = new THREE.InstancedBufferAttribute(new Float32Array(2600).fill(1), 1);
  const snow = createInstancedField(engine, {
    count: 2600,
    geo: new THREE.PlaneGeometry(0.22, 0.22),
    mat: blendedSprite(snowMap, 0xe8f0ff, 0.9, { fade: snowFade, edge: [26, 38], tint: true }),
    billboard: true,
    life: [8, 14],
    floorY,
    floorAt: groundHeight,
    fade: snowFade,
    fadeTime: 1,
    spawn: (o, vel, cam) => {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * 38;
      o.x = cam.x + Math.cos(a) * r;
      o.y = cam.y - 5 + Math.random() * 20;
      o.z = cam.z + Math.sin(a) * r;
      vel.x = (Math.random() - 0.5) * 0.7;
      vel.y = -1.3 - Math.random() * 0.7;
      vel.z = (Math.random() - 0.5) * 0.7;
    },
    integrate: (o, vel, dt, age) => {
      o.x += vel.x * dt + Math.sin(age * 1.3 + o.z) * 0.55 * dt;
      o.y += vel.y * dt;
      o.z += vel.z * dt + Math.cos(age * 0.9 + o.x) * 0.35 * dt;
    },
  });

  // Splashes: short-lived flat discs on the ground in a ring around the camera,
  // the cue that it is raining HERE and not only in the air.
  const splashGeo = new THREE.PlaneGeometry(0.11, 0.11);
  splashGeo.rotateX(-Math.PI / 2);
  const splashFade = new THREE.InstancedBufferAttribute(new Float32Array(360).fill(1), 1);
  const splashes = groundHeight
    ? createInstancedField(engine, {
        count: 360,
        geo: splashGeo,
        mat: blendedSprite(splashMap, 0xc8d2da, 0.5, { fade: splashFade }),
        life: [0.2, 0.4],
        fade: splashFade,
        fadeTime: 0.3,
        spawn: (o, vel, cam) => {
          const a = Math.random() * Math.PI * 2;
          const r = 1.5 + Math.random() * 9;
          o.x = cam.x + Math.cos(a) * r;
          o.z = cam.z + Math.sin(a) * r;
          o.y = groundHeight(o.x, o.z) + 0.03;
          vel.x = 0;
          vel.y = 0;
          vel.z = 0;
        },
        integrate: () => {},
      })
    : null;

  // Settled snow: flat white pixels that lie on the ground around the camera and
  // fade away after about a minute, so snow is on the ground while it falls.
  const settleGeo = new THREE.PlaneGeometry(0.1, 0.1);
  settleGeo.rotateX(-Math.PI / 2);
  const settleFade = new THREE.InstancedBufferAttribute(new Float32Array(1200).fill(1), 1);
  const settled = groundHeight
    ? createInstancedField(engine, {
        count: 1200,
        geo: settleGeo,
        mat: blendedSprite(splashMap, 0xf2f6fa, 0.85, { fade: settleFade }),
        life: [45, 75],
        fade: settleFade,
        fadeTime: 14,
        spawn: (o, vel, cam) => {
          const a = Math.random() * Math.PI * 2;
          const r = 1 + Math.sqrt(Math.random()) * 15;
          o.x = cam.x + Math.cos(a) * r;
          o.z = cam.z + Math.sin(a) * r;
          o.y = groundHeight(o.x, o.z) + 0.015;
          vel.x = 0;
          vel.y = 0;
          vel.z = 0;
        },
        integrate: () => {},
      })
    : null;

  return {
    rain,
    snow,
    splashes,
    settled,
    setRain(on) {
      rain.setEnabled(on);
      splashes?.setEnabled(on);
    },
    setSnow(on) {
      snow.setEnabled(on);
      settled?.setEnabled(on);
    },
  };
};
