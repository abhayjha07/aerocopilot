import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'chrome'})
try{
 const page=await browser.newPage()
 page.setDefaultTimeout(10000)
 page.on('pageerror',console.error)
 await page.goto(process.env.LAB_URL||'http://localhost:8150/lab/')
 await page.locator('#stats b').first().waitFor()
 for(const width of [360,768,1440]){
 await page.setViewportSize({width,height:930})
 await page.screenshot({path:'/tmp/flight'+width+'.png'})
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 }
 await page.selectOption('#mode',{index:1})
 await page.locator('#pick').press('Home')
 await page.click('#view')
 await page.fill('[name=mass]','20')
 await page.click('form button')
 await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('Increase span'))
}finally{await browser.close()}
