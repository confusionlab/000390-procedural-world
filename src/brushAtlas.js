import { CanvasTexture, LinearFilter, NoColorSpace, RepeatWrapping } from 'three';

const pigmentHash = (x, y, salt) => {
  let value = Math.imul(x ^ salt, 374761393) ^ Math.imul(y, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
};
const pigmentNoise = (x, y, cell, salt) => {
  const ix = Math.floor(x / cell), iy = Math.floor(y / cell);
  let fx = x / cell - ix, fy = y / cell - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = pigmentHash(ix, iy, salt), b = pigmentHash(ix + 1, iy, salt);
  const c = pigmentHash(ix, iy + 1, salt), d = pigmentHash(ix + 1, iy + 1, salt);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
};

function pigmentGrain(x, y, salt = 97) {
  const field = pigmentNoise(x, y, 8, salt) * 0.56
    + pigmentNoise(x, y, 22, salt + 17) * 0.28
    + pigmentNoise(x, y, 58, salt + 31) * 0.08
    + pigmentNoise(x, y * 0.18, 10, salt + 53) * 0.08;
  return Math.max(0.12, Math.min(0.88, 0.5 + (field - 0.5) * 1.8));
}

// Same pigment field as the shadow stamps, without any stamp silhouette.
// Blend opposite noise domains to make a continuous screen-space tile.
export function createPigmentGrainTexture() {
  const size = 512, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d'), pixels = context.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size, fy = y / size;
    const a = pigmentGrain(x, y), b = pigmentGrain(x - size, y);
    const c = pigmentGrain(x, y - size), d = pigmentGrain(x - size, y - size);
    const value = Math.round(((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy) * 255);
    const i = (y * size + x) * 4;
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.name = 'Continuous pigment grain, without stroke shapes';
  return texture;
}

// Generated once. This is a screen-space brush field, never a mesh/UV texture.
// The four channels contain independently seeded, broad paint shapes with quiet interiors.
export function createBrushAtlas() {
  const size = 1024;
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = size;
  const context = atlas.getContext('2d');
  const pixels = context.createImageData(size, size);
  let seed = 390;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let channel = 0; channel < 4; channel++) {
    const layer = document.createElement('canvas');
    layer.width = layer.height = size;
    const brush = layer.getContext('2d');
    brush.fillStyle = '#808080';
    brush.fillRect(0, 0, size, size);
    const angles = [-0.24, 0.36, 1.15, -0.7];

    for (let stroke = 0; stroke < 700; stroke++) {
      const x = random() * size;
      const y = random() * size;
      const width = 20 + random() * (channel === 1 ? 38 : 24);
      const length = 70 + random() * (channel === 1 ? 110 : 80);
      const angle = angles[channel] + (random() - 0.5) * 0.2;
      const value = Math.floor(85 + random() * 85);
      const color = `rgb(${value} ${value} ${value})`;

      // Wrap the dabs at the atlas edges so the screen field tiles seamlessly.
      for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
        if (x + dx < -length || x + dx > size + length || y + dy < -length || y + dy > size + length) continue;
        brush.save();
        brush.translate(x + dx, y + dy);
        brush.rotate(angle);
        brush.globalAlpha = 0.45 + (stroke % 3) * 0.08;
        brush.fillStyle = color;
        brush.beginPath();
        brush.moveTo(-width * 0.5, -length * 0.42);
        brush.lineTo(width * 0.25, -length * 0.54);
        brush.lineTo(width * 0.5, -length * 0.34);
        brush.lineTo(width * 0.43, length * 0.4);
        brush.lineTo(-width * 0.2, length * 0.5);
        brush.lineTo(-width * 0.52, length * 0.25);
        brush.closePath();
        brush.fill();
        brush.restore();
      }
    }
    const data = brush.getImageData(0, 0, size, size).data;
    for (let pixel = 0; pixel < size * size; pixel++) {
      pixels.data[pixel * 4 + channel] = data[pixel * 4];
    }
  }
  context.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(atlas);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.name = 'Four screen-space brush fields';
  return texture;
}

