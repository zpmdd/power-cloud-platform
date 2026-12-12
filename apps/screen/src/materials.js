import * as T from 'three';

export function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function texture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

function groundMap() {
  const random = seededRandom(910);
  return texture(512, 512, (ctx, w, h) => {
    const grain = ctx.createImageData(w, h);
    for (let i = 0; i < grain.data.length; i += 4) {
      const value = 160 + random() * 95;
      grain.data.set([value, value, value, 255], i);
    }
    ctx.putImageData(grain, 0, 0);
    for (let i = 0; i < 2000; i++) {
      ctx.fillStyle = i % 3 ? '#535b6222' : '#fff2';
      ctx.fillRect(random() * w, random() * h, 1 + random() * 5, 1 + random() * 5);
    }
  });
}

function photovoltaicGlass() {
  const random = seededRandom(124);
  return texture(1024, 256, ctx => {
    ctx.fillStyle = '#9daeba';
    ctx.fillRect(0, 0, 1024, 256);
    // A table has two courses of ten modules with silver rails and cell fingers.
    for (let x = 0; x < 10; x++) {
      for (let y = 0; y < 2; y++) {
        const u = x * 102.4;
        const v = y * 128;
        ctx.fillStyle = '#112340';
        ctx.fillRect(u + 1, v + 1, 100.4, 126);
        for (let i = 0; i < 8; i++) {
          for (let j = 0; j < 10; j++) {
            ctx.fillStyle = `hsl(${214 + random() * 9} 47% ${23 + random() * 6}%)`;
            ctx.fillRect(u + 2 + i * 12.36, v + 2 + j * 12.4, 12, 12);
          }
        }
        ctx.fillStyle = '#a5c9ed55';
        for (let n = 1; n < 8; n++) ctx.fillRect(u + 2 + n * 12.36, v + 2, .8, 124);
        ctx.fillRect(u + 1, v + 63, 100.4, 1);
      }
    }
    const reflection = ctx.createLinearGradient(0, 0, 55, 255);
    reflection.addColorStop(0, '#8cc9ea5c');
    reflection.addColorStop(1, '#08275305');
    ctx.fillStyle = reflection;
    ctx.fillRect(0, 0, 1024, 256);
  });
}

export function makeMaterials() {
  const matte = new T.MeshStandardMaterial({ roughness: .84 });
  const metal = new T.MeshStandardMaterial({ metalness: .34, roughness: .44 });
  const solar = new T.MeshStandardMaterial({
    map: photovoltaicGlass(), metalness: .3, roughness: .28, side: T.DoubleSide
  });
  const glass = new T.MeshStandardMaterial({ color: 0x567587, metalness: .55, roughness: .2 });
  const light = new T.MeshBasicMaterial({ color: 0xffefbf, toneMapped: false });
  const gravel = new T.MeshStandardMaterial({ map: groundMap(), roughness: .96 });
  const grass = gravel.clone();
  grass.map = gravel.map.clone();
  grass.map.repeat.set(26, 26);
  const halo = texture(128, 128, ctx => {
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, '#ffe8abcc');
    gradient.addColorStop(.25, '#ffca7f66');
    gradient.addColorStop(1, '#ffba6200');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  });
  const pool = new T.MeshBasicMaterial({
    map: halo, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false
  });
  // Contact shading under the tables and equipment remains soft at grazing angles.
  const contact = new T.MeshBasicMaterial({
    map: halo, color: 0x000000, opacity: .58, transparent: true, depthWrite: false
  });
  const water = new T.MeshStandardMaterial({ color: 0x3199a1, metalness: .55, roughness: .16 });
  return { matte, metal, solar, glass, light, gravel, grass, pool, contact, water };
}

export function makeSky() {
  const random = seededRandom(711);
  const map = texture(1024, 512, (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#2075c0');
    sky.addColorStop(.41, '#9acbec');
    sky.addColorStop(.495, '#ffe9bf');
    sky.addColorStop(.58, '#657973');
    sky.addColorStop(1, '#394d50');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 42; i++) {
      ctx.fillStyle = '#ffecd844';
      ctx.beginPath();
      ctx.ellipse(random() * w, 135 + random() * 107, random() * 75, 1 + random() * 3, .045, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  map.mapping = T.EquirectangularReflectionMapping;
  return map;
}
