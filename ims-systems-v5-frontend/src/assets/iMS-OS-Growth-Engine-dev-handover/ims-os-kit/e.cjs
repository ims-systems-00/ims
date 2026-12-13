const { chromium } = require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage();p.on('pageerror',e=>console.log('ERR',e.message));p.on('console',m=>console.log('C',m.type(),m.text().slice(0,200)));
await p.goto('file://'+process.cwd()+'/ims-os-fix-kit.html');await p.waitForTimeout(800);await b.close()})();
