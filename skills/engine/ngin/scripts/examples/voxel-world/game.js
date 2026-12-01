/**
 * NGIN: an infinite block world on a cold volcanic planet. Boot the engine,
 * stream chunks around the player, spawn on a flat plaza with the campfire
 * and the particle gallery, wake geysers and glowing plants as their chunks
 * arrive, run the weather and the wet ground, bob the camera as you walk.
 */

import GUI from 'lil-gui';
import * as THREE from 'three/webgpu';
import { color, uniform, uniformArray } from 'three/tsl';
import { createEngine } from '../../engine/Engine.js';
import { createInputManager } from '../../input/InputManager.js';
import { createPhysicsWorld } from '../../physics/PhysicsWorld.js';
import { createEnvironment } from '../../graphics/Environment.js';
import { createMaterialLibrary } from '../../graphics/MaterialLibrary.js';
import { createWeather } from '../../graphics/Weather.js';
import { createAO } from '../../graphics/AO.js';
import { createEffect, setParticleLight } from '../../graphics/Particles.js';
import { effectNames } from '../../graphics/ParticleEffects.js';
import { createCharacterModel } from '../../player/CharacterModel.js';
import { createPlayer } from '../../player/Player.js';
import { createFlashlight } from '../../player/Flashlight.js';
import { createFirePit } from '../../world/FirePit.js';
import { createFan } from '../../world/Fan.js';
import { createParticleGallery } from '../../world/ParticleGallery.js';
import { hash2 } from './noise.js';
import { createSoundscape } from './audio.js';
import { createBlockAtlas } from './atlas.js';
import { createCrystalField } from './crystals.js';
import { createArtifacts } from './artifacts.js';
import { createDevice } from './device.js';
import { createTent } from './tent.js';
import { CAUSTIC_SLOTS, createGroundMaterial } from './ground.js';
import { createChunkWorld } from './chunks.js';
import { createMinimap } from './minimap.js';
import { createWaterMaterial } from './water.js';
import { PlanarReflection } from './planar-reflection.js';
import { CHUNK, SEA, findSpawn, heightAt, snowLineAt, surfaceAt } from './terrain.js';
import { jitterAt } from './mesher.js';
import * as B from './blocks.js';

const DEFAULT_SEED = 1980;
/** Chunks of terrain in every direction; fog ends just inside it. */
const VIEW_RADIUS = 11;
const PHYSICS_RADIUS = 2;
const FOG_NEAR = (VIEW_RADIUS - 4) * CHUNK;
const FOG_FAR = (VIEW_RADIUS - 0.5) * CHUNK;
const DPR_KEY = 'ngin.pixelRatio';
const DPR_STEPS = [0.85, 1, 1.25, 1.5, 2];
/** One day and night, like Hard Road: 30 minutes of each. */
const DAY_SECONDS = 3600;
/** Where the day starts: dusk. 0 midnight, 0.25 dawn, 0.5 noon, 0.75 dusk. */
const START_TIME = 0.7;
/** Quake temp-entity name of the geyser jet in the effect registry: TE_SPRAY, tall, with steam. */
const TE_GEYSER = 'TE_GEYSER';
const GEYSER_ERUPTION = 3.5;
/** Point lights shared by the nearest glowing plants. */
const GLOW_LIGHTS = 24;
const GLOW_COLOR = 0x5ef0c8;

const readDpr = () => {
  const n = Number(localStorage.getItem(DPR_KEY));
  return DPR_STEPS.includes(n) ? n : 1;
};

/** 0 at night .. 1 in full day, from the clock. */
const daylightAt = (timeOfDay) => Math.max(0, Math.sin((timeOfDay - 0.25) * Math.PI * 2));
const smoothstepJs = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ onBoot?: (label: string, pct: number) => void }} [opts]
 */
