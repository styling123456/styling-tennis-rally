import * as T from 'three';
import { COURT } from '../shared/court.js';
import { Batch, canvasMap } from './mesh-kit.js';

const VENUES = {
  hard: {
    court: '#2463a7',
    outside: '#164476',
    lane: '#306fb3',
    seat: '#23538a',
    wall: '#102947',
    low: '#324766',
    sky: '#071329',
    ground: '#1d3855',
    trim: '#d9ef5c',
  },
  grass: {
    court: '#558359',
    outside: '#3b6551',
    lane: '#608e62',
    seat: '#355e57',
    wall: '#1a3934',
    low: '#a7cabe',
    sky: '#3b6881',
    ground: '#304c42',
    trim: '#ebe3ab',
  },
  clay: {
    court: '#cd7755',
    outside: '#aa5b40',
    lane: '#ce7b59',
    seat: '#42716a',
    wall: '#264c45',
    low: '#e0bb9c',
    sky: '#6e90ad',
    ground: '#655344',
    trim: '#ffeab9',
  },
  desert: {
    court: '#cc9a55',
    outside: '#a87947',
    lane: '#d8aa67',
    seat: '#82654f',
    wall: '#513c39',
    low: '#ebb98f',
    sky: '#824e73',
    ground: '#9f7148',
    trim: '#ffdc76',
  },
  coast: {
    court: '#2796a8',
    outside: '#206c88',
    lane: '#359fae',
    seat: '#32758d',
    wall: '#184c62',
    low: '#f5c2a1',
    sky: '#759cc6',
    ground: '#c1a983',
    trim: '#ffe092',
  },
  moon: {
    court: '#657489',
    outside: '#414d64',
    lane: '#708198',
    seat: '#455773',
    wall: '#29344b',
    low: '#1e2a4b',
    sky: '#050817',
    ground: '#494b57',
    trim: '#99ebdc',
  },
};

function noise(seed) {
  let n = seed;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}

function plaque(map, w, h, x, y, z, yaw, parent) {
  const mat = new T.MeshBasicMaterial({ map, toneMapped: false });
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat);
  mesh.position.set(x, y, z);
  mesh.rotation.y = yaw;
  parent.add(mesh);
  return mesh;
}

function branding(palette) {
  return canvasMap(1024, 138, (ctx, w, h) => {
    ctx.fillStyle = palette.wall;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = palette.trim;
    ctx.fillRect(0, 0, w, 4);
    ctx.save();
    ctx.translate(100, 70);
    ctx.transform(1, 0, -0.25, 1, 0, 0);
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(i * 16 - 28, -17, 9, 34);
    }
    ctx.restore();
    ctx.fillStyle = '#f1f4ed';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic bold 60px Arial, sans-serif';
    ctx.fillText('Styling Game', 168, 73);
    ctx.strokeStyle = '#8698a5';
    ctx.lineWidth = 2;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(840 + i * 15, 94);
      ctx.lineTo(875 + i * 15, 44);
      ctx.stroke();
    }
  });
}

