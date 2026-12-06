// Lossless EXT_meshopt_compression for the unstrided city mesh exported by trimesh.
// INDICES (rather than TRIANGLES) also preserves the exact index order within each face.
const fs = require('node:fs');
const { MeshoptEncoder, MeshoptDecoder } = require('meshoptimizer');
const EXT = 'EXT_meshopt_compression';
const align = n => (n + 3) & ~3;

function glb(doc, bin) {
  const json = Buffer.from(JSON.stringify(doc));
  const end = 20 + align(json.length);
  const out = Buffer.alloc(end + 8 + align(bin.length));
  out.write('glTF'); out.writeUInt32LE(2, 4); out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(end - 20, 12); out.write('JSON', 16);
  out.fill(32, 20, end); json.copy(out, 20);
  out.writeUInt32LE(align(bin.length), end); out.write('BIN\0', end + 4); bin.copy(out, end + 8);
  return out;
}

async function main() {
  const b = fs.readFileSync(0);
  if (b.toString('ascii',0,4)!=='glTF' || b.readUInt32LE(8)!==b.length) throw Error('Invalid GLB');
  const end=20+b.readUInt32LE(12), doc=JSON.parse(b.subarray(20,end)), bin=b.subarray(end+8);
  await MeshoptDecoder.ready;
  if (process.argv[2]==='encode') {
    await MeshoptEncoder.ready;
    if(doc.buffers.length!==1 || doc.extensionsRequired?.length) throw Error('Unexpected city source GLB');
    const blocks=[]; let offset=0;
    doc.bufferViews.forEach((v,i)=>{
      const access=doc.accessors.filter(a=>a.bufferView===i);
      if(access.length!==1 || access[0].sparse || access[0].byteOffset || v.byteStride || v.buffer!==0)
        throw Error('Unsupported city buffer layout');
      const a=access[0], start=v.byteOffset||0, input=bin.subarray(start,start+v.byteLength);
      const stride=v.byteLength/a.count, mode=a.type==='SCALAR'?'INDICES':'ATTRIBUTES';
      const packed=MeshoptEncoder.encodeGltfBuffer(input,a.count,stride,mode);
      const check=Buffer.alloc(input.length);
      MeshoptDecoder.decodeGltfBuffer(check,a.count,stride,packed,mode,'NONE');
      if(!check.equals(input)) throw Error('Meshopt round-trip changed accessor '+i);
      v.buffer=1;
      v.extensions={[EXT]:{buffer:0,byteOffset:offset,byteLength:packed.length,byteStride:stride,count:a.count,mode}};
      blocks.push(packed,Buffer.alloc(align(packed.length)-packed.length)); offset+=align(packed.length);
    });
    doc.buffers=[{byteLength:offset},{...doc.buffers[0],extensions:{[EXT]:{fallback:true}}}];
    doc.extensionsUsed=[...(doc.extensionsUsed||[]),EXT];doc.extensionsRequired=[EXT];
    process.stdout.write(glb(doc,Buffer.concat(blocks)));
  } else if(process.argv[2]==='decode') {
    if(doc.buffers.length!==2 || !doc.buffers[1].extensions?.[EXT]?.fallback) throw Error('Missing city meshopt layout');
    const expanded=Buffer.alloc(doc.buffers[1].byteLength);
    for(const v of doc.bufferViews) {
      const e=v.extensions[EXT], start=v.byteOffset||0;
      MeshoptDecoder.decodeGltfBuffer(expanded.subarray(start,start+v.byteLength),e.count,e.byteStride,
        bin.subarray(e.byteOffset,e.byteOffset+e.byteLength),e.mode,'NONE');
      v.buffer=0;delete v.extensions;
    }
    doc.buffers=[{byteLength:expanded.length}];doc.extensionsUsed=doc.extensionsUsed.filter(k=>k!==EXT);delete doc.extensionsRequired;
    process.stdout.write(glb(doc,expanded));
  } else throw Error('Expected encode or decode');
}
main().catch(e=>{ console.error(e.message); process.exitCode=1; });
