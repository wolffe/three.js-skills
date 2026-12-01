import * as THREE from 'three/webgpu';
import { fog as tslFog, positionView, uniform, positionLocal, mx_fractal_noise_float, time, vec2, vec3, float, mix, smoothstep } from 'three/tsl';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';

/** Overcast daytime fog (the default preset; also the day end of the cycle). */
export const FOG_COLOR = 0xd2a67a;
export const FOG_NEAR = 80;
export const FOG_FAR = 260;
/** Range used by fog-aware materials when the rendered scene has no fog. */
const NO_FOG = 1e6;

/**
 * Scene-driven fog uniforms: read from the fog of whichever scene is being
 * rendered, so the scene fogNode and any material that fades with fog
 * (see Particles.js) share them.
 */
export const fogNear = uniform(FOG_NEAR).onRenderUpdate(({ scene }) => scene.fog?.near ?? NO_FOG);
export const fogFar = uniform(FOG_FAR).onRenderUpdate(({ scene }) => scene.fog?.far ?? NO_FOG);
const fogColor = uniform(new THREE.Color(FOG_COLOR)).onRenderUpdate(({ scene }) => scene.fog?.color);

const environmentPresets = {
    'default-overcast': {
        background: 0xa48c78,
        fog: { color: FOG_COLOR, near: FOG_NEAR, far: FOG_FAR },
        sun: { color: 0xffd9a8, intensity: 2.4, position: [24, 42, 18] },
        hemisphere: { sky: 0xd6b48c, ground: 0x6a7466, intensity: 1.25 },
        ambient: { color: 0x8899aa, intensity: 0.5 },
        exposure: 1.05,
        skybox: true,
        clouds: 0.72,
    },
    industrial: {
        background: 0x2a2a30,
        fog: { color: 0x2a2a30, near: 10, far: 80 },
        sun: { color: 0xffeedd, intensity: 1.4, position: [10, 30, 5] },
        hemisphere: { sky: 0x556677, ground: 0x222222, intensity: 0.48 },
        ambient: { color: 0x303040, intensity: 0.28 },
        exposure: 0.95,
    },
    sunny: {
        background: 0x87ceeb,
        fog: { color: 0x87ceeb, near: 50, far: 200 },
        sun: { color: 0xffffff, intensity: 2.8, position: [40, 60, 25] },
        hemisphere: { sky: 0xbbddff, ground: 0x556633, intensity: 0.95 },
        ambient: { color: 0x606080, intensity: 0.32 },
        exposure: 1.15,
        skybox: true,
    },
    dusk: {
        background: 0x6a4a62,
        fog: { color: 0x8a5a62, near: 40, far: 140 },
        sun: { color: 0xff8844, intensity: 1.4, position: [50, 8, 10] },
        hemisphere: { sky: 0xc07060, ground: 0x3a2a28, intensity: 0.58 },
        ambient: { color: 0x4a3040, intensity: 0.3 },
        exposure: 0.9,
    },
    night: {
        background: 0x14284a,
        fog: { color: 0x1c3456, near: 40, far: 160 },
        sun: { color: 0xb8c8e8, intensity: 0.42, position: [-16, 36, 12] },
        hemisphere: { sky: 0x3a5488, ground: 0x141e30, intensity: 0.4 },
        ambient: { color: 0x22304a, intensity: 0.2 },
        exposure: 0.72,
    },
};

/** The day/night cycle blends between these two presets. */
const DAY = environmentPresets['default-overcast'];
const NIGHT = environmentPresets.night;

const SHADOW_FAR = 128;
/** Default day length when the cycle is on: 50 s, the old sandbox demo speed. */
const DEFAULT_DAY_SECONDS = 50;

const configureShadows = (sun) => {
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = SHADOW_FAR;
    sun.shadow.bias = -0.00004;
    sun.shadow.normalBias = 0.008;
    sun.shadow.radius = 1.25;
    sun.shadow.intensity = 0.5;
    for (let cascade = 0; cascade < sun.shadow.getViewportCount(); cascade++) {
        sun.shadow.getCamera(cascade).layers.set(0);
    }
};

