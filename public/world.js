// Kitbashed world. Models, textures and sky: Poly Haven (CC0), loaded through its public API.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const API = 'https://api.polyhaven.com';
const json = async u => { const r = await fetch(API + u); if (!r.ok) throw Error(r.status + ' ' + u); return r.json(); };
let seed = 7;
const R = (a = 0, b = 1) => a + (seed = seed * 16807 % 2147483647) / 2147483647 * (b - a);
const pick = a => a[R() * a.length | 0];
const std = (color, o) => new THREE.MeshStandardMaterial({ color, roughness: .9, ...o });

// Box whose texture repeats every 2 m, so every piece matches in scale
function piece(list, w, h, d, x, y, z, turn = 0) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]].forEach(([u, v], f) => {
    for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * u / 2, uv.getY(i) * v / 2);
  });
  g.translate(x, y, z); g.rotateY(turn); list.push(g);
}
function merged(scene, list, mat, x = 0, z = 0) {
  if (!list.length) return;
  const m = new THREE.Mesh(mergeGeometries(list), mat);
  m.position.set(x, 0, z); m.castShadow = m.receiveShadow = true; scene.add(m);
}

export function dressWorld(scene, buildings, status) {
  const M = {
    brick: std(0x8a5544), concrete: std(0x8d8a82), plaster: std(0xa89f8b),
    ground: std(0x5c573d), road: std(0x3a3a3c), wood: std(0x6b5038),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x11181a, roughness: .15, metalness: .6, clearcoat: 1 }),
    metal: std(0x5a4a3c, { metalness: .8, roughness: .55 })
  };
  const flat = (w, d, y, mat) => { const l = []; piece(l, w, .1, d, 0, y, 0); merged(scene, l, mat); };
  flat(420, 420, -.06, M.ground); flat(8, 420, -.02, M.road); flat(420, 8, -.01, M.road);

  const bricks = [];
  for (const b of buildings) {
    const wall = pick([M.brick, M.concrete, M.plaster]), P = { wall: [], trim: [], glass: [], wood: [], metal: [] };
    const floors = Math.max(1, Math.floor(b.h / 2.5));
    piece(P.glass, 7.3, floors * 2.5, 7.3, 0, floors * 1.25, 0); // dark interior
    for (let side = 0; side < 4; side++) {
      const t = side * Math.PI / 2, add = (l, w, h, d, x, y, z = 3.85) => piece(l, w, h, d, x, y, z, t);
      const door = R() * 4 | 0;
      for (let f = 0; f < floors; f++) {
        for (let i = 0; i < 4; i++) {
          const x = -3 + i * 2, y = f * 2.5, kind = R();
          if (!f && i === door) { // doorway module
            [-.8, .8].forEach(o => add(P.wall, .4, 2.5, .3, x + o, y + 1.25));
            add(P.wall, 1.2, .3, .3, x, y + 2.35); add(P.wood, 1.1, 2.15, .08, x + R(-.1, .1), y + 1.07, 3.8);
          } else if (kind < .2) add(P.wall, 2, 2.5, .3, x, y + 1.25); // blank module
          else { // window module: intact, boarded or empty
            add(P.wall, 2, .8, .3, x, y + .4); add(P.wall, 2, .4, .3, x, y + 2.3);
            [-.75, .75].forEach(o => add(P.wall, .5, 1.3, .3, x + o, y + 1.45));
            add(P.trim, 1.2, .1, .45, x, y + .8, 3.9);
            if (kind < .5) { add(P.glass, 1, 1.3, .04, x, y + 1.45, 3.8); add(P.metal, .06, 1.3, .08, x, y + 1.45); }
            else if (kind < .7) for (let n = 0; n < 3; n++) add(P.wood, 1.3, .18, .05, x + R(-.1, .1), y + 1 + n * .42, 4.02);
          }
        }
        add(P.trim, 8.1, .18, .4, 0, f * 2.5 + 2.5); // floor ledge
      }
      for (let x = -3.5; x < 4; x += 1) if (R() < .7) { const h = R(.2, 1.1); add(P.wall, 1, h, .3, x, floors * 2.5 + h / 2); } // broken parapet
      add(P.metal, .12, floors * 2.5, .12, pick([-3.9, 3.9]), floors * 1.25, 4.06); // drainpipe
      for (let n = 0; n < 14; n++) piece(bricks, .25, .1, .12, R(-4, 4) + b.x, R(.03, .2), R(4.2, 5.5) + b.z);
    }
    [['wall', wall], ['trim', M.concrete], ['glass', M.glass], ['wood', M.wood], ['metal', M.metal]]
      .forEach(([k, mat]) => merged(scene, P[k], mat, b.x, b.z));
  }
  merged(scene, bricks, M.brick);
  return loadAssets(scene, buildings, M, status);
}

