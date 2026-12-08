// Black Snow's exact W140 asset packs all surfaces into a shared palette.
// A color-coded render audit identified only slot 3 as the main body paint.
// Lower cladding, trim, glass, lamps and wheels retain the donor palette.
const w140PaintAsset = {
  id:'mercedes-benz-s-class-5badf4d30f',
  sha256:'5badf4d30f5ead105c40b3fc15f5061cfbdf18d11b14cfa4ed40ab88e373f959',
  material:'PaletteMaterial002',
  bodySlot:3,
  palette:[[178, 164, 153, 89], [225, 225, 225, 255], [231, 231, 231, 255], [144, 144, 144, 255], [231, 231, 231, 255], [0, 0, 0, 255], [94, 94, 94, 255], [14, 14, 14, 255], [254, 254, 254, 255], [231, 231, 231, 255], [109, 19, 19, 175], [11, 11, 11, 255], [146, 146, 146, 114], [0, 0, 0, 255], [31, 31, 31, 255], [231, 231, 231, 255], [188, 188, 188, 255], [68, 68, 68, 255], [118, 118, 118, 255], [118, 118, 118, 255], [36, 36, 36, 255], [85, 38, 17, 255], [60, 60, 60, 255], [95, 95, 95, 255], [56, 56, 56, 255], [16, 16, 16, 255], [68, 68, 68, 255], [0, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]]
};
function auditedCarPaint(model) {
  return model?.id===w140PaintAsset.id && model.sha256===w140PaintAsset.sha256 && !model.previewSrc ? w140PaintAsset : null;
}
function carPaintRgb(value) {
  return typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value) ? [1,3,5].map(i=>parseInt(value.slice(i,i+2),16)) : null;
}
function auditedPalette(spec, color) {
  const rgb=carPaintRgb(color), size=spec.palette.length*4, rgba=new Uint8ClampedArray(size*4*4);
  for(let y=0;y<4;y++) for(let x=0;x<size;x++){
    const slot=Math.floor(x/4), original=spec.palette[slot];
    rgba.set(rgb && slot===spec.bodySlot ? [...rgb,original[3]] : original, (y*size+x)*4);
  }
  return rgba;
}
function carPaintForViewer(viewer,spec) {
  const info=viewer.model?.materials?.find(material=>material.name===spec.material)?.pbrMetallicRoughness?.baseColorTexture;
  const original=info?.texture;
  if(!original || typeof viewer.createCanvasTexture!=='function')return null;
  let texture, ctx, applied=null;
  return color=>{
    if(!carPaintRgb(color)){
      if(applied!==null)info.setTexture(original);
      applied=null;
      return false;
    }
    if(applied===color)return true;
    if(!texture){
      const next=viewer.createCanvasTexture(), canvas=next?.source?.element;
      if(!canvas)return false;
      canvas.width=spec.palette.length*4;canvas.height=4;
      ctx=canvas.getContext('2d');
      if(!ctx)return false;
      next.sampler.setMinFilter(9728);
      next.sampler.setMagFilter(9728);
      texture=next;
    }
    const picture=ctx.createImageData(spec.palette.length*4,4);
    picture.data.set(auditedPalette(spec,color));
    ctx.putImageData(picture,0,0);
    texture.source.update();
    if(applied===null)info.setTexture(texture);
    applied=color;
    return true;
  };
}
