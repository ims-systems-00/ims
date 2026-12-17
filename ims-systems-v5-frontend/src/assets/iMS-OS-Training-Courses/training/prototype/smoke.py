# Browser smoke test for the prototype: walks the whole flow and checks the numbers that matter.
import sys, json
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8765/kit/training/release/iMS-OS-Training-Courses-prototype.html'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
ok = 0
def check(cond, msg):
    global ok
    if not cond: print('FAIL', msg); sys.exit(1)
    ok += 1; print('ok', msg)
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader']); pg = b.new_page(viewport={'width': 1600, 'height': 900}); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    pg.goto(URL); pg.wait_for_selector('[data-k=tab-matrix]')
    k = lambda s: f'[data-k="{s}"]'
    def shot(n):
        if SHOTS: pg.screenshot(path=f'{SHOTS}/{n}.jpg', quality=85, type='jpeg')
    check(pg.locator('.mx tbody tr').count() == 18, 'matrix shows the 18 live people')
    check('22%' in pg.inner_text(k('row-C. Dyer')) and '2 of 9' in pg.inner_text(k('row-C. Dyer')), 'C. Dyer 22%, 2 of 9, as live')
    check('No scored courses yet' in pg.inner_text(k('kpi72')), '7.2 check waits for a scored course'); shot('01-matrix')
    pg.click(k('tab-courses')); pg.click(k('openLib')); check(pg.locator('.libcard').count() == 8, 'library has 8 courses'); shot('02-library')
    pg.click(k('adopt-std-gdpr')); pg.wait_for_selector(k('editor')); check(pg.locator('.lock').count() >= 10, 'adopted course opens with locked iMS content')
    pg.fill(k('modTitle'), 'Northfield data protection contacts'); pg.fill(k('modBody'), 'Data protection lead: S. Ahmed. Report a breach the same day on extension 214.'); pg.click(k('addModBtn'))
    pg.fill(k('qText'), 'Who is the Northfield data protection lead?'); pg.fill(k('qOpt0'), 'S. Ahmed'); pg.fill(k('qOpt1'), 'M. Grant'); pg.fill(k('qOpt2'), 'The ICO'); pg.click(k('addQBtn'))
    check(pg.locator('.mod.org').count() == 1 and pg.locator('.qq').count() == 7, 'org section and own question added'); shot('03-editor')
    pg.click(k('publish')); check('Version 2 published' in pg.inner_text(k('toast')), 'publishes as version 2')
    check('iMS standard · v2' in pg.inner_text(k('course-gdpr')), 'course list shows the standard badge and version')
    pg.click(k('newOwn')); pg.fill(k('modTitle'), 'Light guard and two-hand control check'); pg.click(k('addModBtn')); pg.click(k('publish'))
    check('at least 3 questions' in pg.inner_text(k('editor')), 'own course without 3 questions is refused'); pg.click('[data-act=close]')
    pg.click(k('tab-assignments')); pg.click(k('auto')); t = pg.inner_text(k('toast')); check('assignments created' in t, 'auto-assign runs: ' + t); shot('04-assignments')
    check('Data protection (UK GDPR)' in pg.inner_text(k('asg-C. Dyer-gdpr')) and 'Online course' in pg.inner_text(k('asg-C. Dyer-gdpr')), 'C. Dyer has GDPR as an online course')
    pg.click(k('tab-my')); pg.click(k('play-gdpr')); pg.wait_for_selector(k('launch')); shot('04b-launch'); pg.click(k('begin')); n = 0
    while pg.locator(k('next')).count(): pg.click(k('next')); n += 1
    check(n == 5, 'learner steps through 5 modules'); pg.click(k('startQuiz'))
    check(pg.locator('.opt').count() == 21, '7 questions with 3 options each on the paper')
    html = pg.content(); check('"a":' not in pg.evaluate('JSON.stringify(PROTO.S.play.paper)'), 'paper has no answers')
    key = pg.evaluate('PROTO.answerKey()')
    for i in range(7):
        qid = pg.evaluate(f'PROTO.S.play.paper[{i}].id'); pg.click(k(f'q{i}o{key[qid]}'))
    shot('05-quiz'); pg.click(k('submit')); pg.wait_for_timeout(2600); r = pg.inner_text(k('result')); check('100%' in r and 'Passed' in r, 'scores 100% and passes'); shot('06-result')
    pg.click(k('leave')); pg.click(k('tab-matrix')); check('33%' in pg.inner_text(k('row-C. Dyer')), 'C. Dyer compliance rises to 33%')
    pg.click(k('mode-scores')); check('100' in pg.inner_text(k('row-C. Dyer')), 'scores view shows the 100'); shot('07-scores')
    check('1 of 18' in pg.inner_text(k('kpi72')), '7.2 check: 1 of 18')
    pg.click(k('tab-insights')); pg.click(k('simulate')); ins = pg.inner_text(k('insights')); check('pass first time' in ins and 'Most-missed' in ins, 'insights fill after simulation'); shot('08-insights')
    pg.click(k('tab-assignments')); pg.click(k('asgf-needs-support'))
    if pg.locator(k('grant')).count(): pg.locator(k('grant')).first.click(); check('one more attempt' in pg.inner_text(k('toast')), 'grant another attempt')
    check(not errs, 'no console errors ' + '; '.join(errs)); b.close()
print(f'{ok} checks passed')
