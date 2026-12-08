import {projectAsset} from './project-assets.mjs';
import {buildMachinePackage} from './machine/package.mjs';
import {buildBlueprintGallery,W202_FULL_SHEET,W210_FULL_SHEET} from './blueprint-gallery.mjs';
import {blueprintSources,bundledBlueprintViews,bundledBlueprintLibrary,archivedBlueprintReferences} from './src/blueprint-view-index.mjs';
import fs from 'node:fs';import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'dist/server');fs.mkdirSync(out,{recursive:true});
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
// This Worker exposes one default fetch handler. Source modules keep their named
// exports for ordinary Node imports and tests.
const inlineModule=name=>read('backend/src/'+name+'.mjs')
  .replace(/^import .*;\n/gm,'')
  .replace(/^export \{[^}]*\};?$/gm,'')
  .replace(/^export (?=(?:async )?function |const |class )/gm,'');
const mapParts=inlineModule('work-map-parts');
const api=inlineModule('website-sections')+'\n'+inlineModule('api');const paintCatalog=inlineModule('mercedes-paint-catalog');const garageApi=paintCatalog+'\n'+inlineModule('garage-api');const onboardingApi=inlineModule('onboarding-api');const js=read('backend/src/public.js');
const invoiceMath=inlineModule('invoice-math');const invoiceApi=inlineModule('invoice-api');
const inquiryApi=inlineModule('inquiry-api');
const extraApi=['auth-api','desk-api','car-model-machine-imports','machine-api','paperwork-api'].map(inlineModule).join('\n');
const vendor=read('backend/vendor/bcryptjs/bcrypt.cjs');
const bcryptWrapper="const bcrypt=(()=>{const module={exports:{}}; const require=()=>{throw Error('Use Web Crypto');}; const self={};\n"+vendor+"\n;return module.exports;})();\n";
const inquiryAlerts=read('backend/src/inquiry-alerts.js');
const polishCss=read('backend/src/ui-polish.css');
const polish=(html,kind)=>html.replace('<body>','<body class="apg-'+kind+'">').replace('</head>','<style data-apg-ui-polish>'+polishCss+'</style></head>');
const assets={};
const modelCreditsDir=path.join(root,'backend/assets/model-credits');
for (const filename of fs.readdirSync(modelCreditsDir)) {
  assets['/assets/model-credits/'+filename]={type:'text/plain; charset=utf-8',data:fs.readFileSync(path.join(modelCreditsDir,filename)).toString('base64')};
}
function addProjectAsset(route, file, type) {
  assets[route] = {type, data:fs.readFileSync(projectAsset(file)).toString('base64')};
}
addProjectAsset(W202_FULL_SHEET,'originals/w202-c280-dimensions-original.png','image/png');
addProjectAsset('/assets/w202-full-sheet.png','originals/w202-user-four-view-original.png','image/png');
addProjectAsset(W210_FULL_SHEET,'originals/w210.png','image/png');
for (const file of ['paintwork-daylight-front.jpg','paintwork-masked-process.jpg','paintwork-daylight-rear.jpg','paintwork-c-class.jpg']) {
  addProjectAsset('/assets/'+file,file,'image/jpeg');
}
for(const [route,file,type] of [
  ['/assets/model-viewer-4.1.0.min.js','model-viewer.min.js','text/javascript; charset=utf-8'],
  ['/assets/model-viewer-LICENSE.txt','LICENSE','text/plain; charset=utf-8'],
]){
  assets[route]={type,data:fs.readFileSync(path.join(root,'backend/vendor/model-viewer',file)).toString('base64')};
}
for (const [file,type] of [
  ['w202-1997-paint-mask.webp','image/webp'], ['w202-surface.png','image/png'],
  ['w202-1997-turntable.webp','image/webp'], ['w202-1997-exterior.jpg','image/jpeg'],
]) {
  addProjectAsset('/assets/'+file,file,type);
}
for (const views of Object.values(bundledBlueprintViews)) {
  for (const view of Object.values(views)) {
    addProjectAsset(view.src,path.basename(view.src),'image/png');
  }
}
const bundledIndex='const bundledBlueprintViews='+JSON.stringify(bundledBlueprintViews)+';';
const builtins=inlineModule('blueprint-builtins');
const finderModules=['blueprint-identity','blueprint-providers','blueprint-finder','blueprint-vehicles'].map(inlineModule).join('\n');
const pages={'/':read('backend/src/public/index.html').replace('</body>','<script>'+js+'</script></body>'),'/work.html':read('backend/src/public/work.html').replace('</body>','<script>'+js+'</script></body>'),'/manage':read('backend/src/manage.html'),'/garage.html':read('backend/src/garage.html'),'/staff':read('backend/src/staff.html'),'/accounts':read('backend/src/accounts.html'),'/artwork':buildBlueprintGallery(read('backend/src/artwork.html'),blueprintSources,bundledBlueprintViews),'/blueprints':read('backend/src/blueprints.html'),'/invoices':read('backend/src/invoices.html'),'/inquiries':read('backend/src/inquiries.html'),'/account':read('backend/src/account.html'),'/front-desk':read('backend/src/front-desk.html'),'/paperwork':read('backend/src/paperwork.html'),'/machine':read('backend/src/machine.html'),'/staff-transfer':read('backend/src/transfer.html')};
pages['/manage']=pages['/manage'].replace('</body>','<script>'+read('backend/src/website-sections-editor.js')+'</script></body>');
pages['/invoices']=pages['/invoices'].replace('/* APG invoice calculation */',()=>invoiceMath);
const archiveIndex='const archivedBlueprintReferences='+JSON.stringify(archivedBlueprintReferences)+';';
const mapClient = [mapParts,bundledIndex,archiveIndex,builtins,read('backend/src/vehicle-blueprints.js'),read('backend/src/work-map.js'),read('backend/src/blueprint-details.js')].join('\n');
const carCatalog=inlineModule('car-model-entries')+'\n'+inlineModule('car-model-catalog');
const modelClient=[carCatalog,read('backend/src/car-model-paint.js'),read('backend/src/car-model-software.js'),read('backend/src/car-model-viewer.js')].join('\n');
pages['/artwork']=pages['/artwork'].replace('/* APG 3D models */',()=>modelClient).replace('</head>',()=>'<style>'+read('backend/src/car-model-viewer.css')+'</style></head>');
const exteriorClient=modelClient+'\n'+paintCatalog+'\n'+['w202-surfaces','w202-paint','w202-issues','w202-exterior-editor','w202-exterior'].map(name=>read('backend/src/'+name+'.js')).join('\n');
const mapStyles='<style data-apg-work-map>'+['work-map','car-model-viewer','w202-exterior','w202-paint','w202-issues'].map(name=>read('backend/src/'+name+'.css')).join('\n')+'</style>';
for (const route of ['/garage.html','/staff']) {
  const client=mapClient+'\n'+exteriorClient+(route==='/staff'?'\n'+read('backend/src/work-map-editor.js'):'');
  pages[route] = pages[route].replace('/* APG work map */',()=>client).replace('</head>',()=>mapStyles+'</head>');
}
assets['/machine/APG_ThugMachine_Setup.zip']={type:'application/zip',data:buildMachinePackage().toString('base64')};
for(const [route,file] of [['/machine/install.ps1','install.ps1'],['/machine/apg_local.py','apg_local.py']]){
 assets[route]={type:'application/octet-stream',data:fs.readFileSync(path.join(root,'backend/machine',file)).toString('base64')};
}
for(const [route,html] of Object.entries(pages))pages[route]=polish((route==='/'||route==='/work.html'||route==='/artwork'?html:html.replace('</body>','<script>'+inquiryAlerts+'</script></body>')),route==='/'||route==='/work.html'?'public':route==='/garage.html'?'garage':'admin');
fs.writeFileSync(path.join(out,'index.js'),bcryptWrapper+carCatalog+'\n'+inlineModule('car-model-storage')+'\n'+mapParts+'\n'+bundledIndex+'\n'+builtins+'\nconst bundledBlueprintLibrary='+JSON.stringify(bundledBlueprintLibrary)+';\n'+finderModules+'\n'+api+'\n'+garageApi+'\n'+onboardingApi+'\n'+invoiceMath+'\n'+invoiceApi+'\n'+inquiryApi+'\n'+extraApi+'\nconst ASSETS='+JSON.stringify(assets)+';\nconst PAGES='+JSON.stringify(pages)+`;\nexport default {async fetch(req,env,ctx){let p=new URL(req.url).pathname;if(p.startsWith('/api/'))return siteApi(req,env,ctx);if(req.method!=='GET'&&req.method!=='HEAD')return new Response('Method not allowed',{status:405});if(ASSETS[p])return new Response(req.method==='HEAD'?null:Uint8Array.from(atob(ASSETS[p].data),c=>c.charCodeAt(0)),{headers:{'content-type':ASSETS[p].type,'cache-control':'public,max-age=86400','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}});if(p==='/index.html')p='/';if(p==='/manage.html')p='/manage';if(p==='/garage')p='/garage.html';if(!PAGES[p])return new Response('Not found',{status:404});return new Response(req.method==='HEAD'?null:(p==='/work.html'?await renderWebsiteSections(PAGES[p],env):PAGES[p]),{headers:{'content-type':'text/html;charset=utf-8','cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'same-origin','content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'"+(['/garage.html','/staff','/artwork'].includes(p)?" 'wasm-unsafe-eval'":"")+"; style-src 'self' 'unsafe-inline'; img-src 'self'"+(['/garage.html','/staff','/artwork'].includes(p)?" blob: data:":p==='/blueprints'?" blob:":"")+"; connect-src 'self'"+(['/garage.html','/staff','/artwork'].includes(p)?" blob:":"")+"; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"}})}};`);
console.log('APG Worker built at dist/server/index.js.');
