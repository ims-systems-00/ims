# Builds release/iMS-OS-sidebar-numbers.html (prototype + developer handover). Run from the kit: python3 release/sidebar/build.py
import re, json, os, subprocess
os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/../..')
MODS = [('fixes/navsummary.js', 'NS_nav'), ('components/ims-nav-card.js', 'NS_navcard'), ('release/sidebar/app.js', 'NS_sbapp')]
name_of = {os.path.basename(p): v for p, v in MODS}
def bundle(path, var):
    src = open(path).read()
    src = re.sub(r"^import (.+?) from '([^']+)';", lambda m: f"const {m.group(1).strip().replace(' as ', ': ')} = {name_of[os.path.basename(m.group(2))]};", src, flags=re.M)
    names = re.findall(r'^export (?:async )?(?:function|const|class) (\w+)', src, re.M)
    src = re.sub(r'^export ', '', src, flags=re.M)
    return f"const {var} = (() => {{\n{src}\nreturn {{ {', '.join(names)} }};\n}})();\n"
js = ''.join(bundle(p, v) for p, v in MODS)
tap = subprocess.run('node --test --test-reporter=tap tests/*.test.js', shell=True, capture_output=True, text=True).stdout
tests = [(m.group(1) == 'ok', m.group(2)) for m in re.finditer(r'^(ok|not ok) \d+ - (.+)$', tap, re.M)]
files = {p: open(p).read() for p in ['fixes/navsummary.js', 'fixes/server/nav-summary-v2.js', 'components/ims-nav-card.js', 'integration/NavCards.jsx', 'tests/navsummary.test.js', 'release/sidebar/app.js'] if os.path.exists(p)}
page = open('release/sidebar/page.html').read().replace('/*__BUNDLE__*/', js).replace('"__DATA__"', json.dumps({'tests': tests, 'files': files}).replace('</', '<\\/'))
open('release/iMS-OS-sidebar-numbers.html', 'w').write(page)
print('release/iMS-OS-sidebar-numbers.html', len(page), 'bytes;', sum(t[0] for t in tests), 'of', len(tests), 'tests pass')
