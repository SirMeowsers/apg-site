import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const html = readFileSync(new URL('../src/front-desk.html',import.meta.url),'utf8');
const script = new vm.Script(html.split('<script>')[1].split('</script>')[0]);
const wait = () => new Promise(resolve=>setImmediate(resolve));

class Node {
  constructor(tag, attrs = '') {
    this.tag = tag; this.events = {}; this.children = []; this.textContent = ''; this.value = ''; this.disabled = false;
    this.hidden = /\bhidden\b/.test(attrs); this.className = ''; this.isConnected = true;
  }
  append(...nodes){this.children.push(...nodes); for(const node of nodes) node.parent=this;}
  replaceChildren(...nodes){for(const node of this.children) node.isConnected=false; this.children=[]; this.append(...nodes);}
  remove(){this.isConnected=false; if(this.parent) this.parent.children=this.parent.children.filter(n=>n!==this);}
  querySelector(sel){return this.children.find(n=>'.'+n.className===sel)??null;}
  addEventListener(name,callback){(this.events[name] ||= []).push(callback);}
  async emit(name,data={}){await Promise.all((this.events[name]||[]).map(f=>f({preventDefault(){},...data})));}
  setAttribute(k,v){this[k]=v;} focus(){this.focused=true;} setCustomValidity(message){this.validation=message;} reportValidity(){this.reported=true;}
  reset(){}
}
function desk(responder){
  const nodes = {};
  for (const m of html.split('<script>')[0].matchAll(/<([a-z0-9]+)\s+([^>]*?\bid="([\w-]+)"[^>]*)>/gi)) nodes[m[3]]=new Node(m[1],m[2]);
  nodes.filter.value='all';
  const nameToId={firstName:'first-name',lastInitial:'last-initial',email:'email',phone:'phone',vehicle:'vehicle'};
  nodes['client-form'].elements={namedItem:name=>nodes[nameToId[name]]};
  nodes['client-form'].reset=()=>Object.values(nameToId).forEach(id=>nodes[id].value='');
  const requests=[]; let clipboard='',prints=0;
  const window=new Node('window');window.print=()=>prints++;
  const document={createElement:tag=>new Node(tag),getElementById:id=>nodes[id]};
  const fetch=async(path,options)=>{const request={path,options};requests.push(request);const result=await responder(request);if(result instanceof Error)throw result;return {ok:(result.status??200)<400,status:result.status??200,json:async()=>result.data};};
  script.runInNewContext({document,window,navigator:{clipboard:{writeText:async text=>{clipboard=text;}}},location:{origin:'https://apg.example'},URL,URLSearchParams,crypto:webcrypto,fetch});
  const client = ()=>Object.assign(nodes['first-name'],{value:'Artie'})&&Object.assign(nodes['last-initial'],{value:'L'})&&Object.assign(nodes.email,{value:'local@example.test'})&&Object.assign(nodes.phone,{value:'555-010-2345'})&&Object.assign(nodes.vehicle,{value:'1996 sedan'});
  return {nodes,client,window,requests,get clipboard(){return clipboard;},get prints(){return prints;}};
}
const person={id:'apg-demo',email:'local@example.test',firstName:'Artie',lastInitial:'L',phone:'555-010-2345',state:'pending',vehicles:['1996 sedan']};
const directory={data:{accounts:[person],nextOffset:null}};