// One loaded flat brush: a continuous paint body with a few broken edge hairs.
// Fine holes across the body made the previous treatment read as dust.
export function createStrokeStamp() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const outline = (inset) => {
    ctx.beginPath();
    ctx.moveTo(37 + inset, 103 + inset);
    ctx.lineTo(72, 91 + inset);
    ctx.lineTo(109, 97 + inset);
    ctx.lineTo(152, 86 + inset);
    ctx.lineTo(186, 95 + inset);
    ctx.lineTo(220 - inset, 101 + inset);
    ctx.bezierCurveTo(226 - inset, 210, 216 - inset, 326, 218 - inset, 420 - inset);
    ctx.lineTo(178, 432 - inset);
    ctx.lineTo(141, 425 - inset);
    ctx.lineTo(103, 435 - inset);
    ctx.lineTo(67, 428 - inset);
    ctx.lineTo(35 + inset, 419 - inset);
    ctx.bezierCurveTo(30 + inset, 310, 40 + inset, 208, 37 + inset, 103 + inset);
    ctx.closePath();
  };
  // Only the perimeter feathers. The center stays a single opaque color mass.
  for (const [inset, alpha] of [[-6, 0.07], [-3, 0.12], [0, 0.3], [3, 0.92]]) {
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    outline(inset);
    ctx.fill();
  }
  for (let i = 0; i < 18; i++) {
    const x = 43 + i * 10;
    const start = 88 + Math.sin(i * 2.3) * 12;
    const end = 432 + Math.sin(i * 1.7) * 10;
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, start);
    ctx.lineTo(x + 1, start + 18);
    ctx.moveTo(x, end - 18);
    ctx.lineTo(x - 1, end);
    ctx.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = NoColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.name = 'Screen-space loaded flat-brush alpha';
  return texture;
}

// Dedicated flat-brush masks inspired by the supplied stroke sheet. The
// loaded interiors stay solid; chipped ends and dry breakup live at the tips.
// Four silhouettes share an atlas and are selected deterministically per mark.
export function createShadowBrushStamp() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  let seed = 813;
  const random = () => { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483647; };
  for (let variant = 0; variant < 4; variant++) {
    ctx.save();
    ctx.translate(variant * 256, 0);
    ctx.beginPath();
    ctx.moveTo(37, 57 + variant * 3);
    ctx.lineTo(76, 56 + variant * 3);
    ctx.lineTo(80, 43 + variant * 2);
    ctx.bezierCurveTo(132, 47, 177, 49, 217, 57);
    ctx.bezierCurveTo(221, 165, 213, 296, 219, 454);
    ctx.lineTo(180, 454);
    ctx.lineTo(177, 467 - variant * 2);
    ctx.bezierCurveTo(125, 461, 77, 471, 35, 459);
    ctx.bezierCurveTo(31, 348, 43, 193, 37, 57 + variant * 3);
    ctx.closePath();
    const pigment = ctx.createLinearGradient(0, 50, 0, 470);
    pigment.addColorStop(0, '#9f9f9f'); pigment.addColorStop(0.5, '#969696'); pigment.addColorStop(1, '#aaaaaa');
    ctx.fillStyle = pigment;
    ctx.fill();
    // Dry pigment breaks near a loaded brush's lift-off, not across its body.
    ctx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 2200; i++) {
      const top = variant === 0 || variant === 2 || (variant === 3 && random() > 0.5);
      const distance = random() * 90;
      const strength = variant === 1 ? 0.3 : 0.8;
      if (random() > (1 - distance / 90) ** 2 * strength) continue;
      const x = 31 + random() * 192;
      const y = top ? 43 + distance : 469 - distance;
      ctx.fillStyle = `rgba(0,0,0,${0.3 + random() * 0.7})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 0.4 + random() * 1.2, 0.5 + random() * 2.0, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Tiny perimeter chips retain a firm silhouette without a blurred halo.
    ctx.fillStyle = '#000';
    for (let i = 0; i < 100; i++) {
      const x = i % 2 ? 34 : 218;
      const y = 65 + random() * 385;
      ctx.beginPath(); ctx.arc(x + (random() - 0.5) * 6, y, 0.5 + random() * 1.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  // Pigment granulation is carried in RGB, not holes in the loaded body.
  // Coherent scales survive coarse rendering; there is no independent white
  // speckle coat. Coordinates are local to each stamp, never the final screen.
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
    const i = (y * canvas.width + x) * 4;
    if (!pixels.data[i + 3]) continue;
    const localX = x % 256, salt = 97 + Math.floor(x / 256) * 131;
    const pigment = pigmentGrain(localX, y, salt);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = Math.round(pigment * 255);
  }
  ctx.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = NoColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.name = 'Flat shadow brush atlas: pigment RGB / dry-brush silhouette alpha';
  return texture;
}