export const createGame = async (canvas, { onBoot = () => {} } = {}) => {
  const params = new URLSearchParams(location.search);
  const seed = (Number.parseInt(params.get('seed') ?? '', 10) || DEFAULT_SEED) | 0;

  const settings = {
    alwaysRun: false,
    viewMode: 'firstPerson',
    lookMode: 'drag',
    fov: 75,
    mouseSensitivity: 0.003,
    thirdPersonDistance: 4,
    thirdPersonHeight: 0.6,
    headBob: 1,
    dayNight: true,
    timeOfDay: START_TIME,
    autoWeather: true,
    rain: false,
    snow: false,
    ao: true,
    lens: -0.15,
    reflections: true,
    freeCamera: false,
    volume: 0.6,
    pixelRatio: readDpr(),
  };

  onBoot('Starting engine', 8);
  const engine = await createEngine(canvas, { renderer: { pixelRatio: settings.pixelRatio } });
  const input = createInputManager(canvas, engine);
  input.setLookMode(settings.lookMode);

  onBoot('Starting physics', 20);
  const physics = await createPhysicsWorld(engine);
  const environment = createEnvironment(engine);
  const materials = createMaterialLibrary();
  const weather = createWeather(engine, {
    // The surface under a point: the water line over the sea, else the block top with its plate's lift.
    groundHeight: (x, z) => {
      const bx = Math.floor(x);
      const bz = Math.floor(z);
      const h = heightAt(bx, bz, seed);
      return h <= SEA ? SEA + 1.02 : h + 1 + jitterAt(bx, bz, seed);
    },
    floorY: SEA + 1,
  });
  const ao = createAO(engine);
  ao.setSaturation(0.72);
  ao.setDistortion(settings.lens);
  ao.setEnabled(settings.ao);
  const character = createCharacterModel();

  environment.load('default-overcast');
  environment.setDayLength(DAY_SECONDS);
  environment.setTimeOfDay(START_TIME);
  environment.setCycle(settings.dayNight);
  engine.scene.fog.near = FOG_NEAR;
  engine.scene.fog.far = FOG_FAR;

  onBoot('Painting blocks', 30);
  const atlas = createBlockAtlas();
  // Weather and light terms the ground material reads; integrated every frame below.
  const wetness = uniform(0);
  const snowCover = uniform(0);
  const snowLine = uniform(44);
  const glow = uniform(0);
  const skyTint = uniform(new THREE.Color(0xb8cce0));
  const sunDir = uniform(new THREE.Vector3(0.4, 0.8, 0.3));
  const sunTint = uniform(new THREE.Color(0x808080));
  /** The nearest crystal clusters (x, y, z, radius) for the ground's caustics; radius 0 is an empty slot. */
  const crystalSlots = uniformArray(Array.from({ length: CAUSTIC_SLOTS }, () => new THREE.Vector4(0, 0, 0, 0)));
  const groundUniforms = { wetness, snowCover, snowLine, glow, skyTint, sunDir, sunTint, crystals: crystalSlots };
  const blockMaterial = createGroundMaterial(atlas, groundUniforms);
  const cutoutMaterial = createGroundMaterial(atlas, groundUniforms, { doubleSided: true });
  // Crystal: a true glass, no texture: transmission for refraction, the sky for
  // reflection, a thin-film sheen, teal depth, and a teal inner glow at night.
  const glassMaterial = new THREE.MeshPhysicalNodeMaterial({
    color: 0xd8f2ee,
    roughness: 0.04,
    metalness: 0,
    transmission: 0.92,
    ior: 1.6,
    thickness: 0.7,
    attenuationColor: new THREE.Color(0x8fd8cc),
    attenuationDistance: 1.2,
    iridescence: 0.25,
    iridescenceIOR: 1.3,
    envMapIntensity: 1.6,
    fog: true,
  });
  glassMaterial.emissiveNode = color(0x3fc8b4).mul(glow).mul(0.25);

  // Water: its own shader with a planar mirror of the world above the sea
  // plane, rendered each frame before the scene; the mesher marks shore faces
  // in the vertex colour for foam.
  const SEA_PLANE = SEA + 0.875;
  const reflection = new PlanarReflection(engine.renderer, { size: 512, far: FOG_FAR + 24 });
  const waterMaterial = createWaterMaterial({ reflection, planeY: SEA_PLANE });
  engine.camera.layers.enable(2);
  engine.onLateUpdate(() => {
    // Project the anomaly to the screen for the post-stage haze; strength fades with distance.
    {
      const cam = engine.camera;
      const dist = cam.position.distanceTo(anomalyPos);
      anomalyNdc.copy(anomalyPos).project(cam);
      const inFront = anomalyNdc.z < 1 && Math.abs(anomalyNdc.x) < 1.6 && Math.abs(anomalyNdc.y) < 1.6;
      const radius = (2.4 * cam.projectionMatrix.elements[5]) / Math.max(1, dist) * 0.5;
      const strength = inFront ? Math.max(0, 1 - dist / 45) : 0;
      ao.setAnomaly(anomalyNdc.x * 0.5 + 0.5, 0.5 - anomalyNdc.y * 0.5, radius, strength);
    }
    if (settings.reflections) reflection.render(engine.scene, engine.camera, SEA_PLANE);
  });

  // The sea is one volume: land never dips below the sea row, so it only
  // acts where the terrain is under water.
  physics.addWaterVolume({
    minX: -1e7,
    maxX: 1e7,
    minZ: -1e7,
    maxZ: 1e7,
    minY: -8,
    maxY: SEA + 0.9,
    surfaceY: SEA + 0.875,
  });

  // Geysers and glowing plants arrive with their chunks. Spray handles are
  // pooled (an effect has no dispose); glow lights are a fixed pool handed to
  // the nearest plants each frame.
  /** @type {ReturnType<typeof createEffect>[]} */
  const sprayPool = [];
  /** @type {Map<string, Array<{ fx: ReturnType<typeof createEffect>, x: number, z: number, period: number, phase: number, erupting: boolean }>>} */
  const geysers = new Map();
  /** @type {Map<string, Array<{ x: number, y: number, z: number }>>} */
  const glowPlants = new Map();
  const chunkKey = (chunk) => `${chunk.cx},${chunk.cz}`;
  let minimap = null;
  const crystals = createCrystalField(engine);
  /** What the player carries and how they are: artifacts picked up, samples per material, hit points. */
  const vitals = { hp: 100, hurtAt: -10, artifacts: 0, samples: {}, taken: new Set() };
  /** A recipe needs 10 units; each sample adds a random 0.01 to 0.10, so about 180 samples. */
  const SAMPLE_NEED = 10;
  const SAMPLE_GAIN = [0.01, 0.1];
  const artifacts = createArtifacts(engine, vitals);
  // The vitals panel: an HP bar and the sample list, drawn from the DOM.
  const vitalsEl = document.createElement('div');
  vitalsEl.id = 'vitals';
  vitalsEl.innerHTML = '<div class="hp"><i></i></div><div class="inv"></div><div class="msg"></div>';
  document.body.appendChild(vitalsEl);
  const hpBar = vitalsEl.querySelector('.hp i');
  const invEl = vitalsEl.querySelector('.inv');
  const msgEl = vitalsEl.querySelector('.msg');
  let msgUntil = 0;
  const say = (text) => {
    msgEl.textContent = text;
    msgUntil = performance.now() + 2600;
  };
  const drawVitals = () => {
    hpBar.style.width = `${Math.max(0, vitals.hp)}%`;
    hpBar.style.background = vitals.hp > 40 ? '#5ef0c8' : '#f06a4a';
    const lines = [`artifacts ${vitals.artifacts}`];
    for (const [name, n] of Object.entries(vitals.samples)) lines.push(`${name} ${n.toFixed(2)}/${SAMPLE_NEED}${n >= SAMPLE_NEED ? ' ✓' : ''}`);
    invEl.textContent = lines.join(' · ');
    if (performance.now() > msgUntil) msgEl.textContent = '';
  };
  /** Seabed bubble columns and chimney vents, by chunk; the nearest few get an emitter from a pool. */
  const ambientFeatures = new Map();
  const AMBIENT = {
    // A bubble lives as long as its rise to the surface at half a metre a second.
    // A bubble reaches the surface at about 70 % of its life, drifts there and fades out.
    bubble: { effect: 'TE_BUBBLE', max: 8, radius: 40, pool: [], ceiling: SEA + 0.98, life: (f) => { const t = Math.max(1.2, (SEA + 1 - f.y) / 0.45 / 0.45); return [t * 0.95, t * 1.05]; } },
    vent: { effect: 'TE_VENT', max: 6, radius: 50, pool: [] },
  };

  const world = createChunkWorld(engine, physics, {
    seed,
    material: blockMaterial,
    cutoutMaterial,
    glassMaterial,
    waterMaterial,
    viewRadius: VIEW_RADIUS,
    physicsRadius: PHYSICS_RADIUS,
    onChunkLoad(chunk) {
      const list = [];
      const plants = [];
      const crystalList = [];
      const ambientList = [];
      const artifactList = [];
      for (const f of chunk.features) {
        if (f.type === 'glow') {
          plants.push(f);
          continue;
        }
        if (f.type === 'crystal') {
          crystalList.push(f);
          continue;
        }
        if (f.type === 'bubble' || f.type === 'vent') {
          ambientList.push(f);
          continue;
        }
        if (f.type === 'artifact') {
          artifactList.push(f);
          continue;
        }
        if (f.type !== 'geyser') continue;
        const fx = sprayPool.pop() ?? createEffect(engine, TE_GEYSER, { position: { x: f.x, y: f.y, z: f.z }, physics });
        fx.setPosition(f.x, f.y, f.z);
        fx.setRate(0);
        // Asleep until it erupts: an idle emitter still costs its particle update.
        fx.setEnabled(false);
        const r = hash2(Math.floor(f.x), Math.floor(f.z), seed + 137);
        // Rare and tall: a geyser rests 20 to 40 s between eruptions, so only a few are awake at once.
        list.push({ fx, x: f.x, z: f.z, period: 20 + r * 20, phase: r * 31, erupting: false, sleepAt: 0 });
        minimap?.addMark(f.x, f.z, '#e8f4ff');
      }
      if (list.length) geysers.set(chunkKey(chunk), list);
      if (plants.length) glowPlants.set(chunkKey(chunk), plants);
      crystals.addChunk(chunkKey(chunk), crystalList);
      artifacts.addChunk(chunkKey(chunk), artifactList);
      if (ambientList.length) ambientFeatures.set(chunkKey(chunk), ambientList);
    },
    onChunkUnload(chunk) {
      const key = chunkKey(chunk);
      const list = geysers.get(key);
      if (list) {
        for (const g of list) {
          g.fx.setRate(0);
          g.fx.setEnabled(false);
          sprayPool.push(g.fx);
        }
        geysers.delete(key);
      }
      glowPlants.delete(key);
      crystals.removeChunk(key);
      artifacts.removeChunk(key);
      ambientFeatures.delete(key);
    },
  });
  engine.register('world', world);

  const sound = createSoundscape({ volume: settings.volume });

  const glowLights = [];
  for (let i = 0; i < GLOW_LIGHTS; i++) {
    const light = new THREE.PointLight(GLOW_COLOR, 0, 9, 1.6);
    light.castShadow = false;
    engine.add(light);
    glowLights.push(light);
  }

  // The plaza: flat ground around the spawn, with the campfire, the two fans
  // and the row of every particle effect from the old sandbox.
  const spawn = findSpawn(seed);
  const ground = spawn.y;
  createFirePit(engine, physics, materials, { x: spawn.x + 6, y: ground, z: spawn.z + 5 });
  // The first anomaly: a shimmer that pulls at the air and the dust, west of the plaza.
  const anomalyPos = new THREE.Vector3(spawn.x - 9, ground + 1.3, spawn.z - 7);
  const anomalyFx = createEffect(engine, 'TE_ANOMALY', { position: { x: anomalyPos.x, y: anomalyPos.y, z: anomalyPos.z }, physics });
  anomalyFx.setRate(1);
  physics.addForceField({ origin: { x: anomalyPos.x, y: ground, z: anomalyPos.z }, direction: { x: 0, y: 1, z: 0 }, reach: 4.5, radius: 1.8, acceleration: 18 });
  const anomalyNdc = new THREE.Vector3();
  // The scanner in the hand: I brings it out and puts it away; its screen shows the sampler.
  let lastSample = null;
  const device = createDevice(engine, { getState: () => ({ hp: vitals.hp, artifacts: vitals.artifacts, samples: vitals.samples, need: SAMPLE_NEED, last: lastSample }) });
  const ANOMALY_RADIUS = 2.6;
  let anomalyThrowAt = 0;
  // The tent: T pitches it on the ground ahead, T again packs it.
  const tent = createTent(engine, physics);
  const tentForward = new THREE.Vector3();
  const toggleTent = () => {
    if (tent.deployed) {
      tent.pack();
      say('Tent packed');
      return;
    }
    const feet = physics.getCharacterPosition();
    engine.camera.getWorldDirection(tentForward);
    const yaw = Math.atan2(tentForward.x, tentForward.z);
    const x = feet.x + Math.sin(yaw) * 3.6;
    const z = feet.z + Math.cos(yaw) * 3.6;
    const h = heightAt(Math.floor(x), Math.floor(z), seed);
    if (h <= SEA) {
      say('Not on water');
      return;
    }
    tent.deploy(x, h + 1 + jitterAt(Math.floor(x), Math.floor(z), seed), z, yaw);
    say('Tent pitched');
  };

  // The E key: pick up an artifact within reach, or take a sample of what the crosshair rests on.
  const rayDir = new THREE.Vector3();
  const sampleName = (hit) => {
    const c = crystals.nearest(hit.x, hit.z, 1)[0];
    if (c && Math.hypot(c.x - hit.x, c.z - hit.z) < 1.8) return 'crystal';
    for (const list of glowPlants.values()) for (const f of list) if (Math.hypot(f.x - hit.x, f.z - hit.z) < 1.4) return 'lichen';
    for (const list of geysers.values()) for (const g of list) if (Math.hypot(g.x - hit.x, g.z - hit.z) < 3) return 'geyser water';
    const id = surfaceAt(Math.floor(hit.x), Math.floor(hit.z), seed);
    if (id === B.BLACK_SAND) return 'black sand';
    if (id === B.MOSS) return 'moss';
    if (id === B.SNOW) return 'snow';
    if (id === B.GRAVEL) return 'gravel';
    if (id === B.STONE || id === B.BEDROCK) return 'rock';
    return 'soil';
  };
  const interact = () => {
    const feet = physics.getCharacterPosition();
    const found = artifacts.nearest(feet.x, feet.z, 2.8);
    if (found) {
      artifacts.take(found);
      vitals.artifacts++;
      say(`Artifact picked up (${vitals.artifacts})`);
      return;
    }
    const cam = engine.camera;
    cam.getWorldDirection(rayDir);
    const hit = physics.castRay(cam.position.x, cam.position.y, cam.position.z, rayDir.x, rayDir.y, rayDir.z, 3.5);
    if (!hit) {
      say('Nothing in reach');
      return;
    }
    const name = sampleName(hit);
    const gain = SAMPLE_GAIN[0] + Math.random() * (SAMPLE_GAIN[1] - SAMPLE_GAIN[0]);
    const n = Math.min(SAMPLE_NEED, (vitals.samples[name] ?? 0) + gain);
    vitals.samples[name] = n;
    lastSample = name;
    say(n >= SAMPLE_NEED ? `${name}: recipe complete` : `Sampled ${name} (+${gain.toFixed(2)}, ${n.toFixed(2)}/${SAMPLE_NEED})`);
  };
  createFan(engine, physics, materials, { id: 'fan_up', x: spawn.x + 3, y: ground + 0.22, z: spawn.z + 10 });
  createFan(engine, physics, materials, {
    id: 'fan_side',
    x: spawn.x + 8,
    y: ground + 0.7,
    z: spawn.z + 10,
    direction: { x: 1, y: 0, z: 0 },
    reach: 7,
    acceleration: 28,
  });
  const galleryStep = 3;
  const galleryCount = effectNames().length;
  createParticleGallery(engine, physics, materials, {
    x: spawn.x - 9,
    y: ground,
    z: spawn.z - ((galleryCount - 1) * galleryStep) / 2,
    step: galleryStep,
  });

  const player = createPlayer(engine, physics, input, settings, character);
  createFlashlight(engine, input, player, settings);
  /** Smoothed first-person eye height; null means take the camera as it is. */
  let smoothEyeY = null;
  const respawn = () => {
    physics.setCharacterPosition(spawn.x + 0.5, spawn.y + physics.halfHeight() + 0.05, spawn.z + 0.5);
    if (settings.freeCamera) setFreeCamera(false);
    smoothEyeY = null;
  };

  // Free camera: the player is parked and disabled, the first-person look
  // keeps turning the camera, and this moves it. F toggles; leaving it drops
  // the character where the camera is.
  const freePos = new THREE.Vector3();
  const freeForward = new THREE.Vector3();
  const freeRight = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const setFreeCamera = (on) => {
    on = !!on;
    if (on === settings.freeCamera) return;
    settings.freeCamera = on;
    if (on) {
      if (settings.viewMode !== 'firstPerson') {
        settings.viewMode = 'firstPerson';
        player.setViewMode('firstPerson');
      }
      freePos.copy(engine.camera.position);
      player.disable();
    } else {
      physics.setCharacterPosition(freePos.x, Math.max(freePos.y - 1.6, 2) + physics.halfHeight(), freePos.z);
      player.enable();
    }
    freeCtrl?.updateDisplay();
    viewCtrl?.updateDisplay();
  };
  const flyCamera = (dt) => {
    const cam = engine.camera;
    cam.getWorldDirection(freeForward);
    freeRight.crossVectors(freeForward, UP).normalize();
    const move = input.getMove();
    const fast = input.isAction('sprint');
    const speed = fast ? 48 : 14;
    freePos.addScaledVector(freeForward, -move.z * speed * dt);
    freePos.addScaledVector(freeRight, move.x * speed * dt);
    if (input.isAction('jump')) freePos.y += speed * 0.6 * dt;
    if (input.isAction('crouch')) freePos.y -= speed * 0.6 * dt;
    freePos.y = Math.max(1, Math.min(140, freePos.y));
    cam.position.copy(freePos);
  };
  let freeCtrl = null;
  let viewCtrl = null;
  respawn();

  // Head bob: a quiet body-camera sway in first person, scaled by ground
  // speed, with a small dip on landing. Applied after the player has placed
  // the camera, so it never accumulates.
  const bobRight = new THREE.Vector3();
  let bobPhase = 0;
  let bobAmount = 0;
  let landDip = 0;
  let wasGrounded = true;
  const headBob = (dt) => {
    const state = physics.character;
    const v = state.velocity;
    const speed = Math.hypot(v.x, v.z);
    const grounded = state.grounded;
    if (grounded && !wasGrounded && v.y > -1) landDip = Math.min(0.09, 0.03 + Math.abs(state.lastFall ?? 4) * 0.012);
    wasGrounded = grounded;
    landDip *= Math.max(0, 1 - dt * 9);
    const target = grounded && speed > 0.4 ? Math.min(1, speed / 7) : 0;
    bobAmount += (target - bobAmount) * Math.min(1, dt * 7);
    bobPhase += dt * (1.5 + speed * 0.2) * Math.PI;
    if (settings.viewMode !== 'firstPerson' || settings.freeCamera) {
      smoothEyeY = null;
      return;
    }
    const cam = engine.camera;
    // Steps and slabs move the capsule in one go; let the eye catch up over a
    // few frames while on the ground, and snap when airborne or on a big move.
    if (smoothEyeY === null) smoothEyeY = cam.position.y;
    const dy = cam.position.y - smoothEyeY;
    if (!grounded || Math.abs(dy) > 1.2) smoothEyeY = cam.position.y;
    else smoothEyeY += dy * Math.min(1, dt * 11);
    cam.position.y = smoothEyeY;
    const strength = settings.headBob;
    if (strength <= 0) return;
    const vertical = Math.sin(bobPhase * 2) * 0.022 * bobAmount - landDip;
    const lateral = Math.sin(bobPhase) * 0.014 * bobAmount;
    bobRight.set(1, 0, 0).applyQuaternion(cam.quaternion);
    cam.position.y += vertical * strength;
    cam.position.addScaledVector(bobRight, lateral * strength);
    cam.rotateZ(Math.sin(bobPhase) * 0.0045 * bobAmount * strength);
  };

  onBoot('Generating the world', 40);
  await world.prime(spawn.x, spawn.z, (ready, total) => {
    onBoot(`Generating the world ${ready}/${total}`, 40 + (55 * ready) / Math.max(1, total));
  });
  respawn();

  minimap = createMinimap(document.getElementById('minimap'), { seed, size: 144, scale: 2 });
  minimap.addMark(spawn.x, spawn.z, '#ff7a22');
  for (const list of geysers.values()) for (const g of list) minimap.addMark(g.x, g.z, '#e8f4ff');

  const resize = () => engine.resize(canvas.clientWidth, canvas.clientHeight);
  resize();
  window.addEventListener('resize', resize);

  // Weather: overcast is the norm, precipitation is common, clear sky is the
  // event. Changes every few minutes. What falls depends on where you stand:
  // snow above the snow line, rain below it, switching as you climb (with a
  // little hysteresis so the boundary does not flicker). The ground wets over
  // half a minute and dries over two; snow cover settles over a minute and
  // melts over three, faster in rain.
  let weatherTimer = 25 + Math.random() * 40;
  let wet = 0;
  let snow = 0;
  let precip = false;
  let highGround = false;
  const applyAltitude = () => {
    const p = engine.camera.position;
    const line = snowLineAt(p.x, p.z, seed);
    snowLine.value = line;
    const edge = line - 3 + (highGround ? -1.5 : 1.5);
    highGround = p.y > edge;
    const rain = precip && !highGround;
    const snowing = precip && highGround;
    if (rain !== settings.rain || snowing !== settings.snow) {
      settings.rain = rain;
      settings.snow = snowing;
      applyWeather();
    }
  };
  const applyWeather = () => {
    weather.setRain(settings.rain);
    weather.setSnow(settings.snow);
    environment.setCloudCover(settings.rain ? 0.96 : settings.snow ? 0.9 : 0.72);
    rainCtrl?.updateDisplay();
    snowCtrl?.updateDisplay();
  };
  const rollWeather = () => {
    precip = Math.random() < 0.6;
    applyAltitude();
    applyWeather();
    weatherTimer = 150 + Math.random() * 300;
  };
  let rainCtrl = null;
  let snowCtrl = null;

  const gui = new GUI({ title: 'NGIN' });
  gui.domElement.style.visibility = 'hidden';
  gui.add(settings, 'alwaysRun').name('Always run');
  const cam = gui.addFolder('Camera');
  viewCtrl = cam
    .add(settings, 'viewMode', ['firstPerson', 'thirdPerson'])
    .name('view')
    .onChange((v) => {
      if (settings.freeCamera) setFreeCamera(false);
      player.setViewMode(v);
    });
  freeCtrl = cam
    .add(settings, 'freeCamera')
    .name('free camera (F)')
    .onChange((v) => {
      settings.freeCamera = !v; // setFreeCamera flips it back after checking the change
      setFreeCamera(v);
    });
  cam.add(settings, 'headBob', 0, 2, 0.05).name('head bob');
  cam
    .add(settings, 'lookMode', ['drag', 'capture'])
    .name('mouse look')
    .onChange((v) => input.setLookMode(v));
  cam.add(settings, 'fov', 50, 110, 1);
  cam.add(settings, 'mouseSensitivity', 0.0005, 0.008, 0.0001).name('sensitivity');
  cam
    .add(settings, 'pixelRatio', DPR_STEPS)
    .name('pixel ratio')
    .onChange((v) => {
      const n = Number(v);
      settings.pixelRatio = n;
      localStorage.setItem(DPR_KEY, String(n));
      engine.setPixelRatio(n);
    });
  const sky = gui.addFolder('Sky');
  sky.add(settings, 'timeOfDay', 0, 1, 0.001).name('time of day').listen().onChange((v) => environment.setTimeOfDay(v));
  const wx = gui.addFolder('Weather');
  wx.add(settings, 'autoWeather').name('changing weather');
  rainCtrl = wx.add(settings, 'rain').onChange(() => applyWeather());
  snowCtrl = wx.add(settings, 'snow').onChange(() => applyWeather());
  const worldFolder = gui.addFolder('World');
  worldFolder.add({ seed }, 'seed').disable();
  worldFolder
    .add({ newWorld: () => { location.search = `?seed=${(Math.random() * 1e6) | 0}`; } }, 'newWorld')
    .name('New world');
  worldFolder.add({ respawn }, 'respawn').name('Respawn (R)');
  cam.close();
  sky.close();
  wx.close();
  worldFolder.close();

  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyV') {
      if (settings.freeCamera) setFreeCamera(false);
      player.toggleViewMode();
      viewCtrl.updateDisplay();
    }
    if (e.code === 'KeyF') setFreeCamera(!settings.freeCamera);
    if (e.code === 'KeyR') respawn();
  });

  const hud = document.getElementById('hud');
  const forward = new THREE.Vector3();
  const focus = { x: 0, z: 0 };
  const nearPlants = [];
  let hudTimer = 0;
  let frames = 0;
  let clock = 0;
  let lightTimer = 0;
  engine.onUpdate((dt) => {
    const p = physics.getCharacterPosition();
    if (!p) return;
    if (settings.freeCamera) flyCamera(dt);
    else headBob(dt);
    focus.x = settings.freeCamera ? freePos.x : p.x;
    focus.z = settings.freeCamera ? freePos.z : p.z;
    world.update(focus.x, focus.z);
    if (p.y < -4 && !settings.freeCamera) respawn();

    // The day/night cycle rewrites the preset fog; keep it inside the loaded
    // ring and lighter than the presets: it starts late by day, a little
    // earlier at night.
    if (settings.dayNight) settings.timeOfDay = environment.getTimeOfDay();
    const daylight = daylightAt(environment.getTimeOfDay());
    const fog = engine.scene.fog;
    if (fog) {
      fog.far = Math.min(fog.far, FOG_FAR);
      fog.near = Math.max(fog.near, FOG_NEAR * (0.7 + 0.3 * daylight));
    }

    // Weather and wet ground.
    if (settings.autoWeather) {
      weatherTimer -= dt;
      if (weatherTimer <= 0) rollWeather();
      else applyAltitude();
    }
    wet += ((settings.rain ? 1 : 0) - wet) * Math.min(1, dt / (settings.rain ? 12 : 120));
    wetness.value = wet;
    snow += ((settings.snow ? 1 : 0) - snow) * Math.min(1, dt / (settings.snow ? 40 : settings.rain ? 40 : 180));
    snowCover.value = snow;
    if (engine.scene.fog) skyTint.value.copy(engine.scene.fog.color).multiplyScalar(1.15);
    const sun = environment.sun;
    if (sun) {
      sunDir.value.copy(sun.position).normalize();
      sunTint.value.copy(sun.color).multiplyScalar(Math.min(1, sun.intensity / 2.4));
    }

    // Bioluminescence comes up as the light goes.
    const night = 1 - smoothstepJs(0.04, 0.3, daylight);
    glow.value = 0.15 + night * 1.6;
    artifacts.setGlow(night);
    artifacts.update(clock);
    if (input.wasPressed('interact') && !settings.freeCamera) interact();
    if (input.wasPressed('device')) device.toggle();
    if (input.wasPressed('tent') && !settings.freeCamera) toggleTent();
    tent.update(dt);
    tent.setNight(night);
    device.update(dt, clock);
    device.setGlow(night);
    // The anomaly: inside its reach it hurts and, every so often, throws the character hard.
    {
      const feet = physics.getCharacterPosition();
      const d = Math.hypot(feet.x - anomalyPos.x, feet.z - anomalyPos.z);
      if (d < ANOMALY_RADIUS && !settings.freeCamera) {
        vitals.hp -= 22 * dt;
        vitals.hurtAt = clock;
        if (clock > anomalyThrowAt) {
          anomalyThrowAt = clock + 0.7;
          const a = Math.random() * Math.PI * 2;
          physics.launchCharacter(Math.cos(a) * 9, 7 + Math.random() * 4, Math.sin(a) * 9);
        }
      } else if (clock - vitals.hurtAt > 5) {
        vitals.hp = Math.min(100, vitals.hp + 3 * dt);
      }
      if (vitals.hp <= 0) {
        vitals.hp = 100;
        say('You died. Back at the plaza.');
        respawn();
      }
    }
    if (lightTimer > 0.25) drawVitals();
    setParticleLight(0.25 + 0.75 * (1 - night));
    lightTimer += dt;
    if (lightTimer > 0.25) {
      lightTimer = 0;
      nearPlants.length = 0;
      for (const list of glowPlants.values()) {
        for (const f of list) {
          const dx = f.x - focus.x;
          const dz = f.z - focus.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < 60 * 60) nearPlants.push({ f, d2 });
        }
      }
      nearPlants.sort((a, b) => a.d2 - b.d2);
      for (let i = 0; i < glowLights.length; i++) {
        const light = glowLights[i];
        const entry = nearPlants[i];
        if (!entry || night < 0.02) {
          light.intensity = 0;
          continue;
        }
        light.position.set(entry.f.x, entry.f.y, entry.f.z);
        light.intensity = 2.4 * night;
      }
      // The ground lights its caustics under the nearest crystal clusters.
      const nearCrystals = crystals.nearest(focus.x, focus.z, CAUSTIC_SLOTS);
      for (let i = 0; i < CAUSTIC_SLOTS; i++) {
        const c = nearCrystals[i];
        if (c) crystalSlots.array[i].set(c.x, c.y, c.z, c.radius);
        else crystalSlots.array[i].set(0, 0, 0, 0);
      }
      // Ambient emitters: the nearest bubble columns and vents take an effect from a small pool.
      for (const type in AMBIENT) {
        const spec = AMBIENT[type];
        const near = [];
        for (const list of ambientFeatures.values()) {
          for (const f of list) {
            if (f.type !== type) continue;
            const dx = f.x - focus.x;
            const dz = f.z - focus.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < spec.radius * spec.radius) near.push({ f, d2 });
          }
        }
        near.sort((a, b) => a.d2 - b.d2);
        for (let i = 0; i < spec.max; i++) {
          const entry = near[i];
          let fx = spec.pool[i];
          if (!entry) {
            if (fx) fx.setEnabled(false);
            continue;
          }
          if (!fx) {
            fx = createEffect(engine, spec.effect, { position: { x: entry.f.x, y: entry.f.y, z: entry.f.z }, physics });
            spec.pool[i] = fx;
          }
          fx.setPosition(entry.f.x, entry.f.y, entry.f.z);
          if (spec.life) fx.setLife(...spec.life(entry.f));
          if (spec.ceiling != null) fx.setCeiling(spec.ceiling);
          fx.setEnabled(true);
          fx.setRate(1);
        }
      }
    }

    clock += dt;
    let hiss = 0;
    for (const list of geysers.values()) {
      for (const g of list) {
        const erupting = (clock + g.phase) % g.period < GEYSER_ERUPTION;
        if (erupting) {
          const d = Math.hypot(g.x - focus.x, g.z - focus.z);
          hiss = Math.max(hiss, 1 - Math.min(1, d / 45));
        }
        if (erupting !== g.erupting) {
          g.erupting = erupting;
          g.fx.setRate(erupting ? 1 : 0);
          if (erupting) {
            g.fx.setEnabled(true);
          } else {
            g.sleepAt = clock + 3; // let the last drops fall before the emitter sleeps
          }
        } else if (!erupting && g.sleepAt && clock > g.sleepAt) {
          g.fx.setEnabled(false);
          g.sleepAt = 0;
        }
      }
    }
    sound.update(dt, {
      altitude: (settings.freeCamera ? freePos.y : p.y) - SEA,
      raining: settings.rain,
      snowing: settings.snow,
      hiss,
      night,
    });

    engine.camera.getWorldDirection(forward);
    minimap.update(focus.x, focus.z, Math.atan2(forward.x, -forward.z));

    frames++;
    hudTimer += dt;
    if (hud && hudTimer >= 0.5) {
      const s = world.stats();
      const fps = Math.round(frames / hudTimer);
      const at = settings.freeCamera ? freePos : p;
      const mode = settings.freeCamera ? 'free camera · ' : '';
      const sky = settings.rain ? 'rain' : settings.snow ? 'snow' : 'overcast';
      hud.textContent = `${mode}${Math.floor(at.x)}, ${Math.floor(at.y)}, ${Math.floor(at.z)} · seed ${seed} · ${sky} · ${s.ready}/${s.chunks} chunks · ${s.bodies} colliders · ${fps} fps`;
      hudTimer = 0;
      frames = 0;
    }
  });

  await engine.start();
  return {
    engine,
    player,
    settings,
    world,
    seed,
    gui,
    minimap,
    geysers,
    glowPlants,
    crystals,
    artifacts,
    vitals,
    interact,
    device,
    tent,
    anomalyPos,
    environment,
    ao,
    /** For headless checks: force the wet ground and snow cover levels. */
    setWet(v) {
      wet = Math.max(0, Math.min(1, v));
    },
    setSnow(v) {
      snow = Math.max(0, Math.min(1, v));
    },
    get snowCover() {
      return snow;
    },
    /** For headless checks: force precipitation on or off; altitude picks rain or snow. */
    setPrecip(v) {
      precip = !!v;
      applyAltitude();
      applyWeather();
    },
  };
};