test('staff access gate clears contents and presents only appropriate sign in', async()=>{
 for(const status of [401,403]){
  const d=desk(()=>({status,data:{}}));await wait();assert.equal(d.nodes.desk.hidden,true);assert.equal(d.nodes['sign-in'].hidden,status!==401);assert.equal(d.nodes.clients.children.length,0);
  d.client();await d.nodes['client-form'].emit('submit');assert.equal(d.requests.length,1);
 }
});
test('directory preserves search and filter across pagination; renders untrusted labels as text',async()=>{
 const d=desk(({path})=>({data:{accounts:[{...person,displayName:'<i>client</i>'}],nextOffset:path.includes('offset=0')?25:null}}));await wait();
 assert.equal(d.nodes.desk.hidden,false);assert.equal(d.nodes.clients.children[0].children[0].children[0].textContent,'<i>client</i>');
 d.nodes.search.value='R129';d.nodes.filter.value='pending';await d.nodes['search-form'].emit('submit');await wait(); await d.nodes.next.emit('click');await wait();
 assert.match(d.requests.at(-1).path,/q=R129&state=pending&offset=25/);assert.equal(d.nodes.next.disabled,true); await d.nodes.previous.emit('click');await wait();assert.match(d.requests.at(-1).path,/offset=0$/);
});
test('directory rows open assigned customer files using the record ID',async()=>{
 const id=crypto.randomUUID(),other=crypto.randomUUID();
 const files=[{id,name:'Artie L.',vehicles:['1996 sedan']},{id:other,name:'Earlier file',vehicles:['Older sedan']}];
 const d=desk(()=>({data:{accounts:[{...person,state:'active',files},{...person,state:'active'}],nextOffset:null}}));
 await wait();
 const [adminRow,deskRow]=d.nodes.clients.children;
 const links=adminRow.children.filter(n=>n.className==='client-file').flatMap(n=>n.children.at(-1).children.map(a=>a.href));
 assert.deepEqual(links,['/staff?customer='+id,'/paperwork?customer='+id,'/staff?customer='+other,'/paperwork?customer='+other]);
 assert.equal(deskRow.children.some(n=>n.className==='client-file'),false);
});
test('walk-in creation retries with same ID and hands out only returned claim information',async()=>{
 let postCount=0;
 const d=desk(({options})=>options.method==='POST'?++postCount===1?new Error('offline'):{data:{account:person,claimCode:'ABC123-DESK',claimExpires:'2027-01-01T12:00:00Z'}}:directory);
 await wait();d.client();await d.nodes['client-form'].emit('submit');assert.match(d.nodes['intake-message'].textContent,/offline/);assert.equal(d.nodes['claim-slip'].hidden,true);
 await d.nodes['client-form'].emit('submit');await wait();const bodies=d.requests.filter(r=>r.options.method==='POST').map(x=>JSON.parse(x.options.body));assert.equal(bodies[0].requestId,bodies[1].requestId);assert.equal(bodies[0].firstName,'Artie');assert.equal(bodies[0].vehicle,'1996 sedan');
 assert.equal(d.nodes['claim-slip'].hidden,false);assert.equal(d.nodes['claim-name'].textContent,'Artie L.');assert.equal(d.nodes['claim-code'].textContent,'ABC123-DESK');
 await d.nodes.copy.emit('click');assert.equal(d.clipboard,'https://apg.example/account#claim=ABC123-DESK');await d.nodes.print.emit('click');assert.equal(d.prints,1);await d.nodes.dismiss.emit('click');assert.equal(d.nodes['claim-code'].textContent,'');
});
test('closing the page clears private information, and a confirmed duplicate never issues a replacement automatically',async()=>{
 const d=desk(({options})=>options.method==='POST'?{data:{account:person,alreadyExists:true}}:directory);await wait();d.client();await d.nodes['client-form'].emit('submit');await wait();
 assert.equal(d.nodes['claim-slip'].hidden,true);assert.match(d.nodes['intake-message'].textContent,/already has/);assert.equal(d.requests.filter(x=>x.options.method==='POST').length,1);await d.window.emit('pagehide');assert.equal(d.nodes.desk.hidden,true);assert.equal(d.nodes.clients.children.length,0);
});
test('a replaced pending claim prints only the current slip and refresh purges it',async()=>{
 const d=desk(({path})=>path.endsWith('/claim')?{data:{claimCode:'R-PENDING'}}:directory);await wait();const row=d.nodes.clients.children[0];await row.children.find(e=>e.tag==='button').emit('click');assert.equal(d.nodes['claim-code'].textContent,'R-PENDING');
 await d.nodes['search-form'].emit('submit');await wait();assert.equal(d.nodes['claim-slip'].hidden,true);assert.match(html,/@media print[\s\S]*?body>:not\(#claim-slip\),#claim-slip \.claim-actions,#claim-slip \[role=status\]\{display:none!important/);
 assert.ok(html.indexOf('</main>')<html.indexOf('<section id="claim-slip"'));assert.equal(html.includes('innerHTML'),false);
});

test('new intake defaults to record only and does not show a claim slip',async()=>{
 const d=desk(({options})=>options.method==='POST'?{data:{account:person,recordOnly:true}}:directory);
 await wait();d.client();await d.nodes['client-form'].emit('submit');await wait();
 const sent=d.requests.find(r=>r.options.method==='POST');assert.equal(JSON.parse(sent.options.body).recordOnly,true);
 assert.equal(d.nodes['claim-slip'].hidden,true);assert.match(d.nodes['intake-message'].textContent,/No login or code was created/);
 assert.match(html,/Save customer record/);assert.match(html,/own email and password/);
});
