import { CanvasTexture, LinearFilter, NoColorSpace, RepeatWrapping } from 'three';

// Generated once. This is a screen-space brush field, never a mesh/UV texture.
// The four channels contain independently seeded, overlapping dry-brush marks.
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

    for (let stroke = 0; stroke < 5600; stroke++) {
      const x = random() * size;
      const y = random() * size;
      const width = 3 + random() * (channel === 1 ? 11 : 6);
      const length = 14 + random() * (channel === 1 ? 48 : 30);
      const angle = angles[channel] + (random() - 0.5) * 0.55;
      const value = Math.floor(45 + random() * 165);
      const color = `rgb(${value} ${value} ${value})`;

      // Wrap the dabs at the atlas edges so the screen field tiles seamlessly.
      for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
        if (x + dx < -length || x + dx > size + length || y + dy < -length || y + dy > size + length) continue;
        brush.save();
        brush.translate(x + dx, y + dy);
        brush.rotate(angle);
        brush.globalAlpha = 0.35 + (stroke % 5) * 0.1;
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
        brush.globalAlpha = 0.13;
        brush.strokeStyle = value > 128 ? '#fff' : '#161616';
        brush.lineWidth = 0.55;
        for (let bristle = -1; bristle <= 1; bristle++) {
          brush.beginPath();
          brush.moveTo(bristle * width * 0.22, -length * 0.45);
          brush.lineTo(bristle * width * 0.24 + 0.5, length * 0.42);
          brush.stroke();
        }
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
