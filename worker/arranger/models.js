import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

/**
 * The arranger's models, for Node: the same ones the app runs in the
 * browser (the app's own files, so both arrange alike), on the CPU with
 * ONNX Runtime's native build. Basic Pitch and TensorFlow.js come from
 * app/node_modules, so the app's code (refineWithBasicPitch.js) and this
 * file share one TensorFlow.js; run `npm --prefix app ci` first.
 *   separator  htdemucs_6s (55 MB), downloaded once into CACHE_DIR
 *   beats      Beat This! (app/public/beat-this/)
 *   basicPitch Basic Pitch (app/node_modules/@spotify/basic-pitch/model/)
 *   pitch      (ARRANGER_FRONT=separation only) RMVPE (186 MB, MIT;
 *              Scicom-intl/rmvpe-onnx), the singer's f0, downloaded once
 *              into CACHE_DIR; FCPE (48 MB, MIT) if RMVPE can't be had,
 *              or with ARRANGER_PITCH=fcpe; ARRANGER_PITCH=none for Basic
 *              Pitch on the singer instead
 */

const app = new URL('../../app/', import.meta.url)
const appRequire = createRequire(new URL('package.json', app))
const tf = appRequire('@tensorflow/tfjs')
const { BasicPitch } = appRequire('@spotify/basic-pitch')

const SEPARATOR_URL =
  'https://huggingface.co/Andremi/audioweb-models/resolve/953d0a9e46fd364860c9413ee4c7a9aa4fbcae4b/demucs_htdemucs_6s_s78_fp16w_ca.onnx'

// Pinned revisions of the pitch trackers' ONNX exports (app/src/tabs/vocal/arrange/pitch.js's MODEL_URLS), with their sizes in MB.
const PITCH = {
  rmvpe: { url: 'https://huggingface.co/Scicom-intl/rmvpe-onnx/resolve/df25b8a1296f183d0bd8ddabeb616f0dcbf26d54/rmvpe.onnx', file: 'rmvpe.onnx', mb: 186 },
  fcpe: { url: 'https://huggingface.co/Scicom-intl/fcpe-onnx/resolve/11b6e6f968224227acd682cee8397ebe5b1821e5/fcpe.onnx', file: 'fcpe.onnx', mb: 48 },
}

/** A model file in `cacheDir`, downloaded from `url` the first time. */
async function cached(cacheDir, file, url, label) {
  mkdirSync(cacheDir, { recursive: true })
  const path = join(cacheDir, file)
  if (!existsSync(path)) {
    console.log(`[models] downloading ${label} …`)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${file} download: HTTP ${response.status}`)
    writeFileSync(`${path}.part`, Buffer.from(await response.arrayBuffer()))
    renameSync(`${path}.part`, path)
  }
  return new Uint8Array(readFileSync(path))
}

/** The singer's pitch tracker as arrangeAudio's `models.pitch` ({ model, kind }), or null for Basic Pitch. */
async function pitchModel(cacheDir) {
  const wanted = (process.env.ARRANGER_PITCH || 'rmvpe').toLowerCase()
  if (wanted === 'none') return null
  for (const kind of wanted === 'fcpe' ? ['fcpe'] : ['rmvpe', 'fcpe']) {
    try {
      const { url, file, mb } = PITCH[kind]
      return { kind, model: await cached(cacheDir, file, url, `the pitch tracker ${kind} (${mb} MB)`) }
    } catch (err) {
      console.warn(`[models] ${kind} unavailable (${err.message})`)
    }
  }
  return null
}

async function separatorBytes(cacheDir) {
  mkdirSync(cacheDir, { recursive: true })
  const file = join(cacheDir, 'htdemucs_6s_s78_fp16w_ca.onnx')
  if (!existsSync(file)) {
    console.log('[models] downloading the separator (55 MB) …')
    const response = await fetch(SEPARATOR_URL)
    if (!response.ok) throw new Error(`separator download: HTTP ${response.status}`)
    writeFileSync(`${file}.part`, Buffer.from(await response.arrayBuffer()))
    renameSync(`${file}.part`, file)
  }
  return new Uint8Array(readFileSync(file))
}

function basicPitchFromDisk() {
  const dir = new URL('node_modules/@spotify/basic-pitch/model/', app)
  const json = JSON.parse(readFileSync(new URL('model.json', dir), 'utf8'))
  const weights = readFileSync(new URL('group1-shard1of1.bin', dir))
  const handler = {
    load: async () => ({
      modelTopology: json.modelTopology,
      format: json.format,
      generatedBy: json.generatedBy,
      convertedBy: json.convertedBy,
      weightSpecs: json.weightsManifest.flatMap((m) => m.weights),
      weightData: weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength),
    }),
  }
  return new BasicPitch(tf.loadGraphModel(handler))
}

async function onnxRuntime() {
  try {
    return await import('onnxruntime-node')
  } catch (err) {
    console.warn(`[models] onnxruntime-node unavailable (${err.code ?? err.message}); using onnxruntime-web`)
    return appRequire('onnxruntime-web')
  }
}

/**
 * TensorFlow.js on its WebAssembly backend (installed into app/node_modules
 * by setup.sh, to share the app's TensorFlow.js): ~25× faster than its
 * JavaScript one, and unlike tfjs-node it needs no AVX, which a Proxmox VM
 * with the default CPU type doesn't have.
 */
async function fastTensorFlow() {
  try {
    appRequire('@tensorflow/tfjs-backend-wasm')
    if (await tf.setBackend('wasm')) {
      // 3.21's wasm Fill fails ("Unknown dtype undefined") when the graph gives no dtype: default it, as the CPU backend does.
      const fill = tf.getKernel('Fill', 'wasm')
      tf.unregisterKernel('Fill', 'wasm')
      tf.registerKernel({
        ...fill,
        kernelFunc: (args) => fill.kernelFunc({ ...args, attrs: { ...args.attrs, dtype: args.attrs.dtype ?? (typeof args.attrs.value === 'string' ? 'string' : 'float32') } }),
      })
      return
    }
  } catch (err) {
    console.warn(`[models] TensorFlow.js wasm backend unavailable (${err.code ?? err.message}); Basic Pitch will be slow`)
  }
  await tf.setBackend('cpu')
}

/**
 * { runtime, separator, beats, basicPitch, pitch }, as arrangeAudio's
 * `models`. `pitch` (the singer's pitch tracker, for the separation front
 * end) is loaded only when asked for (ARRANGER_FRONT=separation), else
 * null. `aligner`: also fetch the MMS forced aligner into the cache now
 * (ARRANGER_SOLO=lyrics), so the first job doesn't wait for 317 MB.
 */
export async function loadModels({ cacheDir, pitch = false, aligner = false }) {
  await fastTensorFlow()
  await tf.ready()
  console.log(`[models] TensorFlow.js backend: ${tf.getBackend()}`)
  const models = {
    runtime: await onnxRuntime(),
    separator: await separatorBytes(cacheDir),
    beats: new Uint8Array(readFileSync(new URL('public/beat-this/small0.onnx', app))),
    basicPitch: basicPitchFromDisk(),
    pitch: pitch ? await pitchModel(cacheDir) : null,
  }
  if (aligner) {
    const { alignerFile } = await import('./forcedAlign.js')
    await alignerFile(cacheDir).catch((err) => console.warn(`[models] the MMS aligner couldn't be fetched now (${err.message}); the lyrics-first solo will try again per job`))
  }
  return models
}
