import * as THREE from 'three/webgpu';

/** @param {import('three').PerspectiveCamera} camera @param {{ fov?: number }} [opts] */
export const createCameraManager = (camera, opts = {}) => {
  if (opts.fov != null) camera.fov = opts.fov;
  camera.updateProjectionMatrix();

  /** @type {((camera: THREE.PerspectiveCamera, dt: number) => void) | null} */
  let controller = null;

  return {
    /** @param {((camera: THREE.PerspectiveCamera, dt: number) => void) | null} fn */
    setController(fn) {
      controller = fn ?? null;
    },
    update(dt) {
      controller?.(camera, dt);
    },
    setFov(fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    },
  };
};

/** @param {{ sensitivity?: number }} [opts] */
export const createFirstPersonCamera = (opts = {}) => {
  const sensitivity = opts.sensitivity ?? 0.002;
  /** @type {{ yaw: number, pitch: number }} */
  const rotation = { yaw: 0, pitch: 0 };
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');

  return {
    rotation,
    bind(input, getOpts = () => ({})) {
      return (camera, dt) => {
        const opts = getOpts();
        const sens = opts.sensitivity ?? sensitivity;
        const { dx, dy } = input.consumeMouseDelta();
        const pitchSign = opts.invertMouse ? 1 : -1;
        rotation.yaw -= dx * sens;
        rotation.pitch += dy * sens * pitchSign;
        rotation.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, rotation.pitch));
        euler.set(rotation.pitch, rotation.yaw, 0);
        camera.quaternion.setFromEuler(euler);
      };
    },
  };
};

/** @param {{ distance?: number, height?: number, sensitivity?: number }} [opts] */
export const createThirdPersonCamera = (opts = {}) => {
  const distance = opts.distance ?? 3;
  const height = opts.height ?? 0.5;
  const sensitivity = opts.sensitivity ?? 0.002;
  /** @type {{ yaw: number, pitch: number }} */
  const orbit = { yaw: 0, pitch: 0.3 };
  const offset = new THREE.Vector3();
  const target = new THREE.Vector3();
  let hasTarget = false;

  return {
    orbit,
    bind(input, getTarget, getOpts = () => ({})) {
      hasTarget = false;
      return (camera, dt) => {
        const opts = getOpts();
        const dist = opts.distance ?? distance;
        const h = opts.height ?? height;
        const sens = opts.sensitivity ?? sensitivity;

        const { dx, dy } = input.consumeMouseDelta();
        const pitchSign = opts.invertMouse ? -1 : 1;
        orbit.yaw -= dx * sens;
        orbit.pitch += dy * sens * pitchSign;
        orbit.pitch = Math.max(0.1, Math.min(Math.PI / 2 - 0.05, orbit.pitch));

        const pos = getTarget();
        const desiredY = pos.y + h;
        const follow = 1 - Math.exp(-16 * dt);
        if (!hasTarget) {
          target.set(pos.x, desiredY, pos.z);
          hasTarget = true;
        } else {
          target.x += (pos.x - target.x) * follow;
          target.y += (desiredY - target.y) * follow;
          target.z += (pos.z - target.z) * follow;
        }

        offset.set(
          Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * dist,
          Math.sin(orbit.pitch) * dist,
          Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * dist
        );
        camera.up.set(0, 1, 0);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
      };
    },
  };
};