const DOME_RADIUS = 800;
const CLOUD_COLOR = 0xe0c4a2;
const CLOUD_NIGHT = 0x3a4250;

/** Sky uniforms shared by the dome shader: the zenith colour, the cloud tint and how much of the sky is cloud. */
const skyZenith = uniform(new THREE.Color(0xa48c78));
/** The two suns and two moons: directions, and how much of the night is on (moons show then). */
const sunA = uniform(new THREE.Vector3(0.4, 0.8, 0.3));
const sunB = uniform(new THREE.Vector3(0.6, 0.6, 0.5));
const moonA = uniform(new THREE.Vector3(-0.4, 0.5, -0.3));
const moonB = uniform(new THREE.Vector3(-0.7, 0.3, 0.4));
const nightAmount = uniform(0);
const cloudTint = uniform(new THREE.Color(CLOUD_COLOR));
const cloudCover = uniform(0.72);
let cloudTarget = 0.72;

/**
 * The sky: a hemisphere that follows the camera, shaded in TSL. Horizon fog
 * colour grading to the zenith, and a procedural cloud deck from fractal
 * noise projected onto a plane overhead, drifting with time, thinning
 * toward the horizon, with darker bellies where the noise is thick.
 */
const createSkyDome = () => {
    // A full sphere: below the horizon it is the fog colour, so the dome never ends in a line.
    const geo = new THREE.SphereGeometry(DOME_RADIUS, 48, 32);
    const mat = new THREE.MeshBasicNodeMaterial({
        fog: false,
        side: THREE.BackSide,
        depthWrite: false,
    });
    const dir = positionLocal.normalize();
    const up = dir.y.clamp(0, 1);
    const base = mix(fogColor, skyZenith, smoothstep(0.02, 0.6, dir.y).pow(0.7));
    const plane = dir.xz.div(up.add(0.08)).mul(1.4).add(vec2(time.mul(0.012), time.mul(0.004)));
    const n = mx_fractal_noise_float(vec3(plane, time.mul(0.008)), 4, 2.0, 0.55, 1.0).mul(0.5).add(0.5);
    const threshold = float(1).sub(cloudCover);
    const clouds = smoothstep(threshold.sub(0.3), threshold.add(0.22), n).mul(smoothstep(0.0, 0.22, up));
    const belly = float(1).sub(n.sub(threshold).clamp(0, 1).mul(0.4));
    // Celestial bodies: soft discs with a wide halo, all faint through the dirty air.
    // The orange sun is the light; a paler second sun trails it; two pale moons rise at night.
    const disc = (b, core, halo) =>
        smoothstep(core, core + 0.0015, dir.dot(b)).add(smoothstep(halo, core, dir.dot(b)).mul(0.22));
    const aboveHorizon = (b) => smoothstep(-0.03, 0.06, b.y);
    const bodies = vec3(1.0, 0.58, 0.28).mul(disc(sunA, 0.9992, 0.992)).mul(0.5).mul(aboveHorizon(sunA))
        .add(vec3(1.0, 0.94, 0.78).mul(disc(sunB, 0.9995, 0.994)).mul(0.32).mul(aboveHorizon(sunB)))
        .add(vec3(0.96, 0.93, 0.8).mul(disc(moonA, 0.9996, 0.996).add(disc(moonB, 0.9997, 0.997))).mul(0.3).mul(nightAmount));
    mat.colorNode = mix(base.add(bodies.mul(smoothstep(0.0, 0.15, up))), cloudTint.mul(belly), clouds);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -1000;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
};


const lerpHex = (a, b, t) => {
    const ar = (a >> 16) & 255;
    const ag = (a >> 8) & 255;
    const ab = a & 255;
    const br = (b >> 16) & 255;
    const bg = (b >> 8) & 255;
    const bb = b & 255;
    const r = (ar + (br - ar) * t) | 0;
    const g = (ag + (bg - ag) * t) | 0;
    const bl = (ab + (bb - ab) * t) | 0;
    return (r << 16) | (g << 8) | bl;
};

