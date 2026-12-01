import * as THREE from 'three/webgpu';
import {
  createFirstPersonCamera,
  createThirdPersonCamera,
  createCameraManager,
} from '../camera/CameraManager.js';
import { CHARACTER } from '../physics/PhysicsWorld.js';
import { lerpAngle } from '../engine/Util.js';

/** @typedef {import('../engine/Engine.js').Engine} Engine */
/** @typedef {ReturnType<import('./CharacterModel.js').createCharacterModel>} CharacterModel */

const { clamp, lerp } = THREE.MathUtils;

const TURN_RATE = 18;
const TP_DISTANCE_MIN = 1.2;
const TP_DISTANCE_MAX = 14;
const TP_DISTANCE_STEP = 0.45;
const TP_HEIGHT = 0.5;

/** Fixed locomotion — games import createPlayer; tweak via Always Run only. */
const WALK_SPEED = 4;
const RUN_SPEED = 7;
const CROUCH_SPEED = 2;
const { height: STANDING_HEIGHT, crouchHeight: CROUCH_HEIGHT, jumpForce: JUMP_FORCE, radius } = CHARACTER;
const STANDING_EYE_HEIGHT = 1.6;
const CROUCH_EYE_HEIGHT = 0.9;

/** Camera forward on the ground plane (+Z object faces this when yaw = 0). */
const forwardFacing = (yaw) => Math.atan2(-Math.sin(yaw), -Math.cos(yaw));

/**
 * @param {Engine} engine
 * @param {Awaited<ReturnType<import('../physics/PhysicsWorld.js').createPhysicsWorld>>} physics
 * @param {ReturnType<import('../input/InputManager.js').createInputManager>} input
 * @param {object} settings
 * @param {CharacterModel} character
 */
