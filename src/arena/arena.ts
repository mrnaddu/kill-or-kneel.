import * as THREE from 'three';
import { Crowd } from './crowd';
import { Puddles, SIMPLE_LAYER } from '../render/puddles';
import { buildSky, HAZE } from '../render/sky';
import { buildAmphitheatre } from './amphitheatre';
import { MAPS, setSnow, snowy, type MapLook } from './maps';
import { AIR } from '../render/post';
import { buildPen, EyeAdaptation, flicker, type Gate } from './gatehouse';
import { Flames, Timber, type Fire } from './timber';
import { buildBanners, buildVillage } from './village';
import { fractal, heightsOf, normalMap } from '../render/relief';
import { SHADOW_FAR, SHADOW_NEAR, SHADOW_SPAN } from '../render/shadows';
import { rand } from '../core/maths';

const { lerp } = THREE.MathUtils;
export const ARENA_R = 11.2;

/** Colours of grit, stains and litter: dark and pale stains, dark and pale grit, straw. */
const MUD = ['30,22,14', '180,155,120', '28,20,12', '195,175,140', '165,140,85'];
const SNOW = ['96,104,116', '240,245,252', '84,80,74', '248,251,255', '150,136,104'];
const SAND = ['96,66,36', '236,205,150', '74,52,32', '240,214,166', '196,164,104'];

