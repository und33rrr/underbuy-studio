import {chromium} from 'playwright'
const browser = await chromium.launch({channel:'chrome'})
const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:process.argv.includes('--wasm')?'block':'allow'})
page.on('console',m=>console.log(m.text()))
page.on('pageerror',console.error)
page.on('requestfailed',r=>console.log(r.url(),r.failure()))
if (process.argv.includes('--wasm')) {
  await page.route('**/worker-*.js',async route=>{
    const response = await route.fetch()
    const body = "Object.defineProperty(navigator,'gpu',{value:undefined})\n" + await response.text()
    await route.fulfill({response,body})
  })
}
await page.goto('http://localhost:4173/')
if (!process.argv.includes('--wasm')) await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true))
await page.reload()
await page.click('#settings')
await page.selectOption('#model','compact')
await page.selectOption('#size','800')
await page.click('#hide')
const wait = async () => {
  await page.waitForFunction(()=>document.querySelector('#work:not([hidden]) #download:enabled') || document.querySelector('#status').textContent.includes('Ошибка'),null,{timeout:240000})
  const size = await page.locator('#outputSize').innerText()
  if (size !== '800 × 800') throw new Error(await page.locator('#progress').innerText())
  console.log(size)
}
try {
  await page.evaluate(()=>{
    const status = document.querySelector('#progress')
    new MutationObserver(()=>console.log(status.textContent)).observe(status,{childList:true})
  })
  await page.setInputFiles('#upload','/tmp/underbuy-jeans.jpg')
  await wait()
  await page.screenshot({path:'/tmp/underbuy-mobile.png',fullPage:true})
  if (process.argv.includes('--wasm')) {
    await page.click('#retry')
    await wait()
  } else {
    await page.route("**/*", route => route.abort())
  await page.reload()
  await page.setInputFiles('#upload','/tmp/underbuy-watch.jpg')
  await wait()
  console.log('offline')
  await page.click('#retry')
  await wait()
  console.log('retry')
  }
} finally { await browser.close() }
