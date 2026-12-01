/**
 * Shared InstancedMesh fill: one translation (optionally uniformly scaled) per position.
 */

import * as THREE from 'three/webgpu';

const dummy = new THREE.Object3D();

/**
 * Writes `positions[i]` into instance `i`, uploads the buffer and computes the bounding sphere.
 * @param {THREE.InstancedMesh} mesh
 * @param {number[][]} positions [x, y, z] per instance
 * @param {number} [scale]
 */
export const fillInstances = (mesh, positions, scale = 1) => {
  dummy.quaternion.identity();
  dummy.scale.setScalar(scale);
  for (let i = 0; i < positions.length; i++) {
    const p = positions[i];
    dummy.position.set(p[0], p[1], p[2]);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
};
