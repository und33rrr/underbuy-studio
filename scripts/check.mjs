import {chromium,webkit} from 'playwright'
import {readFileSync,writeFileSync} from 'node:fs'
import {unzipSync} from 'fflate'
import assert from 'node:assert/strict'
const safari = process.argv.includes('webkit')
const browser = await (safari ? webkit : chromium).launch(safari ? {} : {channel:'chrome',headless:true})
const url = 'http://localhost:4173/'
const page = await browser.newPage({viewport:{width:1280,height:840}})
page.on('console',m=>console.log(m.text()))
page.on('pageerror',console.error)
page.on('requestfailed',r=>console.log(r.url(),r.failure()))
const files = ['shoe','watch','jeans'].map(name=>'/tmp/underbuy-'+name+'.jpg')
const wait = async () => {
  await page.waitForFunction(()=>document.querySelector('#work:not([hidden]) #download:enabled') || document.querySelector('#status').textContent.includes('Ошибка'),null,{timeout:240000})
  assert.equal(await page.locator('#download').isEnabled(),true,await page.locator('#progress').innerText())
}
try {
  await page.goto(url)
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
  await page.reload()
  if (!safari) {
    await page.context().grantPermissions(['clipboard-read','clipboard-write'])
    await page.evaluate(async data => {
      const file = new Blob([new Uint8Array(data)],{type:'image/jpeg'})
      const bitmap = await createImageBitmap(file)
      const canvas = new OffscreenCanvas(bitmap.width,bitmap.height)
      canvas.getContext('2d').drawImage(bitmap,0,0)
      await navigator.clipboard.write([new ClipboardItem({'image/png':await canvas.convertToBlob()})])
    },Array.from(readFileSync(files[0])))
    await page.keyboard.press('Meta+v')
  } else await page.setInputFiles('#upload',files[0])
  await wait()
  console.log('paste / upload OK')
  await page.screenshot({path:'/tmp/underbuy-desktop.png'})
  const exact = await page.evaluate(async () => {
    const original = document.querySelector('#source')
    const result = document.querySelector('#result')
    await Promise.all([original.decode(),result.decode()])
    const canvas = new OffscreenCanvas(original.naturalWidth,original.naturalHeight)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(original,0,0)
    const a=ctx.getImageData(0,0,canvas.width,canvas.height).data
    canvas.width=canvas.height=result.naturalWidth
    ctx.drawImage(result,0,0)
    const b=ctx.getImageData(0,0,canvas.width,canvas.height).data
    const index = (x,y,width) => 4*(y*width+x)
    const origin=index(600,400,original.naturalWidth)
    let best=0
    for(let i=0;i<b.length;i+=4){
      if(b[i]!==a[origin]||b[i+1]!==a[origin+1]||b[i+2]!==a[origin+2])continue
      let n=0
      for(let y=-85;y<=85;y++)for(let x=-85;x<=85;x++){
        const s=origin+index(x,y,original.naturalWidth), d=i+index(x,y,canvas.width)
        if(a[s]===b[d]&&a[s+1]===b[d+1]&&a[s+2]===b[d+2])n++
      }
      best=Math.max(best,n)
    }
    return best
  })
  console.log('Matching RGB samples:',exact)
  assert.equal(exact,171**2)
  await page.click('#copy')
  if (!safari) {
    await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Скопировано'))
    console.log('copy OK')
  }
  await page.setInputFiles('#upload',files.slice(1))
  await page.waitForSelector('#zip:enabled',{timeout:360000})
  const zip = page.waitForEvent('download')
  await page.click('#zip')
  const archive = unzipSync(readFileSync(await (await zip).path()))
  assert.equal(Object.keys(archive).length,3)
  for(const [name,bytes] of Object.entries(archive)) {
    console.log(name,bytes.length)
    writeFileSync('/tmp/underbuy-'+name, bytes)
  }
  await page.click('#mask')
  await page.click('#restore')
  await page.locator('#paint').click({position:{x:10,y:10}})
  await page.click('#done')
  await wait()
  await page.click('#undo')
  await wait()
  console.log('edit and undo OK')
  await page.click('#retry')
  await wait()
  console.log('edit, undo, retry OK')
  await page.click('#settings')
  await page.selectOption('#size','800')
  await wait()
  assert.equal(await page.locator('#outputSize').innerText(),'800 × 800')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.route('**/*',route => route.abort())
  await page.reload()
  await page.setViewportSize({width:390,height:844})
  await page.setInputFiles('#upload',files[2])
  await wait()
  await page.screenshot({path:'/tmp/underbuy-mobile.png',fullPage:true})
  console.log('offline OK', await page.locator('#outputSize').innerText())
  assert.equal(await page.locator('#outputSize').innerText(),'800 × 800')
} finally { await browser.close() }
