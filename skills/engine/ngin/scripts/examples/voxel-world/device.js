/**
 * The scanner: the handheld device the character carries. The I key brings it
 * up in front of the camera (it slides in from below) and puts it away again.
 * Its mesh is the sci-fi device model, converted to a compact binary
 * (public/models/device.bin + .json) with a draw group per material; the two
 * dense spheres of the original are rebuilt low-poly from their bounds. The
 * glass plate on top is the screen: a canvas texture drawn in the device's
 * own UI (orange and cyan on black) with the sampler's state: HP, artifacts,
 * recipes and their progress, a ring for the sample in hand.
 */

import * as THREE from 'three/webgpu';
import { color, texture as tslTexture, uniform } from 'three/tsl';

const MODEL_URL = new URL('../public/models/device', import.meta.url).href;

/**
 * @param {import('../../engine/Engine.js').Engine} engine
 * @param {{ getState: () => { hp: number, artifacts: number, samples: Record<string, number>, need: number, last?: string } }} opts
 */
export const createDevice = (engine, opts) => {
  const camera = engine.camera;
  if (!camera.parent) engine.scene.add(camera);
  const root = new THREE.Group();
  root.visible = false;
  camera.add(root);

  // Held low-right, screen tilted toward the eye.
  const HOME = new THREE.Vector3(0.17, -0.19, -0.42);
  const AWAY = new THREE.Vector3(0.2, -0.7, -0.4);
  root.rotation.set(Math.PI / 2 - 0.75, 0.3, -0.08);
  root.scale.setScalar(0.38);

  const glow = uniform(1);
  // Every material is flagged transparent (opacity 1): the renderer's transmission pass
  // skips transparent objects, so the crystals' refraction never shows a copy of the device.
  const metal = (hex, rough = 0.5) => new THREE.MeshStandardNodeMaterial({ color: hex, roughness: rough, metalness: 0.85, fog: false, transparent: true });
  const emissive = (hex, strength) => {
    const m = new THREE.MeshStandardNodeMaterial({ color: 0x101416, roughness: 0.4, metalness: 0.2, fog: false, transparent: true });
    m.emissiveNode = color(hex).mul(glow).mul(strength);
    return m;
  };
  const materials = {
    device_body_metal: metal(0x4a5058),
    'device_body_metal.001': metal(0x2c3136, 0.6),
    device_screw: metal(0x6a7078, 0.35),
    device_button: new THREE.MeshStandardNodeMaterial({ color: 0xd0582c, roughness: 0.45, metalness: 0.2, fog: false, transparent: true }),
    device_glow: emissive(0x4fd8b8, 1.6),
    device_eye_glow: emissive(0xffa040, 1.8),
    device_glass: new THREE.MeshStandardNodeMaterial({ color: 0x9fd0d8, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.35, fog: false }),
  };
  const materialOf = (name) => materials[name] ?? materials.device_body_metal;

  // The screen: a canvas the UI is drawn on, refreshed while the device is out.
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const screenTex = new THREE.CanvasTexture(canvas);
  screenTex.colorSpace = THREE.SRGBColorSpace;
  screenTex.minFilter = THREE.LinearFilter;
  const screenMat = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true });
  screenMat.colorNode = tslTexture(screenTex).mul(1.25);
  let screenTimer = 0;

  const drawScreen = () => {
    const s = opts.getState();
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#070a0c';
    ctx.fillRect(0, 0, W, H);
    // Dot grid.
    ctx.fillStyle = '#12201f';
    for (let y = 8; y < H; y += 16) for (let x = 8; x < W; x += 16) ctx.fillRect(x, y, 2, 2);
    // Title bar.
    ctx.fillStyle = '#d0582c';
    ctx.fillRect(0, 0, W, 34);
    ctx.fillStyle = '#070a0c';
    ctx.font = 'bold 20px "IBM Plex Mono", monospace';
    ctx.fillText('SAMPLER', 12, 24);
    ctx.font = '12px "IBM Plex Mono", monospace';
    ctx.fillText('v0.3', W - 44, 24);
    // Status line.
    ctx.fillStyle = '#5ef0c8';
    ctx.font = '13px "IBM Plex Mono", monospace';
    ctx.fillText(`LINK ON  ·  ARTIFACTS ${s.artifacts}`, 12, 56);
    // HP bar.
    ctx.fillStyle = '#9aa3ab';
    ctx.fillText('VITALS', 12, 84);
    ctx.strokeStyle = '#5ef0c8';
    ctx.lineWidth = 1;
    ctx.strokeRect(12.5, 92.5, W - 25, 12);
    ctx.fillStyle = s.hp > 40 ? '#5ef0c8' : '#f06a4a';
    ctx.fillRect(14, 94, Math.max(0, (W - 28) * s.hp / 100), 9);
    // Ring gauge: the last sample's progress.
    const cx = W / 2;
    const cy = 170;
    const last = s.last && s.samples[s.last] != null ? s.last : Object.keys(s.samples)[0];
    const frac = last ? Math.min(1, s.samples[last] / s.need) : 0;
    ctx.strokeStyle = '#1e3a3a';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(cx, cy, 44, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#d0582c';
    ctx.beginPath();
    ctx.arc(cx, cy, 44, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    ctx.stroke();
    ctx.fillStyle = '#e8eef2';
    ctx.font = 'bold 18px "IBM Plex Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(frac * 100)}%`, cx, cy + 6);
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#9aa3ab';
    ctx.fillText(last ? last.toUpperCase() : 'NO SAMPLE', cx, cy + 66);
    ctx.textAlign = 'left';
    // Recipes.
    ctx.fillStyle = '#9aa3ab';
    ctx.font = '13px "IBM Plex Mono", monospace';
    ctx.fillText('RECIPES', 12, 262);
    const names = Object.keys(s.samples);
    let y = 282;
    if (!names.length) {
      ctx.fillStyle = '#3a5050';
      ctx.fillText('press E on a surface', 12, y);
    }
    for (const name of names.slice(0, 9)) {
      const n = s.samples[name];
      const done = n >= s.need;
      ctx.fillStyle = done ? '#5ef0c8' : '#e8eef2';
      ctx.fillText(`${name}`.slice(0, 13) + ` ${n.toFixed(2)}`, 12, y);
      ctx.strokeStyle = '#1e3a3a';
      ctx.lineWidth = 1;
      ctx.strokeRect(160.5, y - 10.5, 82, 10);
      ctx.fillStyle = done ? '#5ef0c8' : '#d0582c';
      ctx.fillRect(162, y - 9, 79 * Math.min(1, n / s.need), 7);
      y += 22;
    }
    // Footer.
    ctx.fillStyle = '#d0582c';
    ctx.fillRect(0, H - 26, W, 26);
    ctx.fillStyle = '#070a0c';
    ctx.font = '12px "IBM Plex Mono", monospace';
    ctx.fillText('E  SAMPLE / TAKE', 12, H - 9);
    ctx.fillText('I  STOW', W - 70, H - 9);
    screenTex.needsUpdate = true;
  };

  let shown = false;
  let slide = 0;
  let loaded = false;

  const load = async () => {
    const [meta, bin] = await Promise.all([
      fetch(MODEL_URL + '.json').then((r) => r.json()),
      fetch(MODEL_URL + '.bin').then((r) => r.arrayBuffer()),
    ]);
    const geo = new THREE.BufferGeometry();
    const o = meta.offsets;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bin, o.positions, meta.vertices * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bin, o.normals, meta.vertices * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bin, o.uvs, meta.vertices * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(bin, o.indices, meta.indices), 1));
    const mats = [];
    for (const g of meta.groups) {
      let idx = mats.indexOf(materialOf(g.material));
      if (idx < 0) idx = mats.push(materialOf(g.material)) - 1;
      geo.addGroup(g.start, g.count, idx);
    }
    const body = new THREE.Mesh(geo, mats);
    body.castShadow = false;
    body.receiveShadow = false;
    root.add(body);
    // The spheres, low-poly, in place.
    for (const [name, b] of Object.entries(meta.objects)) {
      if (!/Sphere/.test(name) || !b.material) continue;
      // The eye glows, the port window is glass; the converter kept the material current at the time.
      const matName = /eye/.test(name) ? 'device_eye_glow' : /glass/.test(name) ? 'device_glass' : b.material;
      const r = Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) * 0.5;
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), materialOf(matName));
      sphere.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
      root.add(sphere);
    }
    // The screen over the glass plate.
    const plate = meta.objects['device_glass_Cube.005'];
    if (plate) {
      const w = plate.max[0] - plate.min[0];
      const d = plate.max[2] - plate.min[2];
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.94, d * 0.94), screenMat);
      screen.rotation.x = -Math.PI / 2;
      screen.rotation.z = Math.PI;
      screen.position.set((plate.min[0] + plate.max[0]) / 2, plate.max[1] + 0.002, (plate.min[2] + plate.max[2]) / 2);
      root.add(screen);
    }
    loaded = true;
    drawScreen();
  };
  load().catch((e) => console.error('device model:', e));

  return {
    toggle() {
      shown = !shown;
      if (shown) drawScreen();
    },
    get shown() {
      return shown;
    },
    /** Per frame: slide in or out, sway a little with time, redraw the screen now and then. */
    update(dt, t) {
      slide += ((shown ? 1 : 0) - slide) * Math.min(1, dt * 7);
      root.visible = loaded && slide > 0.01;
      if (!root.visible) return;
      const k = slide * slide * (3 - 2 * slide);
      root.position.lerpVectors(AWAY, HOME, k);
      root.position.y += Math.sin(t * 1.7) * 0.004;
      root.position.x += Math.sin(t * 1.1) * 0.003;
      screenTimer += dt;
      if (shown && screenTimer > 0.4) {
        screenTimer = 0;
        drawScreen();
      }
    },
    setGlow(v) {
      glow.value = 0.8 + v * 0.6;
    },
    /** For tuning: where it sits when out (camera space), its tilt and its size. */
    setPose(x, y, z, rx, ry, rz, scale) {
      HOME.set(x, y, z);
      root.rotation.set(rx, ry, rz);
      root.scale.setScalar(scale);
    },
  };
};
