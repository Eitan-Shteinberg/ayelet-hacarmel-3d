export function seaCategory(clear:number){
  return clear>=5?'clear':clear>=2?'partial':clear===1?'glimpse':'blocked';
}
