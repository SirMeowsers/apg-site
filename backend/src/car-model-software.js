// A bounded geometry-only view for devices without WebGL. Embedded GLB buffers
// stay on the visitor's device. Node transforms are applied before simplifying.
function softwareCarGeometry(buffer,paintSpec=null) {
  const data=new DataView(buffer);
  if(data.byteLength<28 || data.getUint32(0,true)!==0x46546c67 || data.getUint32(4,true)!==2)throw Error('Invalid GLB');
  const end=data.getUint32(8,true), jsonLength=data.getUint32(12,true), bin=28+jsonLength;
  if(end>data.byteLength || bin>end || data.getUint32(16,true)!==0x4e4f534a || data.getUint32(bin-4,true)!==0x004e4942)throw Error('Missing GLB geometry');
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,jsonLength)));
  const getters={5120:['getInt8',1],5121:['getUint8',1],5122:['getInt16',2],5123:['getUint16',2],5125:['getUint32',4],5126:['getFloat32',4]};
  function reader(id,dims) {
    const a=doc.accessors?.[id], view=doc.bufferViews?.[a?.bufferView], type=getters[a?.componentType];
    if(!view || view.buffer!==0 || !type || a.sparse || a.type!==({1:'SCALAR',2:'VEC2',3:'VEC3'}[dims]))return null;
    const [get,bytes]=type, offset=bin+(view.byteOffset||0)+(a.byteOffset||0),step=view.byteStride||bytes*dims;
    if(!Number.isSafeInteger(a.count) || a.count<1 || step<bytes*dims || offset<bin ||
      offset+(a.count-1)*step+bytes*dims>Math.min(end,bin+(view.byteOffset||0)+view.byteLength))return null;
    const divisor=a.normalized && a.componentType!==5126 ? 2**(bytes*8-(get.startsWith('getInt')?1:0))-1 : 1;
    const decode=divisor===1 ? value=>value : value=>Math.max(-1,value/divisor);
    return {count:a.count,decode,read:(i,k=0)=>decode(data[get](offset+i*step+k*bytes,true))};
  }

  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  function nodeMatrix(n) {
    if(n.matrix?.length===16)return n.matrix;
    const [x,y,z,w]=n.rotation||[0,0,0,1], [a,b,c]=n.scale||[1,1,1];
    return [(1-2*(y*y+z*z))*a,2*(x*y+w*z)*a,2*(x*z-w*y)*a,0,
      2*(x*y-w*z)*b,(1-2*(x*x+z*z))*b,2*(y*z+w*x)*b,0,
      2*(x*z+w*y)*c,2*(y*z-w*x)*c,(1-2*(x*x+y*y))*c,0,...(n.translation||[0,0,0]),1];
  }
  function concat(a,b) {
    return Array.from({length:16},(_,i)=>{
      const row=i%4,col=i-row;
      return a[row]*b[col]+a[row+4]*b[col+1]+a[row+8]*b[col+2]+a[row+12]*b[col+3];
    });
  }
  function point(m,x,y,z){return [m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];}
  let draws=[];
  const visited=new Set();
  function bounds(){return {lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity]};}
  function include(b,p){for(let k=0;k<3;k++){b.lo[k]=Math.min(b.lo[k],p[k]);b.hi[k]=Math.max(b.hi[k],p[k]);}}
  const queue=(doc.scenes?.[doc.scene||0]?.nodes||[]).map(i=>[i,identity]);
  let triCount=0;
  while(queue.length){
    const [i,parent]=queue.pop(), node=doc.nodes?.[i];
    if(!node || visited.has(i))continue;
    visited.add(i);
    const matrix=concat(parent,nodeMatrix(node));
    for(const child of node.children||[])queue.push([child,matrix]);
    for(const primitive of doc.meshes?.[node.mesh]?.primitives||[]){
      if((primitive.mode??4)!==4)continue;
      const posId=primitive.attributes?.POSITION, a=doc.accessors?.[posId], pos=reader(posId,3);
      const idx=primitive.indices===undefined?null:reader(primitive.indices,1);
      if(!pos || (primitive.indices!==undefined && !idx) || !a.min || !a.max)continue;
      const box=bounds();
      for(let mask=0;mask<8;mask++){
        const p=point(matrix,...[0,1,2].map(k=>pos.decode((mask&(1<<k)?a.max:a.min)[k])));
        include(box,p);
      }
      const material=doc.materials?.[primitive.material], pbr=material?.pbrMetallicRoughness;
      const rgb=(pbr?.baseColorFactor||[.64,.68,.72]).slice(0,3).map(x=>255*(Math.max(0,Math.min(1,x))**(1/2.2)));
      const uv=paintSpec && pbr?.baseColorTexture?.index===0 ? reader(primitive.attributes?.TEXCOORD_0,2) : null;
      const count=Math.floor((idx?.count||pos.count)/3);
      draws.push({matrix,pos,idx,rgb,count,box,uv,body:material?.name===paintSpec?.material});
      triCount+=count;
    }
  }
  // Large low-detail studio floors and backdrop planes can dwarf the actual
  // car. Fit the view to the detailed assembly when an outlying prop is present.
  const detailed=draws.filter(d=>d.pos.count>=40);
  if(detailed.length){
    const focus=bounds();
    for(const d of detailed){include(focus,d.box.lo);include(focus,d.box.hi);}
    const span=Math.max(...focus.hi.map((v,k)=>v-focus.lo[k]));
    draws=draws.filter(d=>d.pos.count>=40 || d.box.hi.every((v,k)=>
      v<=focus.hi[k]+span/2 && d.box.lo[k]>=focus.lo[k]-span/2));
  }
  const sceneBox=bounds();
  for(const d of draws){include(sceneBox,d.box.lo);include(sceneBox,d.box.hi);}
  const {lo,hi}=sceneBox;
  const extent=Math.max(...hi.map((v,k)=>v-lo[k]));
  if(!Number.isFinite(extent)||extent<=0)throw Error('No supported exterior mesh');
  const mid=lo.map((v,k)=>(v+hi[k])/2),points=[],faces=[],grid=new Map(),seen=new Set();
  const sampleStep=Math.max(1,Math.ceil(triCount/250000));
  function vertex(d,i) {
    if(!Number.isSafeInteger(i)||i<0||i>=d.pos.count)return -1;
    const p=point(d.matrix,d.pos.read(i),d.pos.read(i,1),d.pos.read(i,2)).map((v,k)=>(v-mid[k])/extent);
    if(!p.every(Number.isFinite))return -1;
    const q=p.map(v=>Math.round(v*40));
    const key=(q[0]+64)*16384+(q[1]+64)*128+q[2]+64;
    let j=grid.get(key);
    if(j===undefined){j=points.length;points.push(p);grid.set(key,j);}
    return j;
  }
  const rgbCss=(rgb,light)=>'rgb('+rgb.slice(0,3).map(x=>Math.round(x*light)).join(',')+')';
  for(const d of draws){
    const cache=new Map();
    const indexAt=n=>d.idx?d.idx.read(n):n;
    const slotAt=n=>Math.floor(d.uv.read(indexAt(n))*paintSpec.palette.length);
    const at=n=>{
      const i=indexAt(n);
      if(!cache.has(i))cache.set(i,vertex(d,i));
      return cache.get(i);
    };
    for(let t=0;t<d.count;t+=sampleStep){
      const a=at(3*t),b=at(3*t+1),c=at(3*t+2);
      if(a<0 || b<0 || c<0 || a===b || b===c || c===a)continue;
      const key=[a,b,c].sort((x,y)=>x-y).join(',');
      if(seen.has(key))continue;
      seen.add(key);
      const u=points[b].map((v,k)=>v-points[a][k]), v=points[c].map((x,k)=>x-points[a][k]);
      const nx=u[1]*v[2]-u[2]*v[1],ny=u[2]*v[0]-u[0]*v[2],nz=u[0]*v[1]-u[1]*v[0];
      const light=.42+.58*Math.abs(.28*nx+.85*ny+.43*nz)/(Math.hypot(nx,ny,nz)||1);
      const slot=d.uv && slotAt(3*t), matching=d.uv && slotAt(3*t+1)===slot && slotAt(3*t+2)===slot;
      const color=rgbCss(matching && paintSpec.palette[slot] || d.rgb,light);
      const paint=d.body && matching && slot===paintSpec.bodySlot;
      faces.push({a,b,c,color,paint:paint?light:0});
    }
  }
  if(!faces.length)throw Error('No supported exterior triangles');
  const stride=Math.ceil(faces.length/14000);
  return {points,faces:stride>1?faces.filter((_,i)=>i%stride===0):faces,rgbCss};
}

