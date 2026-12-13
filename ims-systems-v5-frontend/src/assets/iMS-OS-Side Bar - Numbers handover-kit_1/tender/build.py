# Builds tender/index.html: one self-contained page (module demo + developer guide), no network needed.
# Run from the kit folder: python3 tender/build.py
import re, json, os, subprocess, html
os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/..')
MODS = [('fixes/documents.js', 'NS_documents'), ('tender/sources.js', 'NS_sources'), ('tender/sample-data.js', 'NS_sample'),
        ('tender/samples/sample-pack-docx.js', 'NS_samplepack'), ('tender/engine.js', 'NS_engine'), ('tender/export/zip.js', 'NS_zip'),
        ('tender/export/docx.js', 'NS_docx'), ('tender/export/xlsx.js', 'NS_xlsx'), ('tender/export/pdf.js', 'NS_pdf'), ('tender/export/index.js', 'NS_export'),
        ('tender/provider.js', 'NS_provider'), ('tender/ims-tender.js', 'NS_ui')]
name_of = {os.path.basename(p): v for p, v in MODS}
def bundle(path, var):
    src = open(path).read()
    def imp(m):
        what, frm = m.group(1).strip(), name_of[os.path.basename(m.group(2))]
        if what.startswith('* as'): return f'const {what[5:].strip()} = {frm};'
        return f'const {what.replace(" as ", ": ")} = {frm};'
    src = re.sub(r"^import (.+?) from '([^']+)';", imp, src, flags=re.M)
    names = re.findall(r'^export (?:async )?(?:function|const|class) (\w+)', src, re.M)
    names += [n.strip() for grp in re.findall(r'^export \{([^}]*)\};?', src, re.M) for n in grp.split(',')]
    src = re.sub(r'^export \{[^}]*\};?\s*$', '', src, flags=re.M)
    src = re.sub(r'^export ', '', src, flags=re.M)
    return f"const {var} = (() => {{\n{src}\nreturn {{ {', '.join(dict.fromkeys(names))} }};\n}})();\n"
js = ''.join(bundle(p, v) for p, v in MODS)

tests = subprocess.run(['node', '--test', '--test-reporter=tap', 'tests/tender.test.js'], capture_output=True, text=True).stdout
results = [(m.group(1) == 'ok', m.group(2)) for m in re.finditer(r'^(ok|not ok) \d+ - (.+)$', tests, re.M)]
data = {'prompts': open('tender/alice/PROMPTS.md').read(), 'tests': results,
        'files': sorted(p for p in subprocess.run(['find', 'tender', '-type', 'f'], capture_output=True, text=True).stdout.split() if not p.endswith(('tender/index.html', '.pyc', '.docx')) and '/video/' not in p) + ['tests/tender.test.js']}
page = open('tender/page.html').read().replace('/*__BUNDLE__*/', js).replace('"__DATA__"', json.dumps(data).replace('</', '<\\/'))
open('tender/index.html', 'w').write(page)
print('tender/index.html', len(page), 'bytes;', sum(r[0] for r in results), 'of', len(results), 'tests pass')
