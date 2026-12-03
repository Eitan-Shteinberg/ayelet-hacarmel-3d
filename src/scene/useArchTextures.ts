import { useEffect, useState } from 'react';
import * as THREE from 'three';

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
      url,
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
      () => resolve(null)
    );
  });
}

export function useArchTextures(): ArchTextures {
  const [textures, setTextures] = useState<ArchTextures>({
    stone: null,
    stoneBump: null,
    plaster: null,
    roofTiles: null,
    deck: null,
  });

  useEffect(() => {
    let alive = true;
    const loader = new THREE.TextureLoader();
    Promise.all([
      loadTileable(loader, `${BASE}data/textures/carmel-stone.webp`, 3, 1.5, true),
      loadTileable(loader, `${BASE}data/textures/carmel-stone-bump.webp`, 3, 1.5, false),
      loadTileable(loader, `${BASE}data/textures/stucco-plaster.webp`, 2, 1, true),
      loadTileable(loader, `${BASE}data/textures/vault-roof-tiles.webp`, 3, 2, true),
      loadTileable(loader, `${BASE}data/textures/balcony-deck.webp`, 2, 2, true),
    ]).then(([stone, stoneBump, plaster, roofTiles, deck]) => {
      if (!alive) {
        stone?.dispose();
        stoneBump?.dispose();
        plaster?.dispose();
        roofTiles?.dispose();
        deck?.dispose();
        return;
      }
      setTextures({ stone, stoneBump, plaster, roofTiles, deck });
    });

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      textures.stone?.dispose();
      textures.stoneBump?.dispose();
      textures.plaster?.dispose();
      textures.roofTiles?.dispose();
      textures.deck?.dispose();
    };
  }, [textures]);

  return textures;
}
