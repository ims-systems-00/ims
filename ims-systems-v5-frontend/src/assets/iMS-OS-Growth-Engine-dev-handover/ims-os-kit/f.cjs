const { chromium } = require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage();p.on('console',m=>console.log(m.type(),m.text().slice(0,300)));
await p.goto('file://'+process.cwd()+'/index.html');await p.waitForTimeout(1200);console.log(await p.evaluate(()=>[...document.querySelectorAll('#cells span.bad')].map(s=>s.title)));await b.close()})();
