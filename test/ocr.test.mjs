import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readImage } from '../web/ocr.mjs'

function png(width = 480, height = 320) {
  const view = new DataView(new ArrayBuffer(33))
  view.setUint32(0, 0x89504e47)
  view.setUint32(4, 0x0d0a1a0a)
  view.setUint32(12, 0x49484452)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return new Blob([view], { type: 'image/png' })
}

test('reject unsupported, malformed or oversized images before opening them', async () => {
  await assert.rejects(readImage('https://example.org/image.png'), /Choose a PNG/)
  await assert.rejects(readImage(new Blob(['<svg/>'], { type: 'image/svg+xml' })), /Choose a PNG/)
  await assert.rejects(readImage(new Blob(['<svg/>'], { type: 'image/png' })), /Choose a PNG/)
  await assert.rejects(readImage(new Blob([new Uint8Array(12_000_001)], { type: 'image/jpeg' })), /12 MB/)
  await assert.rejects(readImage(png(5000, 5000)), /24 megapixels/)
  await assert.rejects(readImage(png(0, 0)), /Could not open/)
  const jpeg = new Uint8Array(40)
  jpeg.set([255, 216, 255, 224, 0, 3, 0, 255, 194, 0, 11, 8, 20, 0, 20, 0])
  await assert.rejects(readImage(new Blob([jpeg], { type: 'image/jpeg' })), /24 megapixels/)
  const webp = new Uint8Array(40)
  webp.set(Buffer.from('RIFF    WEBPVP8X'))
  webp.set([0, 20, 0, 0, 20, 0], 24)
  await assert.rejects(readImage(new Blob([webp], { type: 'image/webp' })), /24 megapixels/)
})

test('OCR adapter bounds canvas size, uses a local worker and releases each image', async t => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === './ocr/tesseract.esm.min.js') {
        return { shortCircuit: true, url: 'data:text/javascript,export default globalThis.mockEngine' }
      }
      return next(specifier, context)
    }
  })
  t.after(() => {
    hooks.deregister()
    delete globalThis.document
    delete globalThis.mockEngine
    delete globalThis.createImageBitmap
  })
  const canvas = { getContext: () => ({ fillRect() {}, drawImage() {} }) }
  let closed = 0, stopped = 0, value = 'Total AED 110.50\n'
  globalThis.createImageBitmap = async () => ({ width: 4000, height: 3000, close() { closed++ } })
  globalThis.document = { createElement: () => canvas }
  globalThis.mockEngine = {
    async createWorker(language, mode, options) {
      assert.equal(language, 'eng')
      assert.equal(mode, 1)
      assert.equal(options.workerBlobURL, false)
      assert.equal(options.workerPath, '/ocr/worker.min.js')
      assert.equal(options.corePath, '/ocr')
      assert.equal(options.langPath, '/ocr')
      return {
        async recognize(image) {
          assert.equal(image, canvas)
          assert.equal(image.width * image.height, 3_000_000)
          options.logger({ status: 'recognizing text', progress: 0.5 })
          return { data: { text: value } }
        },
        terminate() { stopped++ }
      }
    }
  }
  const progress = []
  const result = readImage(png(4000, 3000), p => progress.push(p))
  await assert.rejects(readImage(png()), /current image scan/)
  assert.equal(await result, 'Total AED 110.50')
  assert.equal(canvas.width, 0)
  assert.equal(progress[0], 0)
  assert.equal(progress.at(-1), 1)
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b))
  value = ' '
  await assert.rejects(readImage(png()), /No text found/)
  value = 'X'.repeat(16001)
  await assert.rejects(readImage(png()), /Too much text/)
  assert.equal(closed, 3)
  assert.equal(stopped, 3)
})
