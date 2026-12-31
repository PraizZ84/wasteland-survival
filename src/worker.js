import { DurableObject } from 'cloudflare:workers';

const rand = (a, b) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// Town near spawn, denser city to the north-east, scattered ruins elsewhere
const buildings = [];
const block = (cx, cz, n, gap, h) => {
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++)
    buildings.push({ x: cx + i * gap, z: cz + j * gap, w: 8, d: 8, h: h + (i * 7 + j * 3) % 5 });
};
block(15, 15, 3, 16, 4); block(90, -170, 5, 15, 9); block(-160, 100, 3, 22, 4);

const inBox = (x, z, b) => Math.abs(x - b.x) < b.w / 2 + .5 && Math.abs(z - b.z) < b.d / 2 + .5;
const blocker = (r, o, x, z) =>
  buildings.find(b => inBox(x, z, b) && !inBox(o.x, o.z, b)) ||
  r.data.walls.find(b => inBox(x, z, b) && !inBox(o.x, o.z, b));

const TYPES = { walker: { hp: 60, spd: 2, dmg: 8 }, runner: { hp: 40, spd: 6.5, dmg: 7 }, brute: { hp: 220, spd: 1.8, dmg: 22 } };
const RECIPES = { bandage: { cloth: 2 }, bat: { wood: 4 }, machete: { scrap: 5, wood: 2 } };
let nextId = 1;

function spawnZombie(r) {
  const city = Math.random() < .45;
  const x = city ? rand(80, 160) : rand(-195, 195), z = city ? rand(-180, -100) : rand(-195, 195);
  const far = Math.hypot(x, z);
  if (far < 35) return;
  const roll = Math.random();
  const type = far > 130 && roll < .15 ? 'brute' : far > 70 && roll < .4 ? 'runner' : 'walker';
  r.zombies.push({ id: nextId++, type, x, z, ry: 0, hp: TYPES[type].hp, cd: 0, goal: null });
}
function spawnItem(r) {
  const b = buildings[Math.random() * buildings.length | 0];
  const x = b.x + b.w / 2 + rand(1, 3), z = b.z + rand(-4, 4);
  const pool = ['food', 'water', 'wood', 'cloth', 'wood', 'water', 'food'];
  if (Math.hypot(x, z) > 80) pool.push('scrap', 'scrap', 'bandage', 'antibiotic', 'antibiotic');
  r.items.push({ id: nextId++, x, z, k: pool[Math.random() * pool.length | 0] });
}
const fresh = () => ({ x: 0, y: 0, z: 0, hp: 100, food: 100, water: 100, stam: 100, inf: 0, inv: { food: 1, water: 1, wood: 5 } });
const send = (p, m) => p.ws.readyState === 1 && p.ws.send(JSON.stringify(m));
const world = r => ({ t: 'world', items: r.items, walls: r.data.walls });
const shareWorld = r => r.players.forEach(p => send(p, world(r)));
const noise = (r, p, range) => r.zombies.forEach(z => { if (dist(z, p) < range) z.goal = { x: p.x, z: p.z }; });

