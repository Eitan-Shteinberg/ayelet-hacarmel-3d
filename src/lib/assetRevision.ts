/** Cache bust the public data with the build's content fingerprint. Keep stable public URLs usable. */
export function versionedAsset(url:string,revision:string|undefined=import.meta.env.VITE_SCENE_REVISION){
  return revision?`${url}${url.includes('?')?'&':'?'}rev=${encodeURIComponent(revision)}`:url;
}
