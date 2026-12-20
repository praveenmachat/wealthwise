// Package the browser worker, hardware-specific engines and English data locally.
// The browser picks one engine on the first scan. No OCR CDN is needed.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const packageRoot = name => dirname(require.resolve(name + '/package.json'))
const js = packageRoot('tesseract.js')
const core = packageRoot('tesseract.js-core')
const data = packageRoot('@tesseract.js-data/eng')
const output = fileURLToPath(new URL('../web/ocr/', import.meta.url))
await mkdir(output, { recursive: true })

for (const file of ['tesseract.esm.min.js', 'worker.min.js', 'worker.min.js.LICENSE.txt', 'tesseract.min.js.LICENSE.txt']) {
  await copyFile(join(js, 'dist', file), join(output, file))
}
for (const cpu of ['', '-simd', '-relaxedsimd']) {
  for (const engine of ['', '-lstm']) {
    const file = 'tesseract-core' + cpu + engine + '.wasm.js'
    await copyFile(join(core, file), join(output, file))
  }
}
await copyFile(join(core, 'LICENSE'), join(output, 'LICENSE.txt'))
await copyFile(join(data, '4.0.0_best_int', 'eng.traineddata.gz'), join(output, 'eng.traineddata.gz'))