function handle(p, m) {
  const r = p.room, s = p.s, inv = s.inv;
  const has = k => Object.hasOwn(inv, k) && inv[k] > 0;
  const take = (k, n = 1) => { inv[k] -= n; if (inv[k] <= 0) delete inv[k]; };
  if (m.t === 'move') {
    if (![m.x, m.y, m.z, m.yaw].every(Number.isFinite)) return;
    const step = Math.hypot(m.x - s.x, m.z - s.z);
    if (step > 3 || Math.abs(m.x) > 200 || Math.abs(m.z) > 200 || blocker(r, s, m.x, m.z)) return send(p, { t: 'tp', x: s.x, z: s.z });
    p.sprint = !!m.sprint && step > .2;
    Object.assign(s, { x: m.x, y: Math.max(0, Math.min(3, m.y)), z: m.z }); p.yaw = m.yaw;
  } else if (m.t === 'pick') {
    const i = r.items.findIndex(it => dist(it, s) < 2.5);
    if (i < 0) return;
    const [it] = r.items.splice(i, 1);
    inv[it.k] = (inv[it.k] || 0) + 1;
    shareWorld(r);
  } else if (m.t === 'use' && has(m.k)) {
    if (m.k === 'food') s.food = Math.min(100, s.food + 35);
    else if (m.k === 'water') s.water = Math.min(100, s.water + 40);
    else if (m.k === 'bandage') s.hp = Math.min(100, s.hp + 30);
    else if (m.k === 'antibiotic') s.inf = 0;
    else return;
    take(m.k);
  } else if (m.t === 'drop' && has(m.k)) {
    take(m.k);
    r.items.push({ id: nextId++, x: s.x, z: s.z, k: m.k });
    shareWorld(r);
  } else if (m.t === 'craft' && Object.hasOwn(RECIPES, m.k)) {
    const need = Object.entries(RECIPES[m.k]);
    if (!need.every(([k, n]) => (inv[k] || 0) >= n)) return;
    need.forEach(([k, n]) => take(k, n));
    inv[m.k] = (inv[m.k] || 0) + 1;
  } else if (m.t === 'attack' && Date.now() > p.cd) {
    p.cd = Date.now() + 600;
    const dmg = inv.machete ? 45 : inv.bat ? 30 : 15;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    for (const z of r.zombies) {
      const d = dist(z, s);
      if (d < 3 && ((z.x - s.x) * fx + (z.z - s.z) * fz) / (d || 1) > .4) { z.hp -= dmg; break; }
    }
    r.zombies = r.zombies.filter(z => z.hp > 0);
    noise(r, s, 18);
  } else if (m.t === 'build' && (inv.wood || 0) >= 5 && r.data.walls.length < 400) {
    const x = Math.round(s.x - Math.sin(p.yaw) * 3), z = Math.round(s.z - Math.cos(p.yaw) * 3);
    const side = Math.abs(Math.sin(p.yaw)) > .7;
    if (r.data.walls.some(w => w.x === x && w.z === z) || buildings.some(b => inBox(x, z, b))) return;
    take('wood', 5);
    r.data.walls.push({ x, z, w: side ? .5 : 4, d: side ? 4 : .5, hp: 150 });
    shareWorld(r);
  }
}

function tick(r, dt) {
  r.time = (r.time + dt / 600) % 1;
  if (r.zombies.length < 90 && Math.random() < .05) spawnZombie(r);
  if (r.items.length < 140 && Math.random() < .02) { spawnItem(r); shareWorld(r); }
  for (const p of r.players) {
    const s = p.s;
    s.food = Math.max(0, s.food - dt * .15); s.water = Math.max(0, s.water - dt * .22);
    s.stam = Math.max(0, Math.min(100, s.stam + dt * (p.sprint ? -15 : 10)));
    if (s.inf > 0) s.inf = Math.min(100, s.inf + dt * .3);
    if (!s.food || !s.water) s.hp -= dt * 1.5;
    if (s.inf > 50) s.hp -= dt;
    if (p.sprint) noise(r, s, 12);
  }
  for (const z of r.zombies) {
    const T = TYPES[z.type];
    let target = null, best = z.type === 'runner' ? 24 : 16;
    for (const p of r.players) if (dist(z, p.s) < best) { best = dist(z, p.s); target = p.s; }
    if (target) z.goal = { x: target.x, z: target.z };
    else if (!z.goal && Math.random() < .02) z.goal = { x: z.x + rand(-10, 10), z: z.z + rand(-10, 10) };
    z.cd -= dt;
    if (target && best < 1.6) {
      if (z.cd <= 0) { target.hp -= T.dmg; if (Math.random() < .12) target.inf ||= 1; z.cd = 1.3; }
    } else if (z.goal) {
      const d = dist(z, z.goal);
      if (d < 1) { z.goal = null; continue; }
      const step = T.spd * (target ? 1 : .5) * dt;
      const x = z.x + (z.goal.x - z.x) / d * step, zz = z.z + (z.goal.z - z.z) / d * step;
      z.ry = Math.atan2(z.goal.x - z.x, z.goal.z - z.z);
      const hit = blocker(r, z, x, zz);
      if (!hit) { z.x = x; z.z = zz; }
      else if (hit.hp !== undefined) {
        if (z.cd <= 0) {
          hit.hp -= T.dmg; z.cd = 1.3;
          if (hit.hp <= 0) { r.data.walls.splice(r.data.walls.indexOf(hit), 1); shareWorld(r); }
        }
      } else if (!blocker(r, z, x, z.z)) z.x = x;
      else if (!blocker(r, z, z.x, zz)) z.z = zz;
      else z.goal = null;
    }
  }
  for (const p of r.players) if (p.s.hp <= 0) { Object.assign(p.s, fresh()); send(p, { t: 'tp', x: 0, z: 0, died: true }); }
  const players = [...r.players].map(p => ({ id: p.id, name: p.name, x: p.s.x, y: p.s.y, z: p.s.z, yaw: p.yaw }));
  const zombies = r.zombies.map(({ id, type, x, z, ry }) => ({ id, type, x, z, ry }));
  for (const p of r.players) send(p, { t: 'state', players, zombies, me: p.s, time: r.time });
}


