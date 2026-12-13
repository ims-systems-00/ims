import json,re,glob,os
files={}
for p in sorted(['README.md']+glob.glob('docs/*')+glob.glob('fixes/*')+glob.glob('tests/*')+glob.glob('components/*')+glob.glob('learn/**/*',recursive=True)):
    if os.path.isfile(p): files[p]=open(p).read()
mods=json.load(open('modules_all.json'))
data={'files':files,'modules':mods}
js=json.dumps(data,ensure_ascii=False).replace('</','<\\/')
def ns(path,var):
    src=files[path]
    names=re.findall(r'^export (?:async )?(?:function|const|class) (\w+)',src,re.M)
    body=re.sub(r'^export ','',src,flags=re.M)
    return f"const {var}=(()=>{{\n{body}\nreturn {{{', '.join(names)}}};\n}})();\n"
inline=''.join(ns(p,v) for p,v in [('fixes/score.js','S'),('fixes/training.js','T'),('fixes/scope.js','SC'),('fixes/records.js','RC'),('fixes/evidence.js','EV'),('fixes/documents.js','DM'),('components/ims-learn.js','L')])
scr=files['components/ims-learn-screens.js']
scr=re.sub(r"^import \{([^}]*)\} from '../fixes/score.js';",lambda m:'const {'+m.group(1)+'}=S;',scr,flags=re.M)
scr=re.sub(r'^export \{[^}]*\};\s*$','',scr,flags=re.M)
inline+='(()=>{\n'+scr+'\n})();\n'
page=open('page.html').read()
old=page[page.index('const mod=src=>'):page.index("const R=JSON.parse")]
page=page.replace(old,inline.replace('\\','\\\\') if False else inline)
page=page.replace('__KITDATA__',js)
page=page.replace('<script type="module">','<script>\n{',1)
i=page.rindex('</script>');page=page[:i]+'}\n'+page[i:]
open('index.html','w').write(page)
print(len(page))
