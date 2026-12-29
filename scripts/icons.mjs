// Render the popup's vector logo at native Chrome toolbar sizes.
import {chromium} from 'playwright-core';
import {readFileSync, mkdirSync} from 'node:fs';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
try{
  const page=await browser.newPage();
  const svg=readFileSync('extension/popup.html','utf8').match(/<svg class="logo"[^]*?<\/svg>/)[0];
  mkdirSync('extension/icons',{recursive:true});
  for(const size of [16,32,48,128]){
    await page.setViewportSize({width:size,height:size});
    await page.setContent('<style>body{margin:0}svg{display:block;width:100%;height:100%}</style>'+svg);
    await page.screenshot({omitBackground:true,path:'extension/icons/'+size+'.png'});
  }
}finally{await browser.close()}