const hash = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');

// One Durable Object per world: it runs the simulation and owns that world's saved data
export class World extends DurableObject {
  written = {};
  async open(create) {
    const walls = await this.ctx.storage.get('walls');
    if (!walls && !create) return null;
    if (!walls) await this.ctx.storage.put('walls', []);
    if (!this.room) {
      const r = this.room = { data: { walls: walls || [] }, players: new Set(), zombies: [], items: [], time: .3 };
      for (let i = 0; i < 300 && r.zombies.length < 90; i++) spawnZombie(r);
      while (r.items.length < 140) spawnItem(r);
    }
    return this.room;
  }
  put(key, value) {
    const json = JSON.stringify(value);
    if (this.written[key] === json) return;
    this.written[key] = json;
    return this.ctx.storage.put(key, value);
  }
  save() {
    for (const p of this.room.players) this.put(p.key, p.s);
    this.put('walls', this.room.data.walls);
  }
  async fetch(request) {
    const q = new URL(request.url).searchParams, code = q.get('room');
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    let p, busy, count = 0, second = 0;
    const leave = () => {
      if (!p || !this.room.players.has(p)) return;
      this.save(); this.room.players.delete(p);
      if (!this.room.players.size) { clearInterval(this.timer); this.timer = null; }
    };
    const join = async m => {
      const fail = text => send({ ws }, { t: 'error', text });
      const room = await this.open(q.has('new'));
      if (!room) return fail('No world has that code.');
      const name = String(m.name || '').trim().slice(0, 16) || 'Survivor';
      const token = /^[0-9a-f-]{36}$/.test(m.token) ? m.token : crypto.randomUUID();
      const key = 'p_' + await hash(token + name);
      const s = await this.ctx.storage.get(key) || fresh();
      if (room.players.size >= 12) return fail('This world is full.');
      if ([...room.players].some(o => o.key === key)) return fail('You are already in this world.');
      if (ws.readyState !== 1) return;
      p = { ws, room, key, name, s, id: nextId++, yaw: 0, cd: 0 };
      room.players.add(p);
      send(p, { t: 'welcome', id: p.id, token, code, buildings, me: s });
      send(p, world(room));
      let ticks = 0;
      this.timer ||= setInterval(() => { tick(room, .1); if (++ticks % 100 === 0) this.save(); }, 100);
    };
    ws.addEventListener('message', async e => {
      const now = Date.now() / 1000 | 0;
      if (now !== second) second = now, count = 0;
      if (++count > 40 || typeof e.data !== 'string' || e.data.length > 2048) return;
      try {
        const m = JSON.parse(e.data);
        if (p) return handle(p, m);
        if (m.t !== 'join' || busy) return;
        busy = true;
        await join(m);
      } catch (err) { console.error(err.message); }
      busy = false;
    });
    ws.addEventListener('close', leave);
    ws.addEventListener('error', leave);
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/ws') return env.ASSETS.fetch(request);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const origin = request.headers.get('Origin');
    if (origin && new URL(origin).host !== url.host) return new Response('Forbidden', { status: 403 });
    let code = (url.searchParams.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    url.searchParams.delete('new');
    if (!code) { code = crypto.randomUUID().slice(0, 8).toUpperCase(); url.searchParams.set('new', '1'); }
    url.searchParams.set('room', code);
    return env.WORLD.get(env.WORLD.idFromName(code)).fetch(new Request(url, request));
  }
};
