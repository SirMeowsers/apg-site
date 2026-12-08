// Each turntable view has a matching orthographic depth and normal map, raycast from
// the W202 mesh. Both viewers store anchors in the same glTF model coordinates.
const W202Surfaces = (() => {
  const frameWidth=320, frameHeight=180, columns=4, frames=24;
  const center=[0.001487732,72.56073761,-0.001304626];
  const width=553.93013214, height=width*frameHeight/frameWidth;
  const tilt=0.26, elevation=Math.hypot(1,tilt);
  const cameras=Array.from({length:frames},(_,index)=>{
    const a=(32+15*index)*Math.PI/180, c=Math.cos(a), s=Math.sin(a);
    return {
      eye:[c/elevation,tilt/elevation,-s/elevation],
      right:[-s,0,-c],
      up:[-tilt*c/elevation,1/elevation,tilt*s/elevation]
    };
  });
  let pixels=null, pending=null;
  async function load() {
    const atlas=new Image();
    atlas.src='/assets/w202-surface.png';
    await atlas.decode();
    const canvas=document.createElement('canvas');
    canvas.width=atlas.naturalWidth;
    canvas.height=atlas.naturalHeight;
    if(canvas.width!==columns*frameWidth || canvas.height!==frames/columns*frameHeight) {
      throw new Error('Incorrect W202 surface map size');
    }
    const context=canvas.getContext('2d',{willReadFrequently:true});
    context.drawImage(atlas,0,0);
    pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
  }
  function ready() {
    if(!pending)pending=load().catch(error=>{pending=null;throw error;});
    return pending;
  }
  function valueAt(frame,x,y) {
    if(!pixels || x<0 || x>=frameWidth || y<0 || y>=frameHeight)return 0;
    const offset=4*((Math.floor(frame/columns)*frameHeight+y)*columns*frameWidth+(frame%columns)*frameWidth+x);
    return (pixels[offset]<<16)|(pixels[offset+1]<<8)|pixels[offset+2];
  }
  function depth(value) {
    return (((value>>>12)-1)/4094-.5)*width;
  }
  function normal(value) {
    const u=((value>>>6)&63)/31.5-1, v=(value&63)/31.5-1;
    const z=1-Math.abs(u)-Math.abs(v);
    const x=z<0 ? (1-Math.abs(v))*(u>=0?1:-1) : u;
    const y=z<0 ? (1-Math.abs(u))*(v>=0?1:-1) : v;
    const norm=Math.hypot(x,y,z);
    return [x/norm,y/norm,z/norm];
  }
  function pick(frame,u,v) {
    const cam=cameras[frame];
    if(!cam || !Number.isFinite(u) || !Number.isFinite(v))return null;
    const x=Math.floor(u*frameWidth), y=Math.floor(v*frameHeight);
    const sample=valueAt(frame,x,y);
    if(!sample)return null;
    const dx=((x+.5)/frameWidth-.5)*width, dy=(.5-(y+.5)/frameHeight)*height, dz=depth(sample);
    const position=center.map((c,i)=>c+dx*cam.right[i]+dy*cam.up[i]+dz*cam.eye[i]);
    return {position,normal:normal(sample)};
  }
  function dot(a,b) {return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
  function project(frame,position,surfaceNormal) {
    const cam=cameras[frame];
    if(!cam || !pixels || !position || !surfaceNormal || dot(surfaceNormal,cam.eye)<-.10)return null;
    const delta=position.map((p,i)=>p-center[i]);
    const u=.5+dot(delta,cam.right)/width, v=.5-dot(delta,cam.up)/height;
    if(u<0 || u>=1 || v<0 || v>=1)return null;
    const x=Math.floor(u*frameWidth), y=Math.floor(v*frameHeight);
    const sample=valueAt(frame,x,y);
    if(!sample)return null;
    // Allow for the half-pixel difference between an anchor and the nearest ray.
    // On a steeply angled panel, the same offset spans a larger depth interval.
    const facing=Math.abs(dot(surfaceNormal,cam.eye));
    const tolerance=width/frameWidth/Math.max(.22,facing);
    if(dot(delta,cam.eye)<depth(sample)-tolerance)return null;
    return {u,v};
  }
  return Object.freeze({ready,pick,project});
})();
