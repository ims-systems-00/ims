const { chromium } = require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:400,height:900}});const errs=[];p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});await p.goto('file://'+process.cwd()+'/ims-os-fix-kit.html');await p.waitForTimeout(800);
console.log(await p.evaluate(()=>{scrollTo(200,0);return [scrollX,document.documentElement.scrollWidth,document.body.scrollWidth]}));
await p.screenshot({path:'shots/m.jpg',type:'jpeg',quality:70});console.log(errs.join('\n')||'no console errors');await b.close()})();
