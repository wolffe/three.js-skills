/**
 * The expedition tent, after the polar tunnel tents. Built the way the
 * procedural-geometry skill asks, kept low-poly: four hoop poles (revolve),
 * fabric lofted between them with a sag that deepens toward the crown, end
 * walls with an inset door in a frame and a port window, orange zip bands
 * proud of the fabric with a panel gap either side, a groundsheet skirt, guy
 * lines to pegs, and a lamp inside that comes up at night. T pitches it on
 * the ground ahead and packs it again. About 1,400 triangles.
 */

import * as THREE from 'three/webgpu';

const LENGTH = 3.4;
const RADIUS = 1.25;
const HOOPS = 4;
const ARC_SEGS = 14;
const SPAN_SEGS = 5;

/** A lofted fabric panel between two hoops: a half-tube whose radius sags between them. */
const fabricSpan = (z0, z1) => {
  const pos = [];
  const nrm = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= SPAN_SEGS; j++) {
    const t = j / SPAN_SEGS;
    const z = z0 + (z1 - z0) * t;
    const sagAlong = Math.sin(Math.PI * t);
    for (let i = 0; i <= ARC_SEGS; i++) {
      const a = (i / ARC_SEGS) * Math.PI;
      // The sag is deepest at the crown and vanishes at the hem, where the fabric is pegged.
      const r = RADIUS - 0.075 * sagAlong * (0.35 + 0.65 * Math.sin(a));
      pos.push(Math.cos(a) * r, Math.sin(a) * r, z);
      nrm.push(Math.cos(a), Math.sin(a), 0);
      uv.push(i / ARC_SEGS, t);
    }
  }
  const W = ARC_SEGS + 1;
  for (let j = 0; j < SPAN_SEGS; j++) {
    for (let i = 0; i < ARC_SEGS; i++) {
      const a = j * W + i;
      idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
};

/**
 * @param {import('../../engine/Engine.js').Engine} engine
 * @param {ReturnType<typeof import('../../physics/PhysicsWorld.js').createPhysicsWorld>} physics
 */
export const createTent = (engine, physics) => {
  const group = new THREE.Group();
  group.visible = false;

  const fabric = new THREE.MeshStandardNodeMaterial({ color: 0xe4e7e8, roughness: 0.9, metalness: 0, fog: true, side: THREE.DoubleSide });
  const orange = new THREE.MeshStandardNodeMaterial({ color: 0xd8742a, roughness: 0.75, metalness: 0, fog: true, side: THREE.DoubleSide });
  const pole = new THREE.MeshStandardNodeMaterial({ color: 0x3a3f44, roughness: 0.45, metalness: 0.6, fog: true });
  const dark = new THREE.MeshStandardNodeMaterial({ color: 0x1e2226, roughness: 0.6, metalness: 0.2, fog: true });
  const skirtMat = new THREE.MeshStandardNodeMaterial({ color: 0x454a4c, roughness: 0.95, metalness: 0, fog: true });

  const shadowed = (mesh) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // Hoops: the frame, half tori standing on the ground, and the fabric lofted between them.
  const hoopZ = [];
  for (let i = 0; i < HOOPS; i++) hoopZ.push(-LENGTH / 2 + (LENGTH / (HOOPS - 1)) * i);
  const hoopGeo = new THREE.TorusGeometry(RADIUS + 0.015, 0.028, 6, ARC_SEGS, Math.PI);
  for (const z of hoopZ) {
    const hoop = new THREE.Mesh(hoopGeo, pole);
    hoop.position.z = z;
    group.add(hoop);
  }
  for (let i = 0; i < HOOPS - 1; i++) group.add(shadowed(new THREE.Mesh(fabricSpan(hoopZ[i], hoopZ[i + 1]), fabric)));

  // Zip bands: orange strips sitting proud of the hoops, with a thin dark gap either side.
  const bandGeo = new THREE.TorusGeometry(RADIUS + 0.035, 0.07, 4, ARC_SEGS, Math.PI);
  bandGeo.scale(1, 1, 1.6);
  const gapGeo = new THREE.TorusGeometry(RADIUS + 0.02, 0.012, 4, ARC_SEGS, Math.PI);
  for (const z of [hoopZ[0] + 0.18, 0, hoopZ[HOOPS - 1] - 0.18]) {
    const band = new THREE.Mesh(bandGeo, orange);
    band.position.z = z;
    group.add(band);
    for (const dz of [-0.13, 0.13]) {
      const gap = new THREE.Mesh(gapGeo, dark);
      gap.position.z = z + dz;
      group.add(gap);
    }
  }

  // End walls: half discs set a little inside the hoop, so the hoop reads as a rim.
  const endGeo = new THREE.CircleGeometry(RADIUS - 0.01, ARC_SEGS, 0, Math.PI);
  for (const sign of [1, -1]) {
    const wall = shadowed(new THREE.Mesh(endGeo, fabric));
    wall.position.z = sign * (LENGTH / 2 - 0.02);
    if (sign < 0) wall.rotation.y = Math.PI;
    group.add(wall);
  }
  // The door: inset 8 cm into the front wall inside a frame of four rails, a sill at the foot.
  const zf = LENGTH / 2;
  const doorW = 0.72;
  const doorH = 1.55;
  const doorY = doorH / 2;
  const inset = 0.08;
  const doorPanel = new THREE.Mesh(new THREE.PlaneGeometry(doorW, doorH), dark);
  doorPanel.position.set(0, doorY, zf - inset);
  group.add(doorPanel);
  const rail = (w, h, d, x, y, z, mat = pole) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  rail(0.05, doorH + 0.05, inset + 0.02, -doorW / 2 - 0.025, doorY, zf - inset / 2);
  rail(0.05, doorH + 0.05, inset + 0.02, doorW / 2 + 0.025, doorY, zf - inset / 2);
  rail(doorW + 0.1, 0.05, inset + 0.02, 0, doorH + 0.025, zf - inset / 2);
  rail(doorW + 0.1, 0.04, inset + 0.06, 0, 0.02, zf - inset / 2, dark);
  // Reveals: the inset's side faces, so the door reads as a recess.
  rail(0.012, doorH, inset, -doorW / 2, doorY, zf - inset / 2, fabric);
  rail(0.012, doorH, inset, doorW / 2, doorY, zf - inset / 2, fabric);
  // Port window with a rim, and the label plate.
  const port = new THREE.Mesh(new THREE.CircleGeometry(0.22, 10), dark);
  port.position.set(-0.72, 0.78, zf + 0.005);
  group.add(port);
  const portRim = new THREE.Mesh(new THREE.TorusGeometry(0.23, 0.02, 4, 10), pole);
  portRim.position.copy(port.position);
  group.add(portRim);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.14), orange);
  plate.position.set(0.72, 0.9, zf + 0.004);
  group.add(plate);

  // Groundsheet skirt: a flat hem around the base, and the floor inside.
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(RADIUS * 2 + 0.5, LENGTH + 0.5), skirtMat);
  skirt.rotation.x = -Math.PI / 2;
  skirt.position.y = 0.012;
  skirt.receiveShadow = true;
  group.add(skirt);

  // Guy lines from the end hoops down to pegs, with a peg each.
  const lineGeo = new THREE.CylinderGeometry(0.006, 0.006, 1, 4, 1);
  const pegGeo = new THREE.BoxGeometry(0.05, 0.16, 0.05);
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    from.set(sx * RADIUS * 0.62, RADIUS * 0.8, sz * (LENGTH / 2 - 0.05));
    to.set(sx * (RADIUS + 0.9), 0.05, sz * (LENGTH / 2 + 0.7));
    const line = new THREE.Mesh(lineGeo, dark);
    mid.addVectors(from, to).multiplyScalar(0.5);
    dir.subVectors(to, from);
    line.position.copy(mid);
    line.scale.y = dir.length();
    line.quaternion.setFromUnitVectors(up, dir.normalize());
    group.add(line);
    const peg = new THREE.Mesh(pegGeo, pole);
    peg.position.set(to.x, 0.06, to.z);
    peg.rotation.z = -sx * 0.5;
    group.add(peg);
  }

  // The lamp inside and its glow through the fabric.
  const lamp = new THREE.PointLight(0xffc98a, 0, 7, 1.5);
  lamp.position.set(0, 1.35, 0);
  group.add(lamp);
  const lampGlow = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicNodeMaterial({ color: 0xffd9a0, fog: true }));
  lampGlow.position.copy(lamp.position);
  group.add(lampGlow);

  engine.add(group);

  let deployed = false;
  let colliderId = null;
  let scale = 0;
  let night = 0;

  return {
    get deployed() {
      return deployed;
    },
    /** Pitch it with its door toward the player, at ground height, facing `yaw`. */
    deploy(x, y, z, yaw) {
      group.position.set(x, y, z);
      group.rotation.set(0, yaw + Math.PI, 0);
      group.visible = true;
      deployed = true;
      scale = 0.01;
      colliderId = physics.addStaticBox(
        'tent',
        { x, y: y + RADIUS * 0.45, z },
        [RADIUS * 0.95, RADIUS * 0.45, LENGTH / 2],
        null,
        { x: 0, y: yaw + Math.PI, z: 0 }
      );
    },
    pack() {
      deployed = false;
      if (colliderId !== null) {
        physics.removeStatic(colliderId);
        colliderId = null;
      }
    },
    /** Per frame: pops up when pitched, folds when packed; the lamp follows the night. */
    update(dt) {
      scale += ((deployed ? 1 : 0) - scale) * Math.min(1, dt * 6);
      if (!deployed && scale < 0.02) {
        group.visible = false;
        return;
      }
      const k = Math.max(0.01, scale);
      group.scale.set(k, k, k);
      lamp.intensity = 2.2 * night * scale;
      lampGlow.visible = night > 0.1;
    },
    setNight(v) {
      night = v;
    },
  };
};
