import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const page=readFileSync(new URL('../src/account.html',import.meta.url),'utf8');
const script=new vm.Script(page.match(/<script>([\s\S]*?)<\/script>/)[1]);

function openPage(path,handle){
  const elements={},requests=[],listeners={},links=[];
  const location={href:new URL(path,'https://apg.test').href,replace(path){this.href=path;}};
  const element=id=>elements[id]??={
    value:'',validity:{valid:true},attributes:{},setAttribute(key,value){this.attributes[key]=value;},
    removeAttribute(key){delete this.attributes[key];},setCustomValidity(message){this.message=message;},reportValidity(){},
    focus(){this.focused=true;},reset(){},select(){},querySelectorAll(){return links;}
  };
  for(const match of page.matchAll(/<a data-mode="([^"]+)"/g))links.push({dataset:{mode:match[1]}});
  const history={replaceState(_state,_title,path){location.href=new URL(path,location.href).href;}};
  script.runInNewContext({
    URL,URLSearchParams,TextEncoder,location,history,document:{getElementById:element},
    window:{addEventListener(event,callback){listeners[event]=callback;}},
    fetch:async(url,options)=>{const data=JSON.parse(options.body);requests.push({url,data,options});return handle(url,data);}
  });
  return {element,requests,listeners,location,submit:()=>element('accountForm').onsubmit({preventDefault(){}})};
}

test('the private owner fragment is scrubbed, preflight sends only its proof, and the saved code leads to the selected desk',async()=>{
  const code='bc'.repeat(24),issued='83'.repeat(24);
  const ui=openPage('/account?mode=owner&next=%2Ffront-desk#code='+code,url=>Response.json(url.endsWith('/check')?{ready:true}:{ok:true,recoveryCode:issued}));
  const e=ui.element;
  assert.doesNotMatch(ui.location.href,/#|code=/);
  assert.equal(e('code').value,code);assert.equal(e('password').autocomplete,'new-password');
  assert.equal(e('firstName').disabled,true);assert.equal(e('codeLabel').textContent,'Private owner code');
  e('email').value='  OWNER@EXAMPLE.TEST ';e('password').value='A fixture for mobile only';
  await e('email').onblur();
  assert.deepEqual(ui.requests[0].data,{email:'owner@example.test',code});
  assert.equal(ui.requests[0].url,'/api/auth/owner/check');assert.match(e('ownerCheck').textContent,/verified/);
  await ui.submit();
  assert.equal(ui.requests[1].url,'/api/auth/owner');assert.equal(ui.requests[1].options.credentials,'same-origin');
  assert.equal(e('recovery').hidden,false);assert.equal(e('issuedCode').value,issued);
  assert.equal(e('continue').href,'/front-desk');assert.equal(e('password').value,'');
  ui.listeners.pagehide();assert.equal(e('issuedCode').value,'');
});

test('registration collects the profile and keeps names, passwords and email normalization distinct',async()=>{
  const ui=openPage('/account?mode=register&next=%2Fpaperwork',()=>Response.json({ok:true,recoveryCode:'df'.repeat(24)}));
  const e=ui.element;
  assert.equal(e('firstName').required,true);assert.equal(e('lastInitial').required,true);
  e('email').value='  Profile@EXAMPLE.TEST  ';e('firstName').value='  McKenna  ';e('lastInitial').value=' z. ';
  e('password').value='short';await ui.submit();assert.equal(ui.requests.length,0);assert.match(e('password').message,/12/);
  e('password').value='A properly Cased fixture';await ui.submit();
  assert.deepEqual(ui.requests[0].data,{email:'profile@example.test',password:'A properly Cased fixture',firstName:'McKenna',lastInitial:'z.'});
  assert.equal(e('continue').href,'/paperwork');
});

test('standalone sign-in allows known destinations and ignores an external redirect',async()=>{
  for(const destination of ['/paperwork','/blueprints','/machine','/invoices','/front-desk','https://other.example/']){
    const ui=openPage('/account?next='+encodeURIComponent(destination),()=>Response.json({ok:true}));
    ui.element('email').value='user@example.test';ui.element('password').value='Fixture password';
    await ui.submit();
    assert.equal(ui.location.href,destination.startsWith('/')?destination:'/garage.html');
    assert.equal(ui.requests[0].url,'/api/auth/login');assert.equal(ui.element('nameFields').hidden,true);
  }
});

test('public account and Garage have no ChatGPT or staff transfer promotion',()=>{
 const garage=readFileSync(new URL('../src/garage.html',import.meta.url),'utf8');
 for(const html of [page,garage])assert.doesNotMatch(html,/ChatGPT|OpenAI|href="\/staff-transfer"|id="existingAccess"/i);
 assert.doesNotMatch(page,/<a[^>]*href="\/account\?mode=owner"/);
 const transfer=readFileSync(new URL('../src/transfer.html',import.meta.url),'utf8');
 assert.match(transfer,/href="\/signin-with-chatgpt\?return_to=%2Fstaff-transfer"/);
});

test('sign-in returns to the selected staff visit and rejects other staff query parameters',async()=>{
  const vehicle=crypto.randomUUID(),record=crypto.randomUUID();
  const path='/staff?vehicle='+vehicle;
  const visit=path+'&record='+record,job=visit+'&point='+crypto.randomUUID();
  for(const [destination,expected] of [[path,path],[visit,visit],[job,job],[path+'&next=//other.example','/garage.html']]){
    const ui=openPage('/account?next='+encodeURIComponent(destination),()=>Response.json({ok:true}));
    ui.element('email').value='user@example.test';
    ui.element('password').value='Fixture password';
    await ui.submit();
    assert.equal(ui.location.href,expected);
  }
});

test('sign-in keeps the selected customer file or repair transaction',async()=>{
  const customer=crypto.randomUUID(),vehicle=crypto.randomUUID(),transaction=crypto.randomUUID();
  const files=['/staff?customer='+customer,'/paperwork?customer='+customer,'/paperwork?vehicle='+vehicle+'&transaction='+transaction];
  for(const [destination,expected] of [...files.map(path=>[path,path]),[files[1]+'&next=//other.example','/garage.html']]){
    const ui=openPage('/account?next='+encodeURIComponent(destination),()=>Response.json({ok:true}));
    ui.element('email').value='user@example.test';ui.element('password').value='Fixture password';
    await ui.submit();
    assert.equal(ui.location.href,expected);
  }
});
