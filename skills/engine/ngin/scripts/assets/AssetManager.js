import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Load and cache GLTF files. Place with `placeGltf` so the cache is cloned. */

export const createAssetManager = () => {
  const gltfLoader = new GLTFLoader();
  /** @type {Map<string, Promise<unknown>>} url → in-flight or settled load */
  const cache = new Map();

  /** Concurrent loads of one URL share a single download. */
  const loadGltf = (url) => {
    let pending = cache.get(url);
    if (!pending) {
      pending = gltfLoader.loadAsync(url);
      cache.set(url, pending);
      pending.catch(() => cache.delete(url));
    }
    return pending;
  };

  return { loadGltf };
};
