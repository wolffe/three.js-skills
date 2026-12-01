/**
 * Opaque-only SSAO applied to ambient lighting. Off by default.
 */

import * as THREE from 'three/webgpu';
import { pass, normalView, screenUV, builtinAOContext, uniform, mix, saturation, float, vec2, vec3, time, smoothstep, mx_noise_float } from 'three/tsl';
import { ssao } from 'three/addons/tsl/display/SSAONode.js';

/**
 * @param {import('../engine/Engine.js').Engine} engine
 */
export const createAO = (engine) => {
    const { renderer, scene, camera } = engine;
    const pipeline = new THREE.RenderPipeline(renderer);

    const prePass = pass(scene, camera, { samples: 0 });
    prePass.updateBeforeType = 'none';
    prePass.transparent = false;
    prePass.setLayers(new THREE.Layers());
    prePass.overrideMaterial = new THREE.MeshBasicNodeMaterial();
    prePass.overrideMaterial.fragmentNode = normalView;

    const aoPass = ssao(prePass.getTextureNode('depth'), prePass.getTextureNode(), camera);
    aoPass.updateBeforeType = 'none';
    aoPass.resolutionScale = 0.5;
    aoPass.samples.value = 8;
    aoPass.radius.value = 0.5;
    aoPass.intensity.value = 2;

    const strength = uniform(0);
    const scenePass = pass(scene, camera);
    // The beauty pass owns the frame from now on: give it the renderer's MSAA up front,
    // not only in warm(), or the scene renders without antialiasing.
    scenePass.renderTarget.samples = renderer.samples;
    scenePass.contextNode = builtinAOContext(mix(1, aoPass.getTextureNode().sample(screenUV).r, strength));
    // On the way out: a lens distortion at the edges (0 is off; negative bulges
    // the edges out like a body camera, positive pinches them), zoomed a touch
    // when pinching so the corners stay filled, then one grade: 1 leaves the
    // colour alone, below 1 mutes it.
    const grade = uniform(1);
    const barrel = uniform(0);
    const centred = screenUV.sub(0.5);
    const r2 = centred.dot(centred);
    const zoom = float(1).div(barrel.max(0).mul(0.5).add(1));
    const warped = centred.mul(r2.mul(barrel).add(1)).mul(zoom).add(0.5);
    // An anomaly: around a screen point (x, y, radius, strength) the image shimmers
    // like heat haze and is pulled a little toward the centre.
    const anomaly = uniform(new THREE.Vector4(0.5, 0.5, 0, 0));
    const toA = warped.sub(anomaly.xy);
    const mask = smoothstep(anomaly.z, anomaly.z.mul(0.15), toA.length()).mul(anomaly.w);
    const haze = vec2(
        mx_noise_float(vec3(warped.mul(28), time.mul(2.4))),
        mx_noise_float(vec3(warped.mul(28).add(19), time.mul(2.1)))
    ).mul(0.025).mul(mask);
    const bent = warped.add(haze).sub(toA.mul(mask.mul(0.08)));
    pipeline.outputNode = saturation(scenePass.getTextureNode().sample(bent), grade);
    let enabled = false;
    const updateAO = () => {
        const frame = { renderer };
        prePass.updateBefore(frame);
        aoPass.updateBefore(frame);
    };
    engine.setDraw(() => {
        if (enabled) updateAO();
        pipeline.render();
    });

    return {
        async warm(onProgress = () => { }) {
            const previousContext = renderer.contextNode;
            const previousOverride = scene.overrideMaterial;
            const previousMask = camera.layers.mask;
            const previousTransparent = renderer.transparent;
            scenePass.renderTarget.samples = renderer.samples;
            try {
                onProgress('Compiling AO geometry');
                scene.overrideMaterial = prePass.overrideMaterial;
                camera.layers.mask = prePass.getLayers().mask;
                renderer.transparent = false;
                await prePass.compileAsync(renderer);
                scene.overrideMaterial = previousOverride;
                camera.layers.mask = previousMask;
                renderer.transparent = previousTransparent;
                renderer.contextNode = scenePass.contextNode;
                onProgress('Compiling scene materials');
                await scenePass.compileAsync(renderer);
            } finally {
                renderer.contextNode = previousContext;
                scene.overrideMaterial = previousOverride;
                camera.layers.mask = previousMask;
                renderer.transparent = previousTransparent;
            }
            onProgress('Preparing render pipeline');
            updateAO();
            pipeline.render();
        },
        setEnabled(on) {
            enabled = !!on;
            strength.value = on ? 1 : 0;
        },
        /** Output saturation: 1 is untouched, 0 is grey. */
        setSaturation(value) {
            grade.value = Math.max(0, Number(value) || 0);
        },
        /** Edge distortion: 0 is off, -0.1 is a mild body-camera bulge, positive pinches. */
        setDistortion(value) {
            barrel.value = Math.max(-0.5, Math.min(0.5, Number(value) || 0));
        },
        /** Screen-space anomaly: u, v in 0..1, radius in uv units, strength 0 (off) .. 1. */
        setAnomaly(u, v, radius, strength) {
            anomaly.value.set(u, v, radius, strength);
        },
    };
};
