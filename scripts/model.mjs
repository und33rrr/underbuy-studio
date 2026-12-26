import {createHash} from 'node:crypto'
import {createReadStream, existsSync, readFileSync, writeFileSync, copyFileSync, renameSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const source = 'https://huggingface.co/studioludens/birefnet-lite-512/resolve/962e67969ec6acec9c19fab76acee4f5e22e990c/onnx/model.onnx'
const checksum = '1cb0fb360dadd15af77c639085d77a9df67db0c64315560c3de005f676345ac2'
const runtime = 'node_modules/onnxruntime-web/dist/'
for (const ext of ['wasm','mjs']) {
  const name = 'ort-wasm-simd-threaded.asyncify.' + ext
  copyFileSync(runtime + name, 'public/' + name)
}
copyFileSync('node_modules/fflate/LICENSE', 'public/fflate-LICENSE.txt')
const part = i => 'public/model-' + i + '.bin'
const split = [0,1].every(i => existsSync(part(i)))
if (!split && !existsSync('model.onnx')) {
  execFileSync('curl', ['-fL','--retry','3','-o','model.download',source], {stdio:'inherit'})
  renameSync('model.download','model.onnx')
}
const hash = createHash('sha256')
if (split) {
  for (let i=0; i<2; i++) hash.update(readFileSync(part(i)))
} else {
  let index = 0
  for await (const bytes of createReadStream('model.onnx', {highWaterMark:95938627})) {
    hash.update(bytes)
    writeFileSync(part(index++), bytes)
  }
}
if (hash.digest('hex') !== checksum) throw Error('SHA-256: повреждены веса модели')
console.log('BiRefNet Lite: SHA-256 OK')

const compact = 'public/compact.onnx'
if (!existsSync(compact)) {
  const url = 'https://huggingface.co/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/onnx/model.onnx'
  execFileSync('curl', ['-fL','--retry','3','-o','model.download',url], {stdio:'inherit'})
  renameSync('model.download',compact)
}
if (createHash('sha256').update(readFileSync(compact)).digest('hex') !==
    '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8') {
  throw Error('SHA-256: повреждены веса U²-Netp')
}
console.log('U²-Netp: SHA-256 OK')