/**
 * @param {import('../engine/Engine.js').Engine} engine
 */
export const createEnvironment = (engine) => {
    SunLight.registerNode(SunLightNode); // r187: replaces renderer.library.addLight(node, light)
    /** @type {SunLight | null} */
    let sun = null;
    /** @type {THREE.HemisphereLight | null} */
    let hemi = null;
    /** @type {THREE.AmbientLight | null} */
    let ambient = null;
    let dome = null;
    let skyOn = false;
    let cycleOn = false;
    let daySeconds = DEFAULT_DAY_SECONDS;
    let timeOfDay = 0.42;
    const background = new THREE.Color();
    // Radial fog: by distance from the camera, not by view depth, so turning
    // the head does not move the fog line across the world.
    const radialFogFactor = positionView.length().sub(fogNear).div(fogFar.sub(fogNear)).clamp(0, 1);
    engine.scene.fogNode = tslFog(fogColor, radialFogFactor);

    const writeFog = (hex, near, far) => {
        if (engine.scene.fog) {
            engine.scene.fog.color.setHex(hex);
            engine.scene.fog.near = near;
            engine.scene.fog.far = far;
        } else {
            engine.scene.fog = new THREE.Fog(hex, near, far);
        }
    };

    const setBackground = (hex) => {
        background.setHex(hex);
        engine.scene.background = background;
    };

    const setSkyVisible = (on) => {
        skyOn = on;
        if (on) {
            if (!dome) {
                dome = createSkyDome();
                engine.add(dome);
            }
            dome.visible = true;
        } else if (dome) {
            dome.visible = false;
        }
    };

    const apply = (presetName) => {
        const preset = environmentPresets[presetName] ?? DAY;
        setBackground(preset.fog.color);
        skyZenith.value.setHex(preset.background);
        cloudCover.value = cloudTarget = preset.clouds ?? 0.5;
        setSkyVisible(!!preset.skybox);
        writeFog(preset.fog.color, preset.fog.near, preset.fog.far);

        if (sun) {
            engine.scene.remove(sun);
            sun.dispose();
        }
        if (hemi) engine.scene.remove(hemi);
        if (ambient) engine.scene.remove(ambient);

        sun = new SunLight(preset.sun.color, preset.sun.intensity);
        sun.position.set(...preset.sun.position).normalize();
        configureShadows(sun);
        engine.scene.add(sun);

        hemi = new THREE.HemisphereLight(
            preset.hemisphere.sky,
            preset.hemisphere.ground,
            preset.hemisphere.intensity
        );
        engine.scene.add(hemi);

        ambient = new THREE.AmbientLight(preset.ambient.color, preset.ambient.intensity);
        engine.scene.add(ambient);

        engine.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        engine.renderer.toneMappingExposure = preset.exposure;
    };

    /**
     * t = 0 midnight, 0.25 dawn, 0.5 noon, 0.75 dusk. Blends NIGHT → DAY by sun elevation.
     * Mutates the current lights/fog/exposure. Optional — leave cycle off to keep a preset.
     */
    const applyTimeOfDay = (t) => {
        timeOfDay = ((t % 1) + 1) % 1;
        const angle = (timeOfDay - 0.25) * Math.PI * 2;
        const elev = Math.sin(angle);
        // The bodies follow the true elevation (the light below keeps a floor so the night stays lit).
        sunA.value.set(Math.cos(angle), elev, 0.38).normalize();
        sunB.value.set(Math.cos(angle + 0.42), elev + 0.1, 0.72).normalize();
        moonA.value.set(-Math.cos(angle), -elev + 0.25, -0.3).normalize();
        moonB.value.set(-Math.cos(angle - 0.6), -elev + 0.05, 0.5).normalize();
        nightAmount.value = 1 - Math.pow(Math.max(0, elev), 0.5);
        const day = Math.pow(Math.max(0, elev), 0.55);
        const mix = (night, noon) => THREE.MathUtils.lerp(night, noon, day);
        const blendHex = (night, noon) => lerpHex(night, noon, day);

        if (sun) {
            const up = elev > 0.02;
            sun.position.set(Math.cos(angle), up ? Math.max(0.18, elev) : 0.45, 0.38).normalize();
            sun.intensity = up ? 0.4 + day * 2.4 : NIGHT.sun.intensity;
            sun.color.setHex(up ? DAY.sun.color : NIGHT.sun.color);
        }
        if (hemi) {
            hemi.intensity = mix(NIGHT.hemisphere.intensity, DAY.hemisphere.intensity);
            hemi.color.setHex(blendHex(NIGHT.hemisphere.sky, DAY.hemisphere.sky));
            hemi.groundColor.setHex(blendHex(NIGHT.hemisphere.ground, DAY.hemisphere.ground));
        }
        if (ambient) {
            ambient.intensity = mix(NIGHT.ambient.intensity, DAY.ambient.intensity);
            ambient.color.setHex(blendHex(NIGHT.ambient.color, DAY.ambient.color));
        }

        engine.renderer.toneMappingExposure = mix(NIGHT.exposure, DAY.exposure);
        writeFog(
            blendHex(NIGHT.fog.color, DAY.fog.color),
            mix(NIGHT.fog.near, DAY.fog.near),
            mix(NIGHT.fog.far, DAY.fog.far)
        );
        setBackground(blendHex(NIGHT.fog.color, DAY.fog.color));
        skyZenith.value.setHex(blendHex(NIGHT.background, DAY.background));
        cloudTint.value.setHex(blendHex(CLOUD_NIGHT, CLOUD_COLOR));
    };

    // The sky as the scene's environment map: a small PMREM of the dome shader,
    // refreshed every few seconds, so wet ground, water and anything glossy
    // reflects the cloud deck instead of a bare sun.
    const pmrem = new THREE.PMREMGenerator(engine.renderer);
    const skyScene = new THREE.Scene();
    let skyProbe = null;
    let envTimer = 0;
    let envMap = null;
    const refreshEnvironment = () => {
        if (!dome) return;
        if (!skyProbe) {
            skyProbe = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), dome.material);
            skyScene.add(skyProbe);
        }
        const next = pmrem.fromScene(skyScene, 0, 0.1, 50);
        engine.scene.environment = next.texture;
        engine.scene.environmentIntensity = 0.85;
        if (envMap) envMap.dispose();
        envMap = next;
    };

    engine.onUpdate((dt) => {
        cloudCover.value += (cloudTarget - cloudCover.value) * Math.min(1, dt / 8);
        if (dome?.visible) {
            dome.position.copy(engine.camera.position);
            envTimer -= dt;
            if (envTimer <= 0) {
                envTimer = 10;
                refreshEnvironment();
            }
        }
        if (!cycleOn) return;
        timeOfDay = (timeOfDay + dt / daySeconds) % 1;
        applyTimeOfDay(timeOfDay);
    });

    return {
        load: apply,
        get sun() {
            return sun;
        },
        getTimeOfDay: () => timeOfDay,
        setTimeOfDay: applyTimeOfDay,
        setCycle(on) {
            cycleOn = !!on;
            if (cycleOn) applyTimeOfDay(timeOfDay);
        },
        /** Seconds for one full day and night when the cycle is on. */
        setDayLength(seconds) {
            daySeconds = Math.max(1, Number(seconds) || DEFAULT_DAY_SECONDS);
        },
        /** How much of the sky the cloud deck covers, 0 clear .. 1 overcast. */
        /** The cover eases to the value over about eight seconds, so weather never snaps. */
        setCloudCover(value) {
            cloudTarget = Math.max(0, Math.min(1, Number(value) || 0));
        },
    };
};