function scoreboard(parent, far, palette) {
  const map = canvasMap(768, 266, () => {});
  const yaw = far < 0 ? 0 : Math.PI;
  const panel = plaque(map, 6.2, 2.16, 0, 3.57, far * 18.54, yaw, parent);
  panel.name = 'Styling Game · 实时记分牌';
  const ctx = map.image.getContext('2d');
  let last = '';
  function update(state) {
    const { score, server } = state;
    const key = JSON.stringify([score.games, score.labels, server, state.round]);
    if (last === key) return;
    last = key;
    ctx.fillStyle = '#101f33';
    ctx.fillRect(0, 0, 768, 266);
    ctx.fillStyle = palette.trim;
    ctx.fillRect(0, 0, 768, 7);
    ctx.fillStyle = '#afc2d4';
    ctx.font = 'bold 23px Arial, sans-serif';
    ctx.fillText('Styling Game', 24, 42);
    ctx.textAlign = 'right';
    ctx.font = '19px sans-serif';
    ctx.fillText('Styling网球回战', 742, 42);
    ctx.fillStyle = '#223750';
    ctx.fillRect(0, 54, 768, 1);
    ctx.font = 'bold 16px sans-serif';
    ctx.fillStyle = '#b5c8d5';
    ctx.fillText('局', 582, 79);
    ctx.fillText('分', 698, 79);
    ctx.textAlign = 'left';
    for (let i = 0; i < 2; i++) {
      const y = 137 + i * 83;
      ctx.fillStyle = i === 0 ? '#1b314c' : '#192c44';
      ctx.fillRect(12, y - 48, 744, 68);
      if (server === i) {
        ctx.fillStyle = palette.trim;
        ctx.beginPath();
        ctx.arc(40, y - 11, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#f4f6ef';
      ctx.font = 'bold 43px sans-serif';
      ctx.fillText(i === 0 ? '五条悟' : '夏油杰', 67, y);
      ctx.font = 'bold 46px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(score.games[i], 573, y);
      ctx.fillStyle = palette.trim;
      ctx.font = String(score.labels[i]).length > 2 ? 'bold 31px sans-serif' : 'bold 46px sans-serif';
      ctx.fillText(score.labels[i], 690, y);
      ctx.textAlign = 'left';
    }
    map.needsUpdate = true;
  }
  return update;
}

function makeSky(scene, v) {
  const sky = new T.Mesh(
    new T.SphereGeometry(170, 32, 18),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new T.Color(v.sky) }, bottom: { value: new T.Color(v.low) } },
      vertexShader: 'varying vec3 p; void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 p;uniform vec3 top;uniform vec3 bottom;
    void main(){float h=clamp(normalize(p).y,0.,1.);gl_FragColor=vec4(mix(bottom,top,smoothstep(-.10,.60,h)),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
    }),
  );
  scene.add(sky);
}

function ground(scene, batch, v, surface) {
  const makeFloor = (w, d, y, color, map = null) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshStandardMaterial({ color, map, roughness: 1 }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    scene.add(mesh);
  };
  makeFloor(165, 156, -0.062, v.ground);
  const rnd = noise(87);
  const grain = canvasMap(128, 128, (ctx, w, h) => {
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < image.data.length; i += 4) {
      const val = 239 + Math.floor(rnd() * 17);
      image.data[i] = image.data[i + 1] = image.data[i + 2] = val;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  });
  grain.wrapS = grain.wrapT = T.RepeatWrapping;
  grain.repeat.set(7, 13);
  makeFloor(17.52, 32.4, -0.018, v.outside, grain);
  makeFloor(COURT.doubles * 2, COURT.halfLength * 2, -0.008, v.court, grain);
  for (const sign of [-1, 1]) {
    const width = COURT.doubles - COURT.halfWidth;
    batch.add('box', sign * (COURT.halfWidth + width / 2), -0.006, 0, width, 0.008, COURT.halfLength * 2, v.lane);
  }
  if (surface === 'grass') {
    for (let i = 0; i < 12; i += 2) {
      batch.add(
        'box',
        0,
        -0.001,
        -COURT.halfLength + ((i + 0.5) * COURT.halfLength) / 6,
        2 * COURT.halfWidth,
        0.006,
        COURT.halfLength / 6,
        '#608965',
      );
    }
  }
  const line = '#f7f6e9',
    w = 0.06;
  for (const sign of [-1, 1]) {
    batch.add('box', 0, 0.009, sign * COURT.halfLength, COURT.doubles * 2 + w, 0.012, w, line);
    batch.add('box', 0, 0.009, sign * COURT.serviceLine, COURT.halfWidth * 2, 0.012, w, line);
    for (const x of [COURT.doubles, COURT.halfWidth]) {
      batch.add('box', sign * x, 0.009, 0, w, 0.012, COURT.halfLength * 2, line);
    }
    batch.add('box', 0, 0.009, sign * (COURT.halfLength - 0.09), w, 0.012, 0.18, line);
  }
  batch.add('box', 0, 0.009, 0, w, 0.012, COURT.serviceLine * 2, line);
}

