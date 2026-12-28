// Logic tests for the single-file app. No dependencies: run with `node --test tests/app.test.mjs`
// The app's own <script> runs in a VM with a minimal DOM/localStorage stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const src = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()[1];
const KEY = 'homefit.v1';

function boot(saved) {
  const store = new Map();
  if (saved !== undefined) store.set(KEY, JSON.stringify(saved));
  const els = new Map();
  const mk = () => ({ innerHTML: '', textContent: '', value: '', hidden: true, scrollTop: 0, style: {}, files: null });
  for (const id of ['#app', '#tabs', '#player', '#sheetHost', '#toastHost']) els.set(id, mk());
  const ctx = {
    console, btoa, atob, URL,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    navigator: {}, location: { protocol: 'file:' },
    document: { querySelector: s => els.get(s) || null, addEventListener: () => {}, hidden: false },
    window: { scrollY: 0, scrollTo: () => {}, addEventListener: () => {} },
    fetch: () => Promise.reject(new Error('offline')),
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const run = code => vm.runInContext(code, ctx);
  // values cross the VM boundary as JSON so assertions compare plain objects
  const get = code => JSON.parse(run(`JSON.stringify(${code})`));
  const setEl = (sel, value) => { const e = mk(); e.value = String(value); els.set(sel, e); };
  return { run, get, setEl, els, store };
}

const fresh = () => { const a = boot(); a.run('S.onboarded=true;save()'); return a; };
const stepKinds = steps => steps.map(s => (s.type === 'routine' ? 'routine:' + s.key : `${s.ex}x${s.sets}`));

test('Workout A and B definitions are unchanged', () => {
  const { get } = fresh();
  assert.deepEqual(get('DEF_PLANS.A'), [
    { ex: 'goblet', sets: 2, reps: 12, repsMax: 15 }, { ex: 'rdl', sets: 2, reps: 12, repsMax: 15 }, { ex: 'row', sets: 2, reps: 12 },
    { ex: 'floor', sets: 2, reps: 12 }, { ex: 'deadbug', sets: 2, reps: 10 }]);
  assert.deepEqual(get('DEF_PLANS.B'), [
    { ex: 'press', sets: 2, reps: 10, repsMax: 12 }, { ex: 'lunge', sets: 2, reps: 10 }, { ex: 'curl', sets: 2, reps: 12, repsMax: 15 },
    { ex: 'plank', sets: 2, secs: 20, secsMax: 30 }, { ex: 'revcrunch', sets: 2, reps: 12 }, { ex: 'suitcase', sets: 2, secs: 30 }]);
  assert.equal(get('PLAN_TITLE.A'), 'Workout A: Full body');
  assert.equal(get('PLAN_TITLE.B'), 'Workout B: Full body');
  assert.deepEqual(get('rtKeys("A")'), { w: 'warmup', c: 'cooldown' });
  assert.deepEqual(get('rtKeys("B")'), { w: 'warmup', c: 'cooldown' });
  assert.equal(get('routineSecs("warmup")'), 420);
});

test('Workout C follows the spec: 7 exercises, ranges, 5-min warm-up, 3-5 min cooldown, ~20-30 min', () => {
  const { get } = fresh();
  const c = get('DEF_PLANS.C');
  assert.deepEqual(c.map(e => e.ex), ['bwsquat', 'bwlunge', 'plank', 'deadbug', 'revcrunch', 'sideplank', 'bicycle']);
  assert.ok(c.every(e => e.sets === 2), 'starts at 2 sets');
  const r = e => (e.secs ? `${e.secs}-${e.secsMax}s` : `${e.reps}-${e.repsMax}`);
  assert.deepEqual(c.map(r), ['8-12', '8-10', '20-30s', '6-8', '8-12', '15-30s', '8-12']);
  assert.equal(get('EX.bwlunge.side'), 'per leg');
  assert.equal(get('EX.sideplank.side'), 'per side');
  assert.equal(get('EX.bicycle.side'), 'per side');
  assert.ok(c.every(e => get(`EX.${e.ex}.load`) === false), 'no equipment');
  assert.equal(get('routineSecs("cwarm")'), 300);
  const cool = get('routineSecs("ccool")');
  assert.ok(cool >= 180 && cool <= 300, `cooldown ${cool}s`);
  const total = get('estMin("C")');
  assert.ok(total >= 20 && total <= 30, `estimate ${total} min`);
  for (const e of c) assert.ok(get(`!!POSES[EX.${e.ex}.pose]`), `pose for ${e.ex}`);
  for (const k of ['cwarm', 'ccool']) for (const it of get(`ROUTINES.${k}.items`)) assert.ok(get(`!!POSES.${it.p}`), `pose ${it.p}`);
});

test('existing saved data gets Workout C without losing A/B edits, history or settings', () => {
  const a = fresh();
  a.run(`S.plans.A[0].sets=3;S.plans.B[3].secs=25;delete S.plans.C;delete S.plans.D;delete S.sched.travel;
    S.sessions.push({id:'s1',plan:'A',light:false,startedAt:new Date().toISOString(),completedAt:new Date().toISOString(),status:'completed',durationSec:1800,sets:[],note:'',partial:false});
    S.walks.push({id:'w1',at:new Date().toISOString(),kind:'walk',min:30})`);
  const old = a.get('S');
  assert.equal(old.plans.C, undefined);
  const b = boot(old);
  assert.equal(b.get('S.plans.A[0].sets'), 3);
  assert.equal(b.get('S.plans.B[3].secs'), 25);
  assert.deepEqual(b.get('S.plans.C'), b.get('DEF_PLANS.C'));
  assert.equal(old.plans.D, undefined);
  assert.deepEqual(b.get('S.plans.D'), b.get('DEF_PLANS.D'));
  assert.equal(b.get('S.sessions.length'), 1);
  assert.equal(b.get('S.walks.length'), 1);
  assert.equal(b.get('S.sched.travel'), false);
  assert.deepEqual(b.get('S.meas.length'), old.meas.length);
});

test('travel mode swaps only strength days to C; off restores the A/B rotation', () => {
  const a = fresh();
  const week = () => a.get(`[0,1,2,3,4,5,6].map(i=>planFor(new Date(monday(new Date()).getTime()+i*DAY+12*36e5)))`);
  const normal = week();
  assert.deepEqual(normal.map(p => (p === 'A' || p === 'B' ? 'S' : p)), a.get('S.sched.week'));
  a.run('A_.travel()');
  const travel = week();
  assert.deepEqual(travel, normal.map(p => (p === 'A' || p === 'B' ? 'C' : p)));
  a.run('A_.travel()');
  assert.deepEqual(week(), normal);
});

test('a single day can be switched to C, and Today shows it', () => {
  const a = fresh();
  a.run(`S.sched.override[dkey(new Date())]='C';ui.tab='today';render()`);
  assert.equal(a.get('planFor(new Date())'), 'C');
  const page = a.els.get('#app').innerHTML;
  assert.match(page, /Workout C: No-equipment core \+ full body/);
  assert.match(page, /Lighter session \(1 set each\)/);
  a.run('todaySheet()');
  assert.match(a.els.get('#sheetHost').innerHTML, /data-p="C"/);
});

test('starting C uses straight sets like A/B; lighter session is 1 set each; sets are editable', () => {
  const a = fresh();
  const ex = ['bwsquat', 'bwlunge', 'plank', 'deadbug', 'revcrunch', 'sideplank', 'bicycle'];
  a.run('startWorkout("C")');
  assert.deepEqual(stepKinds(a.get('S.active.steps')), ['routine:cwarm', ...ex.map(e => e + 'x2'), 'routine:ccool']);
  assert.ok(a.get('S.active.steps').every(s => s.round === undefined), 'no rounds');
  a.run('A_.discard()');
  a.run('startWorkout("C",true)');
  assert.deepEqual(stepKinds(a.get('S.active.steps')), ['routine:cwarm', ...ex.map(e => e + 'x1'), 'routine:ccool']);
  a.run('A_.discard()');
  // edit sets through the edit sheet, like A/B (no load boxes: no equipment)
  a.run('planEditSheet("C")');
  const sh = a.els.get('#sheetHost').innerHTML;
  assert.match(sh, /id="pe-s0"/);
  assert.doesNotMatch(sh, /id="pe-l0"|pe-rounds/);
  a.get('S.plans.C').forEach((e, i) => { a.setEl('#pe-s' + i, i === 0 ? 3 : e.sets); a.setEl('#pe-r' + i, e.secs || e.reps); a.setEl('#pe-m' + i, e.secsMax || e.repsMax); });
  const before = a.get('S.plans.A');
  a.run('A_.savePlan({p:"C"})');
  assert.deepEqual(a.get('S.plans.C').map(e => e.sets), [3, 2, 2, 2, 2, 2, 2]);
  assert.deepEqual(a.get('S.plans.A'), before);
  a.run('startWorkout("C")');
  assert.equal(stepKinds(a.get('S.active.steps'))[1], 'bwsquatx3');
});

test('starting A is unchanged: straight sets, regular warm-up and cooldown', () => {
  const a = fresh();
  a.run('startWorkout("A")');
  assert.deepEqual(stepKinds(a.get('S.active.steps')), ['routine:warmup', 'gobletx2', 'rdlx2', 'rowx2', 'floorx2', 'deadbugx2', 'routine:cooldown']);
  // ticking a set rests in place (75 s from Settings), it does not move on
  a.run('goStep(1);A_.setdone({i:"0"})');
  assert.equal(a.get('S.active.idx'), 1);
  assert.equal(a.get('S.active.rest.dur'), 75000);
  assert.match(a.els.get('#player').innerHTML, /Rest \(60–90 s suggested\)/);
  a.run('A_.discard();startWorkout("B")');
  assert.deepEqual(stepKinds(a.get('S.active.steps')), ['routine:warmup', 'pressx2', 'lungex2', 'curlx2', 'plankx2', 'revcrunchx2', 'suitcasex2', 'routine:cooldown']);
});

test('C flow: both sets back to back with a 45 s rest, like A/B; holds and reps are recorded', () => {
  const a = fresh();
  a.run('startWorkout("C");goStep(1)');
  a.run('A_.setdone({i:"0"})');
  assert.equal(a.get('S.active.idx'), 1, 'stays on the same exercise for set 2');
  assert.equal(a.get('S.active.rest.dur'), 45000);
  const p = a.els.get('#player').innerHTML;
  assert.match(p, /Rest \(30–60 s suggested\)/);
  assert.match(p, /2 × 8–12/);
  assert.match(p, /\+ Add set/);
  assert.doesNotMatch(p, /Round \d/);
  // set 2 with the actual reps: no new rest after the last set, and it does not jump ahead
  a.run('S.active.rest=null;S.active.log[1][1].r="11";A_.setdone({i:"1"})');
  assert.equal(a.get('S.active.idx'), 1);
  assert.equal(a.get('S.active.rest'), null);
  // plank: the hold timer finishing ticks the set and starts the rest
  a.run('goStep(3);A_.startHold({secs:"20",set:"0",side:""});S.active.hold.endsAt=Date.now()-1;tick()');
  assert.deepEqual(a.get('[S.active.idx,S.active.log[3][0].done,S.active.log[3][0].r,S.active.rest.dur]'), [3, true, 20, 45000]);
  a.run('finishWorkout()');
  const s = a.get('S.sessions[0]');
  assert.equal(s.plan, 'C');
  assert.equal(s.sets.length, 14);
  assert.equal(s.sets.filter(x => x.done).length, 3);
  assert.deepEqual(s.sets.filter(x => x.exId === 'bwsquat').map(x => [x.set, x.reps, x.done]), [[1, 8, true], [2, 11, true]]);
  assert.deepEqual(s.sets.filter(x => x.exId === 'plank').map(x => [x.set, x.secs, x.done]), [[1, 20, true], [2, 20, false]]);
  assert.match(a.els.get('#sheetHost').innerHTML, /change only one thing.*a third set/);
});

test('every screen renders with C: all tabs, travel mode, every player step', () => {
  const a = fresh();
  a.run('S.sched.travel=true');
  for (const t of ['today', 'workouts', 'progress', 'nutrition', 'settings']) {
    a.run(`ui.tab=${JSON.stringify(t)};render()`);
    assert.ok(a.els.get('#app').innerHTML.length > 100, t);
  }
  a.run('ui.tab="workouts";render()');
  const w = a.els.get('#app').innerHTML;
  assert.match(w, /<h2>Travel \(no equipment\)<\/h2>/);
  assert.match(w, /Travel mode is on · switch back to A\/B/);
  assert.match(w, /2 × 8–10 per leg/);
  assert.match(w, /2 × 15–30 s per side/);
  assert.match(w, /Edit sets &amp; reps/);
  assert.doesNotMatch(w, /\brounds?\b/i);
  assert.ok(w.indexOf('Workout B: Full body') < w.indexOf('Workout C:'), 'C comes after A and B');
  a.run('ui.tab="settings";render()');
  assert.match(a.els.get('#app').innerHTML, /data-travel checked/);
  a.run('startWorkout("C")');
  const n = a.get('S.active.steps.length');
  assert.equal(n, 9);
  for (let i = 0; i < n; i++) {
    a.run(`goStep(${i})`);
    const p = a.els.get('#player').innerHTML;
    assert.ok(p.includes('Workout C'), 'header at step ' + i);
    if (i > 0 && i < n - 1) assert.match(p, /<span class="pill">2 × /);
  }
  a.run('goStep(0)');
  assert.match(a.els.get('#player').innerHTML, /chip on[^>]*>Warm-up/);
  a.run(`goStep(${n - 1})`);
  assert.match(a.els.get('#player').innerHTML, /chip on[^>]*>Cooldown/);
});

const D_EX = ['legraise', 'bicycle', 'climber', 'boat', 'rtwist', 'plank', 'flutter', 'heeltap'];

test('Workout D has the 8 core moves from the image in order, ranges, ~20-30 min, a drawing and demo for each', () => {
  const { get } = fresh();
  const d = get('DEF_PLANS.D');
  assert.deepEqual(d.map(e => e.ex), D_EX);
  assert.ok(d.every(e => e.sets === 2), 'starts at 2 sets');
  const r = e => (e.secs ? `${e.secs}-${e.secsMax}s` : `${e.reps}-${e.repsMax}`);
  assert.deepEqual(d.map(r), ['8-12', '8-12', '20-30s', '15-30s', '8-12', '20-30s', '20-30s', '8-12']);
  assert.equal(get('PLAN_TITLE.D'), 'Workout D: Core (abs and obliques)');
  assert.deepEqual(get('rtKeys("D")'), { w: 'cwarm', c: 'ccool' });
  const total = get('estMin("D")');
  assert.ok(total >= 20 && total <= 30, `estimate ${total} min`);
  for (const e of d) {
    assert.ok(get(`!!POSES[EX.${e.ex}.pose]`), `pose for ${e.ex}`);
    assert.ok(get(`EX.${e.ex}.cues.length`) >= 3, `cues for ${e.ex}`);
    assert.ok(get(`!!YT.${e.ex}`), `demo link for ${e.ex}`);
  }
  // only the Russian twist can take a dumbbell, and it starts at bodyweight
  assert.deepEqual(d.filter(e => get(`EX.${e.ex}.load`)).map(e => e.ex), ['rtwist']);
  assert.equal(get('!!EX.rtwist.start'), false);
  // C is untouched (it shares the bicycle crunch and plank)
  assert.deepEqual(get('DEF_PLANS.C').map(e => e.ex), ['bwsquat', 'bwlunge', 'plank', 'deadbug', 'revcrunch', 'sideplank', 'bicycle']);
});

test('D can go on a weekday in Settings or be picked for today; A/B rotation and travel mode leave it alone', () => {
  const a = fresh();
  const week = () => a.get(`[0,1,2,3,4,5,6].map(i=>planFor(new Date(monday(new Date()).getTime()+i*DAY+12*36e5)))`);
  const normal = week();
  const free = a.get('S.sched.week').findIndex(t => t !== 'S');
  a.run(`S.sched.week[${free}]='D'`);
  const withD = week();
  assert.equal(withD[free], 'D');
  assert.deepEqual(withD.filter((_, i) => i !== free), normal.filter((_, i) => i !== free));
  a.run('S.sched.travel=true');
  assert.equal(week()[free], 'D');
  a.run('S.sched.travel=false;ui.tab="settings";render()');
  assert.match(a.els.get('#app').innerHTML, /<option value="D" selected>Core \(Workout D\)<\/option>/);
  a.run(`S.sched.override[dkey(new Date())]='D';ui.tab='today';render()`);
  assert.match(a.els.get('#app').innerHTML, /Workout D: Core \(abs and obliques\)/);
  assert.match(a.els.get('#app').innerHTML, /Lighter session \(1 set each\)/);
  a.run('todaySheet()');
  assert.match(a.els.get('#sheetHost').innerHTML, /data-p="D"/);
});

test('D flow: straight sets, 45 s rest, "Keep moving" for timed moves, holds stay holds, saved to history', () => {
  const a = fresh();
  a.run('startWorkout("D")');
  assert.deepEqual(stepKinds(a.get('S.active.steps')), ['routine:cwarm', ...D_EX.map(e => e + 'x2'), 'routine:ccool']);
  a.run('goStep(1);A_.setdone({i:"0"})');
  assert.deepEqual(a.get('[S.active.idx,S.active.rest.dur]'), [1, 45000]);
  // mountain climbers: a moving timer, not a hold
  a.run('goStep(3);A_.startHold({secs:"20",set:"0",side:""})');
  assert.match(a.els.get('#player').innerHTML, /<div class="sm mut">Keep moving<\/div>/);
  a.run('S.active.hold.endsAt=Date.now()-1;tick()');
  assert.match(a.els.get('#player').innerHTML, /<b>20 s done<\/b>/);
  // boat pose is a real hold
  a.run('goStep(4);A_.startHold({secs:"15",set:"0",side:""})');
  assert.match(a.els.get('#player').innerHTML, /<div class="sm mut">Hold<\/div>/);
  // Russian twist: bodyweight first, optional dumbbell
  a.run('goStep(5)');
  assert.match(a.els.get('#player').innerHTML, /Bodyweight at first/);
  a.run('S.active.log[5][0].w="4";A_.setdone({i:"0"});finishWorkout()');
  const s = a.get('S.sessions[0]');
  assert.equal(s.plan, 'D');
  assert.equal(s.sets.length, 16);
  assert.deepEqual(s.sets.filter(x => x.done).map(x => x.exId), ['legraise', 'climber', 'rtwist']);
  assert.match(a.els.get('#sheetHost').innerHTML, /leave Workout D for another day/);
  a.run('A_.closeSheet&&A_.closeSheet();startWorkout("D",true)');
  assert.deepEqual(stepKinds(a.get('S.active.steps')), ['routine:cwarm', ...D_EX.map(e => e + 'x1'), 'routine:ccool']);
});

test('Workouts tab shows D under Core with its notes; every D player step and the edit sheet render', () => {
  const a = fresh();
  a.run('ui.tab="workouts";render()');
  const w = a.els.get('#app').innerHTML;
  const card = w.slice(w.indexOf('<h2>Core</h2>'), w.indexOf('<h2>Travel'));
  assert.match(card, /Workout D: Core \(abs and obliques\)/);
  assert.match(card, /2 × 8–12 per side/);
  assert.match(card, /2 × 20–30 s/);
  assert.match(card, /bodyweight first/);
  assert.match(card, /does not burn belly fat/);
  assert.match(card, /Edit sets &amp; reps/);
  assert.doesNotMatch(card, /Travel mode/);
  assert.ok(w.indexOf('Workout B: Full body') < w.indexOf('Workout D:') && w.indexOf('Workout D:') < w.indexOf('Workout C:'), 'order A, B, D, C');
  a.run('startWorkout("D")');
  const n = a.get('S.active.steps.length');
  assert.equal(n, 10);
  for (let i = 0; i < n; i++) {
    a.run(`goStep(${i})`);
    assert.ok(a.els.get('#player').innerHTML.includes('Workout D'), 'header at step ' + i);
  }
  a.run('planEditSheet("D")');
  assert.match(a.els.get('#sheetHost').innerHTML, /id="pe-s7"/);
});