function groundTextures(base: string, specks: number, straw = false, [stain, bleach, dirt, chalk, litter] = MUD) {
  const c = document.createElement('canvas');
  const b = document.createElement('canvas');
  const r = document.createElement('canvas'); // roughness: pale is dry and dusty, dark is packed or damp
  r.width = r.height = 512;
  const rg = r.getContext('2d')!;
  rg.fillStyle = '#e8e8e8';
  rg.fillRect(0, 0, 512, 512);
  c.width = c.height = b.width = b.height = 512;
  const g = c.getContext('2d')!;
  const bg = b.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  bg.fillStyle = '#808080';
  bg.fillRect(0, 0, 512, 512);

  const blotch = (x: number, y: number, r: number, dark: boolean) => {
    if (x + r < 0 || y + r < 0 || x - r > 512 || y - r > 512) return;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, dark ? `rgba(${stain},0.22)` : `rgba(${bleach},0.12)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);

    const bgrad = bg.createRadialGradient(x, y, 0, x, y, r);
    bgrad.addColorStop(0, dark ? 'rgba(40,40,40,0.28)' : 'rgba(215,215,215,0.22)');
    bgrad.addColorStop(1, 'rgba(128,128,128,0)');
    bg.fillStyle = bgrad;
    bg.fillRect(x - r, y - r, r * 2, r * 2);

    const rgrad = rg.createRadialGradient(x, y, 0, x, y, r);
    rgrad.addColorStop(0, dark ? 'rgba(90,90,90,0.5)' : 'rgba(255,255,255,0.4)');
    rgrad.addColorStop(1, 'rgba(128,128,128,0)');
    rg.fillStyle = rgrad;
    rg.fillRect(x - r, y - r, r * 2, r * 2);
  };
  // Mud patches and churned earth blotches.
  for (let i = 0; i < 65; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, r = rand(24, 90);
    const dark = Math.random() < 0.55;
    // Drawn again across each edge, so the ground repeats without a seam.
    for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) blotch(x + ox, y + oy, r, dark);
  }
  // Grit, pebbles and ruts.
  for (let i = 0; i < specks; i++) {
    const dark = Math.random() < 0.55;
    const x = Math.random() * 512, y = Math.random() * 512, s = 1 + Math.random() * 2.8;
    g.fillStyle = dark ? `rgba(${dirt},${Math.random() * 0.32})` : `rgba(${chalk},${Math.random() * 0.22})`;
    g.fillRect(x, y, s, s);
    bg.fillStyle = dark ? 'rgba(55,55,55,0.35)' : 'rgba(220,220,220,0.35)';
    bg.fillRect(x, y, s, s);
    if (dark) { // small stones are smoother than the earth round them
      rg.fillStyle = 'rgba(110,110,110,0.55)';
      rg.fillRect(x, y, s, s);
    }
  }
  // Scattered trampled straw in the fighting pit.
  if (straw) {
    g.lineWidth = 1.3;
    for (let i = 0; i < 240; i++) {
      const x = Math.random() * 512, y = Math.random() * 512, len = rand(8, 22), ang = rand(0, Math.PI * 2);
      g.strokeStyle = `rgba(${litter},${rand(0.15, 0.38)})`;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      g.stroke();
    }
  }
  // Bootprints, trodden in and half worn away.
  for (let i = 0; i < 46; i++) {
    bg.save();
    bg.translate(rand(20, 492), rand(20, 492));
    bg.rotate(rand(0, Math.PI * 2));
    const k = straw ? 1 : 0.55, deep = rand(0.12, 0.34);
    for (const [y, w, l] of [[-8, 6.5, 10], [8, 5, 6]] as const) {
      bg.fillStyle = `rgba(235,235,235,${deep * 0.5})`; // the rim it pushed up
      bg.beginPath();
      bg.ellipse(0, y * k, (w + 2) * k, (l + 2) * k, 0, 0, Math.PI * 2);
      bg.fill();
      bg.fillStyle = `rgba(20,20,20,${deep * 1.6})`;
      bg.beginPath();
      bg.ellipse(0, y * k, w * k, l * k, 0, 0, Math.PI * 2);
      bg.fill();
    }
    bg.restore();
  }
  const prep = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  // Clods and lumps from noise, under the painted prints and grit. Hollows are darker, damper and smoother.
  const map = prep(c, true), rough = prep(r, false), h = heightsOf(prep(b, false));
  const lumps = fractal(512, 6, 6), cracks = fractal(512, 10, 4, true), tint = fractal(512, 3, 4);
  const cd = g.getImageData(0, 0, 512, 512), rd = rg.getImageData(0, 0, 512, 512);
  for (let i = 0; i < h.length; i++) {
    h[i] = h[i] * 0.45 + lumps[i] * 0.75 - Math.max(0, cracks[i] - 0.72) * 0.7;
    const low = Math.min(1, Math.max(0, 1.15 - h[i] * 1.7)), shade = (1.12 - 0.5 * low) * (0.84 + 0.32 * tint[i]);
    for (let k = 0; k < 3; k++) {
      cd.data[i * 4 + k] *= shade * (1 + (1 - k) * 0.07 * (tint[i] - 0.5));
      rd.data[i * 4 + k] *= 1.05 - 0.4 * low;
    }
  }
  g.putImageData(cd, 0, 0);
  rg.putImageData(rd, 0, 0);
  return { map, rough, relief: (steep: number, repeat: number) => {
    for (const t of [map, rough]) t.repeat.set(repeat, repeat);
    return { map, roughnessMap: rough, roughness: 1, normalMap: normalMap(h, steep, map) };
  } };
}

export interface Arena {
  sun: THREE.DirectionalLight;
  crowd: Crowd;
  puddles: Puddles;
  /** Every fire there can be, for the glow in the haze: ones not lit are far under the ground. */
  fires: THREE.Vector3[];
  /** Those burning now. */
  burning: THREE.Vector3[];
  /** Turn the place into another. */
  show(look: MapLook): void;
  /** The player's gate, then the challenger's. */
  gates: [Gate, Gate];
  /** How far inside the player's pen the camera is, 0 to 1. */
  readonly indoor: { value: number };
  update(dt: number, camera: THREE.Vector3): void;
}

/** Where the player waits before a fight: in the pen behind the south gate. */
export const WAITING_Z = 15.4;

/** Builds the scenery, lighting and crowd. */
export function buildArena(scene: THREE.Scene, renderer: THREE.WebGLRenderer): Arena {
  let look = MAPS[0];
  const paintSky = buildSky(renderer, scene), fog = (scene.fog = new THREE.Fog(HAZE));

  const sky = new THREE.HemisphereLight();
  scene.add(sky);
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -SHADOW_SPAN / 2; sc.right = sc.top = SHADOW_SPAN / 2; sc.near = SHADOW_NEAR; sc.far = SHADOW_FAR;
  // Enough normal bias that low-poly faces don't self-shadow into stripes.
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.035;
  sun.position.set(6, 11, 4);
  scene.add(sun, sun.target);

  // Ground: bleak muddy turf outside + churned earth & trampled straw inside the fighting pit.
  const earths = {
    mud: () => [groundTextures('#444933', 9000), groundTextures('#5d4e3b', 12000, true)],
    snow: () => [groundTextures('#b9c0c8', 5000, false, SNOW), groundTextures('#a9adb2', 11000, true, SNOW)],
    sand: () => [groundTextures('#8d6f48', 9000, false, SAND), groundTextures('#93744b', 12000, false, SAND)],
  };
  const laid = new Map<string, THREE.MeshStandardMaterialParameters[]>();
  /** What the field and the pit are made of. Painted the first time it is wanted. */
  const earth = (kind: MapLook['earth']) => {
    let e = laid.get(kind);
    if (!e) {
      const [outside, inside] = earths[kind]();
      laid.set(kind, (e = [outside.relief(5, 45), inside.relief(7, 6)]));
    }
    return e;
  };
  const fieldMat = new THREE.MeshStandardMaterial(earth('mud')[0]);
  const field = new THREE.Mesh(
    new THREE.RingGeometry(ARENA_R, 160, 72, 1).rotateX(-Math.PI / 2), // nothing under the pit: it would be shaded, then covered
    fieldMat,
  );
  field.receiveShadow = true;
  field.renderOrder = 2; // after everything standing on it, so hidden ground is never shaded
  scene.add(field);
  const floorMat = new THREE.MeshStandardMaterial(earth('mud')[1]);
  const puddles = new Puddles(ARENA_R + 0.4);
  puddles.apply(floorMat);
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(ARENA_R + 0.4, 72).rotateX(-Math.PI / 2),
    floorMat,
  );
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  floor.renderOrder = 1;
  scene.add(floor);
  // The ring: rough posts with split rails pegged between them, open at the two gates.
  const timber = new Timber();
  const posts = 52, ringR = ARENA_R + 0.35;
  const at = (i: number) => [Math.cos((i / posts) * Math.PI * 2) * ringR, Math.sin((i / posts) * Math.PI * 2) * ringR];
  const inGate = (x: number) => Math.abs(x) < 1.45;
  for (let i = 0; i < posts; i++) {
    const [x, z] = at(i), [x2, z2] = at(i + 1);
    if (!inGate(x)) timber.beam([x, -0.1, z], [x + rand(-0.05, 0.05), rand(1.2, 1.5), z + rand(-0.05, 0.05)], rand(0.13, 0.19), undefined, { taper: rand(0.72, 0.95) });
    if (inGate(x) || inGate(x2)) continue;
    for (const y of [0.32, 0.72, 1.1]) {
      if (y < 0.5 && Math.random() < 0.25) continue;
      const k = 0.991; // on the inner face of the posts
      timber.beam([x * k, y + rand(-0.06, 0.06), z * k], [x2 * k, y + rand(-0.06, 0.06), z2 * k], rand(0.12, 0.2), 0.05);
    }
  }
  const banners = Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    return { x: Math.cos(a) * (ARENA_R + 1.15), z: Math.sin(a) * (ARENA_R + 1.15) };
  });
  for (const { x, z } of banners) {
    const l = Math.hypot(x, z), tx = (-z / l) * 0.55, tz = (x / l) * 0.55;
    timber.beam([x, 0, z], [x + rand(-0.06, 0.06), 4.75, z + rand(-0.06, 0.06)], 0.12, undefined, { taper: 0.75 });
    timber.beam([x * 0.988 - tx, 4.45, z * 0.988 - tz], [x * 0.988 + tx, 4.47, z * 0.988 + tz], 0.05);
  }
  const wind = buildBanners(scene, banners, 4.42);

  // A pen and a lift gate at either end.
  const penTex = groundTextures('#40352a', 9000, true);
  const penFloor = new THREE.MeshStandardMaterial(penTex.relief(6, 4));
  const gz = ARENA_R + 0.4;
  const south = buildPen(scene, gz, penFloor, true), north = buildPen(scene, -gz, penFloor, false);
  const always = [...south.fires, ...north.fires], flames = new Flames(scene, always);
  // Fire baskets on posts round the ring, only for the night.
  const watch = new THREE.Group(), iron = new THREE.MeshStandardMaterial({ color: 0x2c2a28, roughness: 0.7, metalness: 0.6 });
  const beacons: Fire[] = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5].map((k) => {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6 + 0.3, x = Math.cos(a) * (ARENA_R + 0.75), z = Math.sin(a) * (ARENA_R + 0.75);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.5, 7).translate(x, 1.25, z), iron), bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.13, 0.24, 10, 1, true).translate(x, 2.58, z), iron);
    iron.side = THREE.DoubleSide;
    pole.castShadow = bowl.castShadow = true;
    watch.add(pole, bowl);
    return { at: new THREE.Vector3(x, 2.6, z), size: 0.62 };
  });
  const blaze = new Flames(watch, beacons);
  scene.add(watch);
  const fires = [...always, ...beacons].map((f) => f.at.clone()), burning: THREE.Vector3[] = [];
  const torches = [1, -1].map((d) => {
    const l = new THREE.PointLight(0xff9448, 3.8, 11, 1.6);
    l.position.set(0, 2, d * (gz - 0.9));
    scene.add(l);
    return l;
  });

  // Stands, filled with spectators built from the fighters' own character models.
  const spots: { p: THREE.Vector3; front: boolean }[] = [];
  for (let s = 0; s < 4; s++) {
    const a = (s / 4) * Math.PI * 2 + Math.PI / 4;
    for (let k = 0; k < 3; k++) {
      const r = ARENA_R + 3 + k * 1.3;
      const h = 0.7 * (k + 1);
      const block = new THREE.Object3D(), long = 4 + k * 0.6;
      block.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      block.lookAt(0, h / 2, 0);
      block.updateMatrix();
      timber.base.copy(block.matrix);
      for (let j = 0; j < 4; j++) timber.beam([-long, h / 2 - 0.03, -0.5 + j * 0.33], [long, h / 2 - 0.03, -0.5 + j * 0.33], 0.05, 0.3);
      for (let y = -h / 2 + 0.12; y < h / 2 - 0.05; y += 0.24) timber.beam([-long, y, 0.62], [long, y, 0.62], 0.21, 0.04, { shade: 0.75 });
      for (let x = -long + 0.1; x <= long; x += 1.55) timber.beam([x, -h / 2, 0.68], [x, h / 2 + 0.02, 0.68], 0.12, 0.09, { shade: 0.8 });
      const tangent = new THREE.Vector3(1, 0, 0).applyQuaternion(block.quaternion);
      for (let x = -3.7 - k * 0.5; x <= 3.7 + k * 0.5; x += 0.55) {
        if (Math.random() < 0.13) continue;
        const p = block.position.clone().addScaledVector(tangent, x + rand(-0.08, 0.08));
        p.y = h;
        spots.push({ p, front: false });
      }
    }
  }
  timber.base.identity();
  scene.add(timber.build());
  // More of them on foot, pressed up against the rails.
  for (const [row, gap, full] of [[0, 0.052, 0.78], [1, 0.058, 0.5]]) for (let a = 0; a < Math.PI * 2; a += gap) {
    const b = a + rand(-0.008, 0.008), r = ringR + 0.46 + row * rand(0.6, 0.95), x = Math.cos(b) * r, z = Math.sin(b) * r;
    if (Math.abs(x) < 4.9 || Math.random() > full || banners.some((p) => Math.hypot(p.x - x, p.z - z) < 0.36)) continue;
    spots.push({ p: new THREE.Vector3(x, 0, z), front: !row });
  }
  const crowd = new Crowd(scene, spots);
  const land = new THREE.Group(), lamps = buildVillage(land), stone = buildAmphitheatre();
  scene.add(land, stone.group);

  // Distant bleak hills.
  const hillMat = snowy(new THREE.MeshStandardMaterial({ color: 0x454c3e, roughness: 1, flatShading: true }));
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rand(-0.15, 0.15);
    const r = rand(70, 110);
    const hill = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(14, 28), 1), hillMat);
    hill.position.set(Math.cos(a) * r, -4, Math.sin(a) * r);
    hill.scale.y = rand(0.3, 0.5);
    land.add(hill);
  }
  // Lights, and everything solid enough to cast a shadow, also show in puddles.
  scene.traverse((o) => { if (o.castShadow || (o as THREE.Light).isLight) o.layers.enable(SIMPLE_LAYER); });
  sun.shadow.camera.layers.set(SIMPLE_LAYER);

  const indoor = { value: 0 }, eyes = new EyeAdaptation(), warm = new THREE.Color(0xff9448), hearth = new THREE.Color(0xffb27c), day = new THREE.Color(0xc4d2e2);
  let time = 0;
  const show = (next: MapLook) => {
    look = next;
    paintSky(look);
    fog.color.copy(HAZE);
    [fog.near, fog.far] = look.fog;
    sun.color.set(look.sun);
    sun.intensity = look.sunPower;
    sky.color.set(look.above);
    sky.groundColor.set(look.below);
    AIR.beams.value.set(...look.beams);
    AIR.fireGlow.value = look.fireGlow;
    const [outside, inside] = earth(look.earth);
    fieldMat.setValues(outside);
    floorMat.setValues(inside);
    puddles.full.value = look.puddles;
    puddles.calm.value.set(...look.sky.pale).multiplyScalar(0.67);
    setSnow(look.snow);
    lamps.emissiveIntensity = look.lamps * 1.6;
    watch.visible = !!look.lamps;
    land.visible = !look.stone;
    stone.group.visible = look.stone;
    fires.forEach((p, i) => { if (i >= always.length) p.y = look.lamps ? beacons[i - always.length].at.y : -500; });
    burning.length = 0;
    burning.push(...fires.slice(0, look.lamps ? undefined : always.length));
  };
  show(look);
  return {
    sun, crowd, puddles, fires, burning, show, indoor, gates: [south.gate, north.gate],
    update(dt, camera) {
      time += dt;
      wind.value = time;
      flames.update(dt);
      blaze.update(dt);
      if (look.stone) stone.update(dt, crowd.energy);
      const k = Math.abs(camera.x) < 4 ? THREE.MathUtils.smoothstep(camera.z, gz - 0.2, gz + 1.2) : 0;
      indoor.value = k;
      scene.environmentIntensity = lerp(look.ambient, 0.13, k);
      sky.intensity = lerp(look.skyPower, 0.05, k);
      renderer.toneMappingExposure = lerp(look.exposure, 1.05, k) * eyes.update(k, dt);
      // Two lights do for four places: indoors they become the pen's fire and the daylight at its gate.
      const inside = k > 0.5, [a, b] = torches;
      // By night they stand for all the fires round the ring.
      const [high, far] = look.lamps ? [4.2, 6.2] : [2, gz - 0.9];
      a.position.set(inside ? -1.75 : 0, inside ? 1.45 : high, inside ? gz + 4.9 : far);
      a.color.copy(inside ? hearth : warm);
      a.distance = b.distance = inside ? 11 : look.torchReach;
      a.intensity = (inside ? 6.5 : look.torch) * flicker(time);
      b.position.set(inside ? 0.9 : 0, inside ? 2.3 : high, inside ? gz + 0.7 : -far);
      b.color.copy(inside ? day : warm);
      b.intensity = inside ? 5.5 * look.daylight : look.torch * flicker(time + 40);
    },
  };
}
