import { useEffect, useState } from 'react';
import * as THREE from 'three';
import {versionedAsset} from '../lib/assetRevision';

const BASE = import.meta.env.BASE_URL;

export interface ArchTextures {
  stone: THREE.Texture | null;
  stoneBump: THREE.Texture | null;
  plaster: THREE.Texture | null;
  roofTiles: THREE.Texture | null;
  deck: THREE.Texture | null;
}

function loadTileable(
  loader: THREE.TextureLoader,
  url: string,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    loader.load(
      versionedAsset(url),
      (tex) => {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeatX, repeatY);
        tex.anisotropy = 4;
        if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      error => {console.warn(`Architectural finish unavailable: ${url}`,error);resolve(null);}
    );
  });
}

const EMPTY_TEXTURES: ArchTextures = {
  stone: null,
  stoneBump: null,
  plaster: null,
  roofTiles: null,
  deck: null,
};

let sharedPromise: Promise<ArchTextures> | null = null;
let sharedResolved: ArchTextures | null = null;

function getSharedArchTextures(): Promise<ArchTextures> {
  if (!sharedPromise) {
    const loader = new THREE.TextureLoader();
    sharedPromise = Promise.all([
      // Eight stone courses per 2.4 m tile; eight 0.6 m pavers per deck tile.
      loadTileable(loader, `${BASE}data/textures/carmel-stone.webp`, 1/2.4, 1/2.4, true),
      loadTileable(loader, `${BASE}data/textures/carmel-stone-bump.webp`, 1/2.4, 1/2.4, false),
      loadTileable(loader, `${BASE}data/textures/stucco-plaster.webp`, 1, 1, true),
      loadTileable(loader, `${BASE}data/textures/vault-roof-tiles.webp`, 1/6.4, 1/6.4, true),
      loadTileable(loader, `${BASE}data/textures/balcony-deck.webp`, 1/4.8, 1/4.8, true),
    ]).then(([stone, stoneBump, plaster, roofTiles, deck]) => {
      sharedResolved = { stone, stoneBump, plaster, roofTiles, deck };
      return sharedResolved;
    });
  }
  return sharedPromise;
}

export function useArchTextures(): ArchTextures {
  const [textures, setTextures] = useState<ArchTextures>(() => sharedResolved ?? EMPTY_TEXTURES);

  useEffect(() => {
    if (sharedResolved) {
      setTextures(sharedResolved);
      return;
    }
    let alive = true;
    getSharedArchTextures().then((loaded) => {
      if (alive) setTextures(loaded);
    });
    return () => {
      alive = false;
    };
  }, []);

  return textures;
}