async function loadAssets(scene, buildings, M, status) {
  const [models, textures, skies] = await Promise.all(['models', 'textures', 'hdris'].map(t => json('/assets?t=' + t)));
  const find = (list, re) => Object.keys(list).filter(id => re.test(id.toLowerCase()) && !(list[id].polycount > 40000)).sort();
  const tl = new THREE.TextureLoader();
  const tex = async (mat, re) => {
    const id = find(textures, re)[0]; if (!id) return;
    const f = await json('/files/' + id);
    const load = (k, srgb) => {
      const url = f[k]?.['1k']?.jpg?.url; if (!url) return null;
      const t = tl.load(url); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    mat.map = load('Diffuse', true); mat.normalMap = load('nor_gl'); mat.roughnessMap = load('Rough');
    if (mat.map) mat.color.set(0xffffff);
    mat.roughness = 1; mat.needsUpdate = true;
  };
  const sky = async () => {
    const id = find(skies, /sunset|golden|evening/)[0]; if (!id) return;
    const t = await new RGBELoader().loadAsync((await json('/files/' + id)).hdri['1k'].hdr.url);
    t.mapping = THREE.EquirectangularReflectionMapping; scene.environment = scene.background = t;
  };

  // Where each kind of prop goes
  const near = (n, from, to) => Array.from({ length: n }, () => {
    const b = pick(buildings), a = R() * 4 | 0, d = R(from, to), s = R(-4, 4);
    return [b.x + [d, -d, s, s][a], b.z + [s, s, d, -d][a]];
  });
  const roadside = n => Array.from({ length: n }, (_, i) => i % 2 ? [R(-6, 6), R(-195, 195)] : [R(-195, 195), R(-6, 6)]);
  const wild = n => Array.from({ length: n }, () => [R(-195, 195), R(-195, 195)]).filter(([x, z]) => Math.abs(x) > 8 && Math.abs(z) > 8);
  const roles = [
    [/barrel/, near(50, 4.5, 6)], [/crate|cardboard/, near(60, 4.5, 6)], [/sofa|armchair|chair|table/, near(45, 5, 7)],
    [/shelf|cabinet|drawer|television/, near(35, 4.4, 5)], [/tyre|tire|trash|garbage/, near(40, 4.5, 7)],
    [/barrier/, roadside(50)], [/street_lamp|hydrant|sign/, roadside(40)], [/covered_car|^car_|_car$|truck/, roadside(24)],
    [/fence/, near(40, 6, 7)], [/rock|boulder|rubble|debris/, [...near(60, 4.5, 6), ...wild(80)]],
    [/shrub|fern|grass|weed|nettle/, [...near(150, 4.2, 5), ...wild(250)]], [/tree|stump|trunk/, wild(250)]
  ];
  let loaded = 0, failed = 0;
  const load = async id => {
    const g = (await json('/files/' + id)).gltf['1k'].gltf, map = {};
    for (const [path, v] of Object.entries(g.include)) map[path.split('/').pop()] = v.url;
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(u => map[u.split('/').pop()] || u);
    return (await new GLTFLoader(manager).loadAsync(g.url)).scene;
  };
  const place = async ([re, spots]) => {
    const ids = find(models, re).slice(0, 3);
    await Promise.all(ids.map(async (id, v) => {
      try {
        const model = await load(id); model.updateMatrixWorld(true);
        const mine = spots.filter((_, i) => i % ids.length === v), cells = {};
        const car = /car|truck/.test(re.source);
        // Instanced per 60 m cell so off-screen areas are skipped
        for (const [x, z] of mine) (cells[Math.floor(x / 60) + ',' + Math.floor(z / 60)] ||= []).push(
          new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z),
            new THREE.Quaternion().setFromEuler(new THREE.Euler(0, R(0, 6.28), 0)), new THREE.Vector3().setScalar(R(.85, 1.2))));
        model.traverse(o => {
          if (!o.isMesh) return;
          let mat = o.material;
          if (car) { // clearcoat paint on vehicles
            mat = new THREE.MeshPhysicalMaterial();
            THREE.MeshStandardMaterial.prototype.copy.call(mat, o.material);
            mat.defines = { STANDARD: '', PHYSICAL: '' }; mat.clearcoat = .6; mat.clearcoatRoughness = .3;
          }
          for (const list of Object.values(cells)) {
            const im = new THREE.InstancedMesh(o.geometry, mat, list.length);
            list.forEach((m, i) => im.setMatrixAt(i, m.clone().multiply(o.matrixWorld)));
            im.castShadow = im.receiveShadow = true; scene.add(im);
          }
        });
        loaded++;
      } catch (e) { failed++; console.warn(id, e); }
      status(`Powered by Poly Haven. Models loaded: ${loaded}${failed ? ', failed: ' + failed : ''}`);
    }));
  };
  await Promise.allSettled([sky(), tex(M.brick, /brick/), tex(M.concrete, /concrete/), tex(M.plaster, /plaster/),
    tex(M.ground, /forest_ground|leaves|mud/), tex(M.road, /asphalt/), tex(M.wood, /plank|weathered_wood/), tex(M.metal, /rust/),
    ...roles.map(place)]);
}
