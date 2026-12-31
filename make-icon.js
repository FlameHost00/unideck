// make-icon.js — создаёт PNG-размеры и ICO из assets/icon-src.png
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const pngToIco = require('png-to-ico');

const SRC = path.join(__dirname, 'assets', 'icon-src.png');
const OUT_DIR = path.join(__dirname, 'assets', 'icon');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

(async () => {
  if (!fs.existsSync(SRC)) {
    console.error('Нет файла', SRC);
    process.exit(1);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const pngPaths = [];
  for (const size of SIZES) {
    const out = path.join(OUT_DIR, `icon-${size}.png`);
    await sharp(SRC)
      .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(out);
    pngPaths.push(out);
    console.log('Создан', out);
  }
  const icoBuf = await pngToIco(pngPaths);
  const icoPath = path.join(OUT_DIR, 'icon.ico');
  fs.writeFileSync(icoPath, icoBuf);
  console.log('Создан', icoPath);
})();