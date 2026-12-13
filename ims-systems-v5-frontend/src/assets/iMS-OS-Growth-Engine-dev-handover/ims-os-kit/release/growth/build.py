# Builds release/iMS-OS-Growth-Engine.html from page.html, bundling the real Growth engine and the sample notices.
import re, json, os
os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/../..')
MODS = [('growth/trust/documents.js', 'NS_docs'), ('growth/opportunities/ocds.js', 'NS_ocds'), ('growth/opportunities/requirements.js', 'NS_req'), ('growth/opportunities/match.js', 'NS_match'), ('growth/bids/citations.js', 'NS_cite'), ('growth/value/value.js', 'NS_value'), ('growth/won/contracts.js', 'NS_won'), ('growth/bids/review.js', 'NS_review')]
name_of = {os.path.basename(p): v for p, v in MODS}
def bundle(path, var):
    src = open(path).read()
    src = re.sub(r"^import (.+?) from '([^']+)';", lambda m: f"const {m.group(1).strip().replace(' as ', ': ')} = {name_of[os.path.basename(m.group(2))]};", src, flags=re.M)
    names = re.findall(r'^export (?:async )?(?:function|const|class) (\w+)', src, re.M)
    src = re.sub(r'^export ', '', src, flags=re.M)
    return f"const {var} = (() => {{\n{src}\nreturn {{ {', '.join(names)} }};\n}})();\n"
js = ''.join(bundle(p, v) for p, v in MODS)
sample = json.load(open('growth/samples/ocds-sample.json'))
page = open('release/growth/page.html').read().replace('/*__VALUE__*/', open('release/growth/value-view.js').read().replace('"__BIZ__"', json.dumps(json.load(open('growth/samples/business-sample.json'))).replace('</', '<\\/')))
page = page.replace('/*__CELEBRATE__*/', open('release/growth/celebrate.js').read())
page = page.replace('/*__REVIEW__*/', open('release/growth/review-view.js').read().replace('"__BID__"', json.dumps(json.load(open('growth/samples/bid-sample.json'))).replace('</', '<\\/')))
page = page.replace('/*__BUNDLE__*/', js).replace('"__SAMPLE__"', json.dumps(sample).replace('</', '<\\/'))
open('release/iMS-OS-Growth-Engine.html', 'w').write(page); print('release/iMS-OS-Growth-Engine.html', len(page))
