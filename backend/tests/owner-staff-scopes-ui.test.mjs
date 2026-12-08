import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = readFileSync(new URL('../src/machine.html', import.meta.url), 'utf8');
const script = new vm.Script(html.split('<script>')[1].split('</script>')[0]);
const settle = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor() { this.children = []; this.events = {}; this.attrs = {}; this.value = ''; }
  addEventListener(type, fn) { this.events[type] = fn; }
  setAttribute(key, value) { this.attrs[key] = value; }
  removeAttribute(key) { delete this.attrs[key]; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; }
  closest() { return this; }
  async fire(type) { this.events[type]?.({preventDefault(){}}); await settle(); }
}

async function render(staff, owner = true) {
  const ids = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  for (const id of ['pass-scope', 'invite-scope']) {
    assert.match(html, new RegExp('id="' + id + '"[^>]*><option value="desk" selected>Front desk only'));
    ids[id].value = 'desk';
  }
  const changes = [];
  async function fetch(path, opts) {
    if (!owner) return Response.json({error:'Owner required'}, {status:403});
    if (path.endsWith('/machine')) return Response.json({paired:false});
    if (opts.method === 'GET') return Response.json({staff});
    const data = JSON.parse(opts.body);
    changes.push({method:opts.method,data});
    if (opts.method === 'POST') {
      const person = {...data,...(data.label ? {id:'pass-' + changes.length} : {})};
      staff.push(person);
      return Response.json({id:person.id,code:'fixture-code',scope:person.scope});
    }
    const target = staff.find(row => data.id ? row.id === data.id : row.email === data.email);
    if (opts.method === 'PATCH') target.scope = data.scope;
    if (opts.method === 'DELETE') target.revoked = true;
    return Response.json({ok:true,scope:target.scope});
  }
  script.runInNewContext({document:{getElementById:id => ids[id],createElement:() => new Element()},fetch,URL,location:{origin:'https://apg.test'}, setInterval(){},window:{confirm:()=>true}});
  await settle();
  const controls = index => ids['staff-list'].children[index].children[1]?.children;
  return {ids,changes,controls};
}

test('a new named pass or email invitation grants only the selected level and resets to desk', async () => {
  const {ids,changes} = await render([]);
  ids['pass-label'].value = 'Arturo';
  await ids['pass-form'].fire('submit');
  assert.deepEqual(changes[0].data, {label:'Arturo',scope:'desk'});
  ids['pass-label'].value = 'Arturo service';
  ids['pass-scope'].value = 'service';
  await ids['pass-form'].fire('submit');
  assert.deepEqual(changes[1].data, {label:'Arturo service',scope:'service'});
  assert.equal(ids['pass-scope'].value, 'desk');
  assert.match(ids['invite-recipient'].textContent, /Arturo service · Shop service/);
  ids['invite-email'].value = 'service@example.test';
  ids['invite-scope'].value = 'service';
  await ids['invite-form'].fire('submit');
  assert.deepEqual(changes[2].data, {email:'service@example.test',scope:'service'});
  assert.equal(ids['invite-scope'].value, 'desk');
});

test('owner must save scope for one existing pass or email grant and revoked rows cannot be edited', async () => {
  const {ids,changes,controls} = await render([{id:'pass-1',label:'Arturo',active:true}, {id:'pass-2',label:'Arturo',active:true},
    {email:'desk@example.test',scope:'service',active:true}, {id:'old',label:'Old pass',revoked:true}]);
  const [select, save] = controls(1);
  assert.equal(select.value, 'desk');
  assert.equal(save.disabled, true);
  assert.equal(controls(3), undefined);
  select.value = 'service';
  await select.fire('change');
  assert.equal(changes.length, 0);
  assert.equal(save.disabled, false);
  await save.fire('click');
  assert.deepEqual(changes[0], {method:'PATCH',data:{id:'pass-2',scope:'service'}});
  assert.equal(controls(0)[0].value, 'desk');
  assert.equal(controls(1)[0].value, 'service');
  const [email, saveEmail] = controls(2);
  email.value = 'desk';
  await email.fire('change');
  await saveEmail.fire('click');
  assert.deepEqual(changes[1], {method:'PATCH',data:{email:'desk@example.test',scope:'desk'}});
  await controls(2)[2].fire('click');
  assert.deepEqual(changes[2], {method:'DELETE',data:{email:'desk@example.test'}});
  assert.equal(controls(2), undefined);
  assert.match(ids['staff-message'].textContent, /revoked/i);
});

test('denied owner access leaves no visible or actionable scope controls', async () => {
  const {ids,changes} = await render([], false);
  ids['pass-label'].value = 'Unauthorized';
  ids['pass-scope'].value = 'service';
  await ids['pass-form'].fire('submit');
  assert.equal(ids['owner-tools'].hidden, true);
  assert.deepEqual(changes, []);
});
