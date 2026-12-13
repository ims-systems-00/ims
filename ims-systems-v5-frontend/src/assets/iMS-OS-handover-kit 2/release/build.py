# Builds release/iMS-OS-release.html: the working system (all fixes, Tender v2, Activity Log) plus the developer
# handover, in one self-contained page. Run from the kit folder: python3 release/build.py
import re, json, os, subprocess
os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/..')
MODS = [('fixes/documents.js', 'NS_documents'), ('fixes/ui.js', 'NS_uifix'), ('fixes/activity.js', 'NS_activity'), ('fixes/confirm.js', 'NS_confirm'),
        ('components/ims-activity-log.js', 'NS_actlog'), ('tender/sources.js', 'NS_sources'), ('tender/sample-data.js', 'NS_sample'),
        ('tender/samples/sample-pack-docx.js', 'NS_samplepack'), ('tender/engine.js', 'NS_engine'), ('tender/export/zip.js', 'NS_zip'),
        ('tender/export/docx.js', 'NS_docx'), ('tender/export/xlsx.js', 'NS_xlsx'), ('tender/export/pdf.js', 'NS_pdf'), ('tender/export/index.js', 'NS_export'),
        ('tender/provider.js', 'NS_provider'), ('tender/ims-tender.js', 'NS_tender'), ('release/defects.js', 'NS_defects'), ('release/app.js', 'NS_app')]
name_of = {os.path.basename(p): v for p, v in MODS}
def bundle(path, var):
    src = open(path).read()
    src = re.sub(r"^import '[^']+';\s*$", '', src, flags=re.M)
    def imp(m):
        what, frm = m.group(1).strip(), name_of[os.path.basename(m.group(2))]
        if what.startswith('* as'): return f'const {what[5:].strip()} = {frm};'
        return f'const {what.replace(" as ", ": ")} = {frm};'
    src = re.sub(r"^import (.+?) from '([^']+)';", imp, src, flags=re.M)
    names = re.findall(r'^export (?:async )?(?:function|const|class) (\w+)', src, re.M)
    names += [n.strip() for grp in re.findall(r'^export \{([^}]*)\};?', src, re.M) for n in grp.split(',')]
    src = re.sub(r'^export \{[^}]*\};?\s*$', '', src, flags=re.M)
    src = re.sub(r'^export ', '', src, flags=re.M)
    return f"const {var} = (() => {{\n{src}\nreturn {{ {', '.join(dict.fromkeys(n for n in names if n))} }};\n}})();\n"
js = ''.join(bundle(p, v) for p, v in MODS)

tap = subprocess.run('node --test --test-reporter=tap tests/*.test.js', shell=True, capture_output=True, text=True).stdout
tests = [(m.group(1) == 'ok', m.group(2)) for m in re.finditer(r'^(ok|not ok) \d+ - (.+)$', tap, re.M)]
keep = lambda p: p.endswith(('.js', '.md', '.sql', '.yaml', '.jsx', '.mjs', '.json', '.cjs')) and 'sample-pack-docx' not in p and 'modules_all' not in p and '/learn/' not in p and not p.startswith('./learn')
paths = sorted(p[2:] for p in subprocess.run(['find', '.', '-type', 'f'], capture_output=True, text=True).stdout.split()
               if keep(p) and not p.startswith(('./shots', './tender/video', './node_modules')) and not re.match(r'\./(chk|chk2|e|f|w|w2|w3)\.cjs$', p))
files = {p: open(p).read() for p in paths if os.path.getsize(p) < 400_000}
data = {'tests': tests, 'files': files}
page = open('release/page.html').read().replace('/*__BUNDLE__*/', js).replace('"__DATA__"', json.dumps(data).replace('</', '<\\/'))
open('release/iMS-OS-release.html', 'w').write(page)
print('release/iMS-OS-release.html', len(page), 'bytes;', sum(t[0] for t in tests), 'of', len(tests), 'tests pass;', len(files), 'files')