export const createPlayer = (engine, physics, input, settings, character) => {
  const cameraManager = createCameraManager(engine.camera, { fov: settings.fov });
  const fpCamera = createFirstPersonCamera({ sensitivity: settings.mouseSensitivity });
  const anchorHeight = character.anchorHeight;
  const tpCamera = createThirdPersonCamera({
    distance: settings.thirdPersonDistance ?? 3,
    height: settings.thirdPersonHeight ?? TP_HEIGHT,
    sensitivity: settings.mouseSensitivity,
  });

  physics.createCharacter({
    height: STANDING_HEIGHT,
    radius,
    crouchHeight: CROUCH_HEIGHT,
    position: { x: 0, y: physics.halfHeight(STANDING_HEIGHT, radius), z: 0 },
  });

  engine.add(character.root);
  character.setVisible(settings.viewMode === 'thirdPerson');

  let enabled = true;
  let facing = 0;
  let currentHeight = STANDING_HEIGHT;
  let jumpPressed = false;
  let isMoving = false;
  let moveSpeed = 0;
  /** @type {null | (() => { x: number, y: number, z: number })} */
  let followOverride = null;
  let hideCharacter = false;

  const target = { x: 0, y: anchorHeight, z: 0 };
  const camOpts = { sensitivity: 0, invertMouse: false, distance: 3, height: TP_HEIGHT };
  const wishDir = { x: 0, z: 0 };
  const animState = { speed: 0, grounded: false, runSpeed: RUN_SPEED };

  /** Orbit anchor on the body. Shared object — read before the next call. */
  const getTarget = () => {
    if (followOverride) return followOverride();
    const pos = physics.getCharacterPosition();
    if (!pos) {
      target.x = 0;
      target.y = anchorHeight;
      target.z = 0;
      return target;
    }
    const feetY = pos.y - physics.halfHeight(physics.character.height, radius);
    target.x = pos.x;
    target.y = feetY + anchorHeight;
    target.z = pos.z;
    return target;
  };

  const cameraOpts = () => {
    camOpts.sensitivity = settings.mouseSensitivity;
    camOpts.invertMouse = !!settings.invertMouse;
    camOpts.distance = settings.thirdPersonDistance ?? 3;
    camOpts.height = settings.thirdPersonHeight ?? TP_HEIGHT;
    return camOpts;
  };

  const applyCameraMode = () => {
    character.setVisible(!hideCharacter && settings.viewMode === 'thirdPerson');
    if (settings.viewMode === 'firstPerson' && !followOverride) {
      cameraManager.setController(fpCamera.bind(input, cameraOpts));
    } else {
      cameraManager.setController(tpCamera.bind(input, getTarget, cameraOpts));
    }
  };

  applyCameraMode();

  /** 0 standing → 1 fully crouched, from the eased capsule height. */
  const crouchBlend = () =>
    clamp((STANDING_HEIGHT - currentHeight) / (STANDING_HEIGHT - CROUCH_HEIGHT), 0, 1);
  const eyeHeight = (t) => lerp(STANDING_EYE_HEIGHT, CROUCH_EYE_HEIGHT, t);

  const update = (dt) => {
    if (!physics.character) return;

    if (settings.fov !== engine.camera.fov) cameraManager.setFov(settings.fov);

    if (!enabled) {
      cameraManager.update(dt);
      physics.step(dt);
      return;
    }

    const crouchHeld = input.isAction('crouch');
    physics.setCrouching(crouchHeld);

    const targetHeight = crouchHeld ? CROUCH_HEIGHT : STANDING_HEIGHT;
    currentHeight += (targetHeight - currentHeight) * Math.min(1, dt * 10);

    const wantJump = input.isAction('jump');
    const doJump = wantJump && !jumpPressed && (physics.character.grounded || physics.character.waterWalk) && !crouchHeld;
    jumpPressed = wantJump;

    cameraManager.update(dt);

    const move = input.getMove();
    let speed = WALK_SPEED;
    if (crouchHeld) speed = CROUCH_SPEED;
    else if (settings.alwaysRun || input.isAction('sprint')) speed = RUN_SPEED;

    const yaw =
      settings.viewMode === 'firstPerson' ? fpCamera.rotation.yaw : tpCamera.orbit.yaw;

    isMoving = move.x !== 0 || move.z !== 0;
    moveSpeed = isMoving ? speed : 0;

    if (isMoving) {
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      wishDir.x = move.x * cos + move.z * sin;
      wishDir.z = -move.x * sin + move.z * cos;
      const len = Math.hypot(wishDir.x, wishDir.z) || 1;
      wishDir.x /= len;
      wishDir.z /= len;
      physics.moveCharacter(wishDir, speed, doJump, dt, JUMP_FORCE);
      if (settings.viewMode === 'thirdPerson') {
        facing = lerpAngle(
          facing,
          Math.atan2(wishDir.x, wishDir.z),
          1 - Math.exp(-TURN_RATE * dt)
        );
      }
    } else {
      wishDir.x = 0;
      wishDir.z = 0;
      physics.moveCharacter(wishDir, 0, doJump, dt, JUMP_FORCE);
    }

    physics.step(dt);

    const pos = physics.getCharacterPosition();
    if (!pos) return;

    const t = crouchBlend();
    const eye = eyeHeight(t);
    const halfH = physics.halfHeight(physics.character.height, radius);
    const feetY = pos.y - halfH;

    if (settings.viewMode === 'firstPerson') {
      engine.camera.position.set(pos.x, pos.y + eye - radius, pos.z);
    } else {
      character.setTransform(feetY, pos.x, pos.z, facing, t);
      animState.speed = moveSpeed;
      animState.grounded = physics.character.grounded;
      character.update(dt, animState);
    }
  };

  const lookDir = new THREE.Vector3();
  const holdQuat = new THREE.Quaternion();
  const holdEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  const getHoldPoint = (dist = 1.1) => {
    const pos = physics.getCharacterPosition();
    if (!pos) return { x: 0, y: 1, z: 0 };

    if (settings.viewMode === 'firstPerson' && !followOverride) {
      const eye = eyeHeight(crouchBlend());
      holdEuler.set(fpCamera.rotation.pitch, fpCamera.rotation.yaw, 0);
      holdQuat.setFromEuler(holdEuler);
      lookDir.set(0, 0, -1).applyQuaternion(holdQuat);
      return {
        x: pos.x + lookDir.x * dist,
        y: pos.y + eye - radius + lookDir.y * dist - 0.15,
        z: pos.z + lookDir.z * dist,
      };
    }

    const yaw = facing;
    return {
      x: pos.x + Math.sin(yaw) * dist,
      y: pos.y + 0.35,
      z: pos.z + Math.cos(yaw) * dist,
    };
  };

  engine.onUpdate(update);

  return {
    /** Point the view at a world (x, z) from where the player stands: for scripted shots and tests. */
    lookToward(x, z, pitch = null) {
      const p = physics.getCharacterPosition ? physics.getCharacterPosition() : engine.camera.position;
      const yaw = Math.atan2(-(x - p.x), -(z - p.z));
      fpCamera.rotation.yaw = yaw;
      tpCamera.orbit.yaw = yaw;
      if (pitch !== null) fpCamera.rotation.pitch = pitch;
    },
    enable() {
      enabled = true;
    },
    disable() {
      enabled = false;
    },
    setFollowTarget(fn) {
      followOverride = fn;
      hideCharacter = !!fn;
      if (fn) settings.viewMode = 'thirdPerson';
      applyCameraMode();
    },
    clearFollowTarget() {
      followOverride = null;
      hideCharacter = false;
      applyCameraMode();
    },
    aimOrbitBehind(subjectYaw) {
      tpCamera.orbit.yaw = subjectYaw + Math.PI;
      tpCamera.orbit.pitch = 0.32;
      fpCamera.rotation.yaw = tpCamera.orbit.yaw;
    },
    setViewMode(mode) {
      const prev = settings.viewMode;
      settings.viewMode = mode;
      if (mode === 'thirdPerson' && prev !== 'thirdPerson') {
        tpCamera.orbit.yaw = fpCamera.rotation.yaw;
        facing = forwardFacing(tpCamera.orbit.yaw);
      } else if (mode === 'firstPerson' && prev !== 'firstPerson') {
        fpCamera.rotation.yaw = tpCamera.orbit.yaw;
      }
      applyCameraMode();
    },
    toggleViewMode() {
      this.setViewMode(settings.viewMode === 'firstPerson' ? 'thirdPerson' : 'firstPerson');
    },
    zoomOrbit(steps) {
      const cur = settings.thirdPersonDistance ?? 3;
      settings.thirdPersonDistance = clamp(cur + steps * TP_DISTANCE_STEP, TP_DISTANCE_MIN, TP_DISTANCE_MAX);
    },
    refreshCameraBindings() {
      applyCameraMode();
    },
    get enabled() {
      return enabled;
    },
    getHoldPoint,
    /** Capsule centre — shared object, copy it if you keep it across frames. */
    getPosition() {
      return physics.getCharacterPosition();
    },
    getFacing() {
      if (settings.viewMode === 'firstPerson' && !followOverride) {
        return forwardFacing(fpCamera.rotation.yaw);
      }
      return facing;
    },
  };
};
