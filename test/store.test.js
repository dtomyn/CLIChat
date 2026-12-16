// The JSON store never replaces a saved file it couldn't read: a write after a failed read used to keep only the new
// item (or the default settings), and a start-up read that failed used to put the defaults in place of the file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Runs `code` in a fresh process with LUMEN_DATA = data; `busy` lists data files whose reads fail with EBUSY (a lock).
const run = (data, code, busy = []) => {
  const lock = busy.length ? `const fs=require('fs'),orig=fs.readFileSync,busy=${JSON.stringify(busy)};fs.readFileSync=(f,...a)=>{if(busy.some((b)=>String(f).endsWith(b)))throw Object.assign(new Error('locked'),{code:'EBUSY'});return orig(f,...a);};` : '';
  return spawnSync(process.execPath, ['-e', lock + code], { cwd: path.join(__dirname, '..'), env: { ...process.env, LUMEN_DATA: data }, encoding: 'utf8' });
};
const ok = (r) => { assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const temps = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-store-')); temps.push(d); return d; };
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

test('a write after a failed read throws and leaves the file as it was', () => {
  const d = tmp();
  ok(run(d, "const s=require('./lib/store');s.schedules.upsert({id:'mine1',recipeId:'r'});s.schedules.upsert({id:'mine2',recipeId:'r'});s.settings.set({userName:'Pat'})"));
  const schedules = path.join(d, 'schedules.json'), settings = path.join(d, 'settings.json');
  // The store is loaded first, then the files are cut short (as by a crash mid-write) before the next write.
  const r = run(d, `const s=require('./lib/store'),fs=require('fs');
    fs.writeFileSync(${JSON.stringify(schedules)}, fs.readFileSync(${JSON.stringify(schedules)},'utf8').slice(0,40));
    fs.writeFileSync(${JSON.stringify(settings)}, '{"userName":"Pa');
    const out={};
    for (const [k,f] of [['upsert',()=>s.schedules.upsert({id:'new',recipeId:'r'})],['remove',()=>s.schedules.remove('mine1')],['settings',()=>s.settings.set({theme:'dark'})]]) { try { f(); out[k]='wrote'; } catch (e) { out[k]=e.code; } }
    console.log(JSON.stringify(out));`);
  assert.deepEqual(JSON.parse(ok(r)), { upsert: 'EUNREADABLE', remove: 'EUNREADABLE', settings: 'EUNREADABLE' });
  assert.equal(fs.readFileSync(settings, 'utf8'), '{"userName":"Pa');
  assert.equal(fs.readFileSync(schedules, 'utf8').length, 40);
});

test('a write on a locked file fails instead of replacing it', () => {
  const d = tmp();
  ok(run(d, "require('./lib/store').recipes.upsert({id:'mine',name:'Mine'})"));
  const file = path.join(d, 'recipes.json'), before = fs.readFileSync(file, 'utf8');
  const r = run(d, "const s=require('./lib/store');const fs=require('fs'),orig=fs.readFileSync;fs.readFileSync=(f,...a)=>{if(String(f).endsWith('recipes.json'))throw Object.assign(new Error('locked'),{code:'EBUSY'});return orig(f,...a);};try{s.recipes.upsert({id:'x'});console.log('wrote')}catch(e){console.log(e.code)}");
  assert.equal(ok(r), 'EBUSY');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('at start-up a locked file is left alone, and a broken one is kept aside before the defaults go back', () => {
  const d = tmp();
  ok(run(d, "const s=require('./lib/store');s.recipes.upsert({id:'mine',name:'Mine'});s.pipelines.upsert({id:'flow',name:'Mine',stages:[]})"));
  const recipes = path.join(d, 'recipes.json'), pipelines = path.join(d, 'pipelines.json');
  const before = fs.readFileSync(recipes, 'utf8');
  ok(run(d, "require('./lib/store')", ['recipes.json']));
  assert.equal(fs.readFileSync(recipes, 'utf8'), before, 'a file locked at start-up is not replaced by the defaults');

  const broken = fs.readFileSync(pipelines, 'utf8').slice(0, 30);
  fs.writeFileSync(pipelines, broken);
  const ids = JSON.parse(ok(run(d, "console.log(JSON.stringify(require('./lib/store').pipelines.all().map((p)=>p.id)))")));
  assert.ok(!ids.includes('flow') && ids.length, 'the defaults are back');
  const kept = fs.readdirSync(d).filter((f) => f.startsWith('pipelines.json.unreadable-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(d, kept[0]), 'utf8'), broken, 'the broken file is kept for the person to recover');
});

test("a built-in agent's file locked at start-up is not replaced by the shipped one", () => {
  const d = tmp();
  ok(run(d, "require('./lib/store').assistants.upsert({id:'lumen',name:'My Lumen'})"));
  const file = path.join(d, 'agents', 'lumen.json'), before = fs.readFileSync(file, 'utf8');
  ok(run(d, "require('./lib/store')", [path.join('agents', 'lumen.json')]));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(ok(run(d, "console.log(require('./lib/store').assistants.get('lumen').name)")), 'My Lumen');
});

test('trash moves a chat out of the chats folder, restore brings it back unchanged, and purge removes by age (intent 78)', () => {
  const d = tmp();
  const out = ok(run(d, `const s=require('./lib/store'),fs=require('fs'),path=require('path');
    const a=s.conversations.create({title:'Keep me',assistantId:'lumen',pinned:true,messages:[{id:'m1',role:'user',content:'hi'}]});
    const before=s.conversations.get(a.id);
    const r={};
    r.trashed=s.conversations.trash(a.id);
    r.inList=s.conversations.list().length; r.exists=s.conversations.exists(a.id);
    r.inTrash=fs.existsSync(path.join(process.env.LUMEN_DATA,'trash','conversations',a.id+'.json'));
    const t=s.conversations.trashed(); r.t=t.length; r.removes=t[0].removesAt-t[0].deletedAt;
    r.restored=s.conversations.restore(a.id);
    const after=s.conversations.get(a.id);
    r.same=JSON.stringify(before)===JSON.stringify(after); r.stamp='deletedAt' in after; r.left=s.conversations.trashed().length;
    // age: 31 days old goes, 29 days old stays
    const old=s.conversations.create({title:'Old'}), recent=s.conversations.create({title:'Recent'});
    s.conversations.trash(old.id); s.conversations.trash(recent.id);
    for(const [c,days] of [[old,31],[recent,29]]){const f=path.join(process.env.LUMEN_DATA,'trash','conversations',c.id+'.json');const j=JSON.parse(fs.readFileSync(f,'utf8'));j.deletedAt=Date.now()-days*86400000;fs.writeFileSync(f,JSON.stringify(j));}
    r.purged=s.conversations.purgeOlderThan(); r.kept=s.conversations.trashed().map((x)=>x.title);
    r.emptied=s.conversations.purge(); r.none=s.conversations.trashed().length;
    console.log(JSON.stringify(r));`));
  assert.deepEqual(JSON.parse(out), { trashed: true, inList: 0, exists: false, inTrash: true, t: 1, removes: 30 * 86400000, restored: true, same: true, stamp: false, left: 0, purged: 1, kept: ['Recent'], emptied: 1, none: 0 });
});

test('an install with no trash folder lists nothing and purges nothing (intent 78)', () => {
  const d = tmp();
  assert.equal(ok(run(d, "const s=require('./lib/store');console.log(JSON.stringify([s.conversations.trashed(),s.conversations.purgeOlderThan(),s.conversations.purge(),s.conversations.restore('x')]))")), '[[],0,0,false]');
});

test('a trash file without deletedAt is stamped, not purged by its age; a second trash of the same id keeps the older copy (intent 78)', () => {
  const d = tmp();
  const out = ok(run(d, `const s=require('./lib/store'),fs=require('fs'),path=require('path');
    const dir=path.join(process.env.LUMEN_DATA,'trash','conversations'); fs.mkdirSync(dir,{recursive:true});
    const f=path.join(dir,'old-1.json'); fs.writeFileSync(f,JSON.stringify({id:'old-1',title:'Unstamped',messages:[]}));
    const past=new Date(Date.now()-90*86400000); fs.utimesSync(f,past,past);
    const r={}; r.purged=s.conversations.purgeOlderThan(); r.still=s.conversations.trashed().map((x)=>x.title);
    r.stamped=Number.isFinite(JSON.parse(fs.readFileSync(f,'utf8')).deletedAt);
    const a=s.conversations.create({title:'First'}); s.conversations.trash(a.id);
    s.conversations.save({id:a.id,title:'Second',messages:[],createdAt:1}); const origErr=console.error; console.error=()=>{}; s.conversations.trash(a.id); console.error=origErr;
    r.title=s.conversations.trashed().find((x)=>x.id===a.id).title; r.aside=fs.readdirSync(dir).filter((x)=>x.endsWith('.old')).length;
    console.log(JSON.stringify(r));`));
  assert.deepEqual(JSON.parse(out), { purged: 0, still: ['Unstamped'], stamped: true, title: 'Second', aside: 1 });
});

test('reset puts built-ins back and keeps what the user created, unless removeMine (intent 81)', () => {
  const d = tmp();
  const out = JSON.parse(ok(run(d, `const s=require('./lib/store');
    const r={};
    for (const name of ['assistants','recipes','prompts']) {
      const col=s[name], first=col.shipped()[0].id;
      const mine=col.upsert({name:'Mine',title:'Mine',text:'x'});
      col.upsert({id:first,name:'Changed',title:'Changed'});
      col.remove(col.shipped()[1].id);
      col.reset();
      const kept={mine:!!col.get(mine.id),builtin:JSON.stringify(col.get(first))===JSON.stringify(col.shipped()[0]),deletedBack:!!col.get(col.shipped()[1].id),count:col.all().length-col.shipped().length};
      col.reset({removeMine:true});
      r[name]={kept,removed:!col.get(mine.id),count:col.all().length-col.shipped().length};
    }
    console.log(JSON.stringify(r));`)));
  for (const name of ['assistants', 'recipes', 'prompts']) {
    assert.deepEqual(out[name], { kept: { mine: true, builtin: true, deletedBack: true, count: 1 }, removed: true, count: 0 }, name);
  }
});

test('reset refuses to replace a list it cannot read when keeping the user\'s items', () => {
  const d = tmp();
  ok(run(d, "require('./lib/store').recipes.upsert({id:'mine',name:'Mine'})"));
  const file = path.join(d, 'recipes.json');
  const r = run(d, `const s=require('./lib/store'),fs=require('fs');fs.writeFileSync(${JSON.stringify(file)},'[{"id":"mi');try{s.recipes.reset();console.log('wrote')}catch(e){console.log(e.code)}`);
  assert.equal(ok(r), 'EUNREADABLE');
  assert.equal(fs.readFileSync(file, 'utf8'), '[{"id":"mi');
});
