// Only the local canvas goes to the same-origin OCR worker. Never pass a URL,
// filename, image metadata or clipboard text to the recognizer.
const unsupported = 'Choose a PNG, JPEG or WebP image of a receipt or bank alert.'
const tooLarge = 'Crop the image to the transaction details and try again. The limit is 24 megapixels.'
const unreadable = 'Could not open this image. Try a clear screenshot instead.'
const engineError = 'Could not start the image reader. Check your connection and try again, or paste the text.'
let busy = false

// Check dimensions before decoding to avoid allocating a full-size camera
// bitmap for an oversized input. Check again after the browser decodes it.
function dimensions(view) {
  const byte = i => view.getUint8(i)
  const tag = i => view.getUint32(i)
  if (view.byteLength < 30) throw new Error(unsupported)
  if (tag(0) === 0x89504e47 && tag(4) === 0x0d0a1a0a && tag(12) === 0x49484452) {
    return [tag(16), tag(20)] // PNG IHDR
  }
  if (tag(0) === 0x52494646 && tag(8) === 0x57454250) { // RIFF WebP
    const le24 = i => view.getUint16(i, true) + byte(i + 2) * 65536
    if (tag(12) === 0x56503858) return [1 + le24(24), 1 + le24(27)]
    if (tag(12) === 0x5650384c && byte(20) === 0x2f) {
      const bits = view.getUint32(21, true)
      return [1 + (bits & 16383), 1 + ((bits >>> 14) & 16383)]
    }
    if (tag(12) === 0x56503820) return [view.getUint16(26, true) & 16383, view.getUint16(28, true) & 16383]
  }
  if (view.getUint16(0) === 0xffd8) { // JPEG, including progressive images
    let i = 2
    while (i + 9 <= view.byteLength && byte(i) === 0xff) {
      const marker = byte(i + 1)
      if (marker === 0xff) { i++; continue }
      if (marker === 0xda || marker === 0xd9) break
      const length = view.getUint16(i + 2)
      if (length < 2) break
      if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker)) {
        return [view.getUint16(i + 7), view.getUint16(i + 5)]
      }
      i += length + 2
    }
    throw new Error(unreadable)
  }
  throw new Error(unsupported)
}

function checkSize(width, height) {
  if (!width || !height) throw new Error(unreadable)
  if (width * height > 24_000_000 || Math.max(width, height) > 16384) throw new Error(tooLarge)
}

async function prepare(file) {
  if (!(file instanceof Blob) || !file.size || !/^image\/(png|jpeg|webp)$/i.test(file.type)) throw new Error(unsupported)
  if (file.size > 12_000_000) throw new Error('Choose an image smaller than 12 MB or crop your screenshot.')
  const header = new DataView(await file.slice(0, 1_048_576).arrayBuffer())
  checkSize(...dimensions(header))
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error(unreadable)
  }
  try {
    const { width, height } = bitmap
    checkSize(width, height)
    // Give small pasted alerts enough pixels for text recognition while
    // keeping the working canvas under 3 MP on mobile devices.
    const scale = Math.min(2, Math.max(1, 1200 / width), 3072 / Math.max(width, height), Math.sqrt(3_000_000 / (width * height)))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(width * scale))
    canvas.height = Math.max(1, Math.floor(height * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error(unreadable)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    bitmap.close()
  }
}

async function recognize(canvas, progress) {
  let worker, timer, finished = false
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The scan timed out. Try a smaller crop or paste the transaction text.')), 90_000)
  })
  async function scan() {
    try {
      const module = await import('./ocr/tesseract.esm.min.js')
      if (finished) return
      const engine = module.default || module
      const started = new Promise((resolve, reject) => {
        engine.createWorker('eng', 1, {
          workerPath: '/ocr/worker.min.js',
          workerBlobURL: false,
          langPath: '/ocr',
          corePath: '/ocr',
          cacheMethod: 'none',
          errorHandler: reject,
          logger({ status, progress: fraction }) {
            if (!finished && status === 'recognizing text' && Number.isFinite(fraction)) {
              progress(0.3 + 0.69 * Math.max(0, Math.min(1, fraction)))
            }
          }
        }).then(resolve, reject)
      })
      worker = await started
      if (finished) return worker.terminate()
    } catch {
      throw new Error(engineError)
    }
    progress(0.3)
    const result = await worker.recognize(canvas).catch(() => { throw new Error(unreadable) })
    const text = result.data.text.trim()
    if (!text) throw new Error('No text found. Crop around the amount and transaction details or paste the text.')
    if (text.length > 16000) throw new Error('Too much text for a single transaction. Crop the image and try again.')
    progress(1)
    return text
  }
  try {
    return await Promise.race([scan(), timeout])
  } finally {
    finished = true
    clearTimeout(timer)
    canvas.width = canvas.height = 0
    await worker?.terminate()
  }
}

export async function readImage(file, progress = () => {}) {
  if (busy) throw new Error('Please wait for the current image scan to finish.')
  busy = true
  try {
    progress(0)
    const canvas = await prepare(file)
    progress(0.08)
    return await recognize(canvas, progress)
  } finally {
    busy = false
  }
}