function softwareCarCanvas(geometry,label) {
  const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Canvas unavailable');
  canvas.width=800;canvas.height=460;canvas.tabIndex=0;
  canvas.setAttribute('aria-label',label+'. Drag to rotate or use the arrow keys.');
  let yaw=.67, pitch=.21, drag=null, frame=0, paint=null;
  function draw(){
    frame=0;
    const co=Math.cos(yaw),si=Math.sin(yaw),cv=Math.cos(pitch),sv=Math.sin(pitch);
    let maxX=.001,maxY=.001;
    const pts=geometry.points.map(([x,y,z])=>{
      const rx=co*x+si*z,rz=-si*x+co*z;
      const ry=cv*y-sv*rz;
      maxX=Math.max(maxX,Math.abs(rx));maxY=Math.max(maxY,Math.abs(ry));
      return [rx,ry,sv*y+cv*rz];
    });
    const zoom=Math.min(366/maxX,207/maxY);
    for(const p of pts){p[0]=400+p[0]*zoom;p[1]=230-p[1]*zoom;}
    for(const f of geometry.faces)f.z=pts[f.a][2]+pts[f.b][2]+pts[f.c][2];
    geometry.faces.sort((a,b)=>a.z-b.z);
    ctx.clearRect(0,0,800,460);
    for(const f of geometry.faces){
      const a=pts[f.a],b=pts[f.b],c=pts[f.c];
      ctx.fillStyle=f.paint && paint ? geometry.rgbCss(paint,f.paint) : f.color;ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.lineTo(c[0],c[1]);ctx.closePath();ctx.fill();
    }
  }
  function rotate(dx,dy){
    yaw+=dx;pitch=Math.max(-1.45,Math.min(1.45,pitch+dy));
    if(!frame)frame=requestAnimationFrame(draw);
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY];canvas.focus();
  };
  canvas.onpointermove=e=>{
    if(!drag||!e.isPrimary)return;
    rotate((e.clientX-drag[0])*.012,(e.clientY-drag[1])*.012);
    drag=[e.clientX,e.clientY];
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>{drag=null;};
  canvas.onkeydown=e=>{
    const v={ArrowLeft:[-.14,0],ArrowRight:[.14,0],ArrowUp:[0,-.12],ArrowDown:[0,.12]}[e.key];
    if(v){e.preventDefault();rotate(...v);}
  };
  const canPaint=geometry.faces.some(face=>face.paint);
  canvas.setCarPaint=color=>{
    if(!canPaint)return false;
    const next=carPaintRgb(color);
    if(String(paint)!==String(next)){paint=next;if(!frame)frame=requestAnimationFrame(draw);}
    return Boolean(paint);
  };
  draw();
  return canvas;
}