function net(scene, batch) {
  // The tape sags from the posts to the center strap, as does every row of mesh.
  const span = COURT.doubles + 0.74,
    top = (x) => COURT.netHeight + 0.155 * (x / span) ** 2;
  const ys = [],
    sub = 104,
    rows = 10;
  for (let i = 0; i <= sub; i++) {
    const x = -span + (i * 2 * span) / sub,
      h = top(x);
    ys.push(x, 0.058, 0, x, h, 0);
    if (i === sub) continue;
    const nx = -span + ((i + 1) * 2 * span) / sub,
      nh = top(nx);
    for (let row = 0; row <= rows; row++)
      ys.push(x, 0.058 + ((h - 0.058) * row) / rows, 0, nx, 0.058 + ((nh - 0.058) * row) / rows, 0);
    if (i % 4 === 0) {
      const ex = -span + ((i + 4) * 2 * span) / sub;
      batch.bar([x, h, 0], [ex, top(ex), 0], 0.024, '#f1f2ed');
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(ys, 3));
  const mesh = new T.LineSegments(g, new T.LineBasicMaterial({ color: '#17263b', transparent: true, opacity: 0.63 }));
  scene.add(mesh);
  batch.add('box', 0, top(0) / 2, 0, 0.036, top(0), 0.041, '#e7eeed');
  for (const s of [-1, 1]) {
    batch.add('post', s * span, 0.57, 0, 0.082, 1.14, 0.082, '#12354c');
    batch.add('post', s * span, 1.08, 0, 0.086, 0.042, 0.086, '#d2e0de');
    batch.add('box', s * (span + 0.09), 0.75, 0.08, 0.13, 0.15, 0.1, '#94a8ac');
  }
}

function spectator(batch, x, y, z, angle, rnd) {
  const variation = rnd();
  const accent = variation > 0.75 ? '#be514a' : variation > 0.32 ? '#9b424d' : '#a84552';
  const tint = variation > 0.65 ? '#233958' : variation > 0.16 ? '#27334d' : '#343c56';
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const add = (shape, dx, dy, dz, sx, sy, sz, col, rz = 0) => {
    batch.add(shape, x + dx * c + dz * s, y + dy, z - dx * s + dz * c, sx, sy, sz, col, 0, angle, rz);
  };
  add('box', 0, 0.37, 0, 0.42, 0.43, 0.27, tint);
  add('lowBall', 0, 0.59, 0, 0.23, 0.12, 0.16, accent);
  add('lowBall', 0, 0.77, 0.01, 0.146, 0.173, 0.132, '#c58d79');
  add('lowBall', 0, 0.865, -0.012, 0.155, 0.115, 0.145, '#ca827f');
  for (let j = -1; j <= 1; j++)
    add('cone', j * 0.086, 0.952, -0.022, 0.086, 0.155, 0.092, j === 0 ? '#e89d91' : '#d58b86', -j * 0.3);
  for (const sign of [-1, 1]) {
    add('box', sign * 0.06, 0.795, 0.125, 0.051, 0.015, 0.011, '#53424b', sign * 0.09);
    add('lowBall', sign * 0.143, 0.76, 0.008, 0.023, 0.03, 0.024, '#d09b84');
    add('cone', sign * 0.09, 0.875, 0.08, 0.063, 0.09, 0.06, '#cf8683', sign * 0.3);
  }
  add('box', -0.098, 0.56, 0.117, 0.138, 0.084, 0.053, accent, -0.2);
  add('box', 0.064, 0.52, 0.141, 0.047, 0.101, 0.024, accent, 0.12);
  add('box', -0.248, 0.39, 0.035, 0.105, 0.31, 0.127, tint, -0.15);
  add('box', 0.248, 0.39, 0.035, 0.105, 0.31, 0.127, tint, 0.15);
  add('box', 0, 0.16, 0.125, 0.33, 0.16, 0.27, tint);
}

function flood(batch, glow, x, z) {
  const sign = Math.sign(z);
  const bottom = 2.0,
    top = 9.0;
  for (const dx of [-0.19, 0.19]) batch.bar([x + dx, bottom, z], [x + dx, top, z], 0.055, '#8c9daf');
  for (let j = 0; j < 6; j++) batch.bar([x - 0.19, bottom + j * 1.1, z], [x + 0.19, bottom + (j + 1) * 1.1, z], 0.031, '#69859a');
  batch.add('box', x, top, z, 2.66, 0.78, 0.25, '#496174');
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 2; j++)
      glow.add('box', x + (i - 2) * 0.49, top + (j - 0.5) * 0.33, z - sign * 0.15, 0.39, 0.235, 0.035, '#fff4cc');
}

