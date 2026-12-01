import * as THREE from 'three/webgpu';

/** Deterministic 2D hash in [0, 1). */
export const hash2 = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return s - Math.floor(s);
};

/** Deterministic 3D hash in [0, 1). */
export const hash3 = (x, y, z) => {
    const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    return s - Math.floor(s);
};

/** Interpolates between two angles along the shortest arc. */
export const lerpAngle = (a, b, t) => {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
};

/** Copies a Jolt quaternion into a THREE.Quaternion. */
export const joltQuat = (q, out) => out.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());

/** Copies a Jolt Vec3/RVec3 into a THREE.Vector3. */
export const joltVec3 = (v, out) => out.set(v.GetX(), v.GetY(), v.GetZ());

/** Adds a shadowed mesh to a parent at a local position. */
export const addMesh = (parent, geo, mat, px = 0, py = 0, pz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
};