function lampHaze(scene, x, z, map) {
  const sprite = new T.Sprite(
    new T.SpriteMaterial({
      map,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      opacity: 0.72,
      toneMapped: false,
    }),
  );
  sprite.position.set(x, 9, z - Math.sign(z) * 0.22);
  sprite.scale.set(5.8, 3.25, 1);
  scene.add(sprite);
}

function stadiumShell(scene, shapes, v, far, rnd) {
  const batch = new Batch(shapes),
    glow = new Batch(shapes);
  const featured = new Batch(shapes),
    featureSeats = [];
  const ad = branding(v);
  const signMat = new T.MeshBasicMaterial({ map: ad, toneMapped: false });
  const panel = new T.PlaneGeometry(1, 1);
  const billboard = (x, y, z, w, h, yaw) => {
    const m = new T.Mesh(panel, signMat);
    m.position.set(x, y, z);
    m.scale.set(w, h, 1);
    m.rotation.y = yaw;
    scene.add(m);
  };
  const aisle = '#60778b',
    baseSeat = v.seat;
  const seat2 = new T.Color(baseSeat).lerp(new T.Color('#adc9d4'), 0.15);
  const steel = '#90a1ab',
    glass = '#3e5d70',
    deck = '#35485a',
    roof = '#263952';
  const faces = (x, z) => Math.atan2(-x, -z);
  for (const sx of [-1, 1]) {
    batch.add('box', sx * 8.83, 0.53, 0, 0.31, 1.1, 33.26, v.wall);
    for (let j = -2; j <= 2; j++) billboard(sx * 8.663, 0.54, j * 6.45, 6.02, 0.81, (-sx * Math.PI) / 2);
    // Terraces step up behind the professional courtside advertising wall.
    const sideRows = 6;
    for (let i = 0; i < sideRows; i++) {
      const x = sx * (9.03 + i * 0.85),
        y = 0.58 + i * 0.5;
      batch.add('box', x, (y - 0.05) / 2, 0, 0.91, y + 0.05, 33.7, deck);
      batch.add('box', x - sx * 0.4, y - 0.03, 0, 0.075, 0.12, 33.6, aisle);
      for (let j = -17; j <= 17; j++) {
        const z = j * 0.93;
        if (j % 9 === 0) continue;
        const c = rnd() > 0.28 ? baseSeat : seat2;
        batch.add('box', x, y + 0.13, z, 0.56, 0.11, 0.54, c);
        batch.add('box', x + sx * 0.225, y + 0.36, z, 0.12, 0.41, 0.52, c);
        if (rnd() < 0.17) continue;
        const angle = faces(sx, 0) + (rnd() - 0.5) * 0.32;
        const isFeature = i < 2;
        spectator(isFeature ? featured : batch, x, y + 0.16, z, angle, rnd);
        if (isFeature) featureSeats.push({ x, y: y + 0.12, z, angle });
      }
    }
    for (const j of [-13, -5, 5, 13]) {
      batch.add('box', sx * 13.59, 3.6, j, 0.1, 1.15, 0.09, steel);
      batch.bar([sx * 13.58, 4.13, j - 2], [sx * 13.58, 4.13, j + 2], 0.041, steel);
    }
    batch.add('box', sx * 13.67, 3.6, 0, 0.18, 0.54, 33.7, glass);
    batch.add('box', sx * 13.7, 3.95, 0, 0.23, 0.1, 33.7, '#bed1db');
    for (let j = -2; j <= 2; j++) {
      const z = j * 7.4;
      batch.add('box', sx * 14.01, 4.52, z, 0.19, 2.8, 0.2, roof);
      batch.bar([sx * 14, 5.55, z], [sx * 12.35, 6.08, z], 0.08, steel);
      batch.bar([sx * 14.0, 4.75, z], [sx * 13.2, 5.77, z], 0.055, steel);
    }
    batch.add('box', sx * 13.8, 6.02, 0, 2.9, 0.17, 34.5, roof, 0, 0, -sx * 0.09);
    glow.add('box', sx * 12.38, 6.03, 0, 0.06, 0.06, 34.4, '#adc8ca');
    for (let z = -16.5; z < 16.6; z += 1.65) {
      batch.bar([sx * 12.55, 5.73, z], [sx * 12.55, 6.02, z + 0.82], 0.029, steel);
      batch.bar([sx * 12.55, 6.02, z + 0.82], [sx * 12.55, 5.73, z + 1.65], 0.029, steel);
    }
    batch.bar([sx * 12.55, 5.73, -16.8], [sx * 12.55, 5.73, 16.9], 0.04, steel);
  }
  const yaw = far < 0 ? 0 : Math.PI;
  batch.add('box', 0, 0.55, far * 16.58, 17.87, 1.14, 0.32, v.wall);
  for (let i = -1; i <= 1; i++) billboard(i * 5.86, 0.56, far * 16.396, 5.57, 0.86, yaw);
  for (let i = 0; i < 6; i++) {
    const z = far * (17.05 + i * 0.84),
      y = 0.6 + i * 0.49;
    batch.add('box', 0, (y - 0.05) / 2, z, 27.6, y + 0.04, 0.86, deck);
    batch.add('box', 0, y - 0.035, z - far * 0.4, 27.6, 0.12, 0.07, aisle);
    for (let j = -14; j <= 14; j++) {
      if (j % 7 === 0) continue;
      const x = j * 0.89,
        c = rnd() > 0.24 ? baseSeat : seat2;
      batch.add('box', x, y + 0.13, z, 0.53, 0.11, 0.55, c);
      batch.add('box', x, y + 0.35, z + far * 0.2, 0.51, 0.43, 0.12, c);
      if (rnd() > 0.18) spectator(batch, x, y + 0.16, z, yaw + (rnd() - 0.5) * 0.37, rnd);
    }
  }
  batch.add('box', 0, 3.32, far * 21.97, 28.2, 0.67, 0.24, glass);
  for (const x of [-9, -3, 3, 9]) {
    batch.add('box', x, 4.5, far * 22.0, 0.17, 2.65, 0.17, steel);
    batch.bar([x, 5.52, far * 22.0], [x, 5.94, far * 20.1], 0.075, steel);
  }
  batch.add('box', 0, 5.88, far * 21.69, 28.7, 0.19, 3.4, roof, far * 0.05);
  glow.add('box', 0, 5.92, far * 20.02, 28.7, 0.06, 0.07, '#bed6db');
  batch.bar([-14.3, 5.54, far * 20.13], [14.3, 5.54, far * 20.13], 0.042, steel);
  for (let x = -13.8; x < 13.8; x += 1.45) {
    batch.bar([x, 5.54, far * 20.13], [x + 0.725, 5.85, far * 20.13], 0.032, steel);
    batch.bar([x + 0.725, 5.85, far * 20.13], [x + 1.45, 5.54, far * 20.13], 0.032, steel);
  }
  batch.add('box', 0, 3.57, far * 18.76, 6.44, 2.35, 0.37, '#102237');
  for (const x of [-2.43, 2.43]) batch.add('post', x, 1.98, far * 18.7, 0.095, 2.15, 0.095, steel);
  const updateScore = scoreboard(scene, far, v);
  const lampMap = canvasMap(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,247,211,.90)');
    g.addColorStop(0.22, 'rgba(247,242,211,.47)');
    g.addColorStop(0.5, 'rgba(165,207,226,.14)');
    g.addColorStop(1, 'rgba(131,187,231,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  for (const x of [-14.2, 14.2]) {
    flood(batch, glow, x, far * 19.95);
    lampHaze(scene, x, far * 19.95, lampMap);
  }

  // Players' benches, sideline equipment, and umpire's chair.
  for (const s of [-1, 1]) {
    const x = s * 7.95,
      z = s * 3.15;
    batch.add('box', x, 0.46, z, 0.72, 0.15, 2.45, '#abc0c7');
    batch.add('box', x + s * 0.27, 0.72, z, 0.12, 0.48, 2.4, '#768e9e');
    for (const dz of [-0.85, 0.85]) batch.add('box', x, 0.22, z + dz, 0.56, 0.45, 0.09, steel);
    batch.add('box', x, 0.31, z + 1.58, 0.51, 0.62, 0.54, '#25455a');
    batch.add('box', x, 0.65, z + 1.58, 0.54, 0.13, 0.58, '#e6eaeb');
  }
  const cx = -7.25;
  for (const z of [-0.35, 0.35]) {
    batch.bar([cx - 0.42, 0, z], [cx + 0.03, 1.73, z], 0.037, steel);
    batch.bar([cx + 0.66, 0, z], [cx + 0.14, 1.75, z], 0.037, steel);
  }
  for (let i = 1; i <= 5; i++)
    batch.bar([cx - 0.42 + i * 0.075, i * 0.285, -0.34], [cx - 0.42 + i * 0.075, i * 0.285, 0.34], 0.035, steel);
  batch.add('box', cx + 0.1, 1.67, 0, 0.62, 0.122, 0.78, v.seat);
  batch.add('box', cx - 0.15, 1.95, 0, 0.1, 0.62, 0.71, v.seat);
  const material = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  batch.finish(scene, material);
  glow.finish(scene, new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  const featureGroup = new T.Group();
  scene.add(featureGroup);
  featured.finish(featureGroup, material);
  return { updateScore, featureGroup, featureSeats };
}

function surroundings(scene, shapes, surface, far, rnd) {
  const b = new Batch(shapes),
    windows = new Batch(shapes);
  if (surface === 'hard' || surface === 'grass' || surface === 'clay') {
    for (let i = 0; i < 31; i++) {
      const x = (i - 15) * 2.95 + (rnd() - 0.5) * 1.1,
        h = 2.6 + rnd() * 5.9,
        z = far * (40 + rnd() * 10),
        w = 1.5 + rnd() * 2.15;
      b.add('box', x, h / 2, z, w, h, 2.2, rnd() > 0.5 ? '#263a51' : '#374a63');
      b.add('box', x, h + 0.05, z, w * 1.04, 0.14, 2.24, '#4a5c70');
      if (i % 3 === 0) b.add('box', x + w * 0.13, h + 0.22, z, w * 0.52, 0.52, 1.2, '#2b3b50');
      if (i % 7 === 0) b.bar([x, h, z], [x, h + 1.6, z], 0.038, '#536376');
      if (surface !== 'hard') continue;
      for (let y = 1.05; y < h - 0.36; y += 0.58)
        for (let dx = -w * 0.34; dx < w * 0.42; dx += 0.54) {
          if (rnd() < 0.42) continue;
          windows.add('box', x + dx, y, z - far * 1.11, 0.23, 0.13, 0.023, rnd() > 0.76 ? '#c3ae85' : '#7b9cb5');
        }
    }
  }
  if (surface === 'desert') {
    for (let i = 0; i < 17; i++) {
      const x = (i - 8) * 5,
        h = 2 + rnd() * 7;
      b.add('lowBall', x, 0, far * (30 + rnd() * 13), 6 + rnd() * 8, h, 6 + rnd() * 6, rnd() > 0.5 ? '#ad7859' : '#bd8b62');
    }
  }
  if (surface === 'coast' || surface === 'desert') {
    for (const sign of [-1, 1])
      for (let j = 0; j < 3; j++) {
        const x = sign * (15.2 + j * 3.6),
          z = far * (12 + j * 2.3),
          h = 5.9 + rnd() * 2.0;
        b.bar([x, 0, z], [x + sign * 0.6, h, z], 0.16, '#7f634d');
        for (let k = 0; k < 7; k++) {
          const a = (k * Math.PI * 2) / 7 + 0.3;
          const tx = x + sign * 0.6 + Math.cos(a) * 1.14,
            tz = z + Math.sin(a) * 1.14;
          b.add('lowBall', tx, h + 0.16, tz, 1.57, 0.15, 0.39, k % 2 ? '#3d705e' : '#537f64', 0.02, -a, ((k % 2) - 0.5) * 0.18);
        }
      }
    if (surface === 'coast') b.add('box', 0, -0.02, far * 40, 124, 0.03, 33, '#599ca8');
  }
  if (surface === 'moon') {
    for (let i = 0; i < 39; i++) {
      const x = (rnd() - 0.5) * 78,
        z = far * (24 + rnd() * 26),
        h = 0.6 + rnd() * 3.1;
      b.add('lowBall', x, 0, z, h * (1 + rnd()), h, h * (1 + rnd()), rnd() > 0.5 ? '#707485' : '#545b70');
    }
    const earthMap = canvasMap(384, 192, (ctx, w, h) => {
      ctx.fillStyle = '#447ea7';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#94a796';
      for (let i = 0; i < 18; i++) {
        const x = rnd() * w,
          y = rnd() * h,
          r = 11 + rnd() * 27;
        ctx.beginPath();
        for (let j = 0; j < 12; j++) {
          const a = (j / 11) * Math.PI * 2,
            d = r * (0.52 + rnd() * 0.48);
          ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.65);
        }
        ctx.fill();
      }
      ctx.strokeStyle = '#dce6dc';
      ctx.globalAlpha = 0.67;
      ctx.lineWidth = 4;
      for (let i = 0; i < 30; i++) {
        let x = rnd() * w,
          y = rnd() * h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(x + 12, y + 5, x + 23, y - 14, x + 40, y - 13);
        ctx.stroke();
      }
    });
    const earth = new T.Mesh(new T.SphereGeometry(4.2, 30, 20), new T.MeshBasicMaterial({ map: earthMap }));
    earth.position.set(-15, 17, far * 51);
    earth.rotation.z = -0.28;
    scene.add(earth);
  }
  if (surface === 'moon' || surface === 'hard') {
    const stars = [];
    for (let i = 0; i < 180; i++) stars.push((rnd() - 0.5) * 175, 9 + rnd() * 46, far * (52 + rnd() * 36));
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(stars, 3));
    scene.add(
      new T.Points(
        geo,
        new T.PointsMaterial({ size: 0.087, color: '#c8dbec', transparent: true, opacity: surface === 'moon' ? 0.77 : 0.39 }),
      ),
    );
  }
  b.finish(scene, new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
  windows.finish(scene, new T.MeshBasicMaterial({ color: 0xffffff }));
}

export function createStadium(scene, shapes, surface, side) {
  const v = VENUES[surface] ?? VENUES.hard,
    far = side === 0 ? -1 : 1,
    rnd = noise(1407);
  scene.background = new T.Color(v.low);
  scene.fog = new T.FogExp2(v.low, surface === 'moon' ? 0.005 : 0.012);
  makeSky(scene, v);
  const b = new Batch(shapes);
  ground(scene, b, v, surface);
  net(scene, b);
  b.finish(scene, new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96 }));
  const stadium = stadiumShell(scene, shapes, v, far, rnd);
  surroundings(scene, shapes, surface, far, rnd);
  const hemi = new T.HemisphereLight(0xe4efff, 0x8796a8, 1.72);
  const key = new T.DirectionalLight(0xffedcf, 2.0);
  key.position.set(-8, 17, far * -7);
  const rim = new T.DirectionalLight(0x9acbff, 1.05);
  rim.position.set(13, 9, far * 13);
  scene.add(hemi, key, rim);
  return stadium;
}
