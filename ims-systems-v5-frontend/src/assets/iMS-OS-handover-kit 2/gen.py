import json, os
V='https://www.ims-os.com'  # ISO guides live here
M=[
dict(id='start-here',title='Start here: your first ten minutes',route='/',clauses=[],module=None,
 what='The first screen after you sign up. It asks what you want to achieve, sets up your organisation, and gives you a short plan of quick wins.',
 steps=['Sign up with your Microsoft or Google work account.','Pick what brings you here: get certified, stay compliant, win more work, or manage clients.','Choose your standards, your sector and how many people you employ. This decides which evidence is mandatory for you.','Work through the quick wins: they earn the most points for the least time and tick themselves when done.','Then follow Get ready for ISO, the 12-step path, at your own pace.'],
 score='Confirming your sector and size lets the score know which evidence is mandatory for you.',
 start=('Answer three questions','start.goal'),tabs={},statuses={},tips=['You can skip and come back from "Get started" in the sidebar.','Invite your managers early: evidence arrives without you chasing it.']),
dict(id='score',title='Why is my score?',route='/',clauses=[],module=None,
 what='Your score (0 to 1,000) is a trust rating built only from evidence: certificates, records and public registers. It updates as your records change.',
 steps=['Open the score from the rating in the top bar or the Live Dashboard.','Read your band: A Assured 850+, B Strong 700+, C Developing 550+, D At risk 400+, E Unverified below 400.','Check the limits. Missing or expired mandatory evidence stops your score passing 699; less than half your evidence verified stops it passing 749.','Use "Raise it": tick items to see what your score would become, then open the record to fix it.','See where your points come from: each area shows points earned out of points available, and separately how much of the score it carries.'],
 score='Points come from six areas: Documents, Training, Inventory, Incidents, Audits & reviews and Public record. Verified evidence counts more than uploaded evidence.',
 start=('Open Raise it','score.raise'),tabs={},statuses={'Band A to E':'Assured, Strong, Developing, At risk, Unverified.','Tier 0 to 3':'How much has been checked: public record, connected systems, verified certificates, auditor sealed.','Limit':'A ceiling your score cannot pass until the cause is fixed.'},
 tips=['Fix the items behind a limit first once you get near it.','"Optional" certificates add points once uploaded but are never mandatory.']),
dict(id='compliance',title='Live compliance',route='/compliance/live',clauses=['All clauses'],module='Compliance',
 what='Watches every ISO clause you follow and marks it in place, at risk or lapsed from the records in your other modules. You never update it by hand.',
 steps=['Open Compliance, then Live compliance.','Read the score for each standard (for example ISO 9001 38%) and its in place, at risk and lapsed counts.','Work through "Do next, across all modules": each card opens the record that fixes it.','Use Live activity to see what changed and why.','Open Clause health to see every clause, its module and its live evidence.'],
 score='Does not earn points itself; it shows which modules will.',start=('Open Get ready for ISO','compliance.journey'),
 tabs={},statuses={'In place':'Evidence is there and current.','Sustained':'In place and kept up over time.','In progress':'Some evidence, not complete.','At risk':'Evidence is going out of date or a check failed.','Lapsed':'Evidence has expired; the clause no longer counts.','Not started':'Nothing recorded yet.'},tips=['If a clause looks wrong, open its module: the clause follows the records there.']),
dict(id='journey',title='Get ready for ISO',route='/compliance/journey',clauses=['4.1 to 10.2'],module='Compliance',
 what='Twelve steps from scope to readiness check. Each step says what the standard asks, what good evidence looks like, and opens the module that holds it.',
 steps=['Open Compliance, then Get ready for ISO.','Start with step 1, Choose standards and scope: write one paragraph naming sites, activities and exclusions.','For each step read "What it asks" and "Good evidence", then press Open to go to the module.','Use "Explain with ALICE" if a step is unclear.','A step completes when its clauses are in place for your standards.'],
 score='Each step moves clauses towards Implemented, which raises the points in the matching modules.',start=('Choose standards and scope','journey.step1'),
 tabs={},statuses={'Not started':'Step not begun.','Implemented':'The clauses for this step are in place.','Done':'Step finished.'},tips=['You don\'t have to go in order, but steps 1 to 3 make the rest easier.']),
dict(id='legal-register',title='Legal register',route='/compliance/legal-register',clauses=['6.1.3','9.1.2'],module='Compliance',
 what='Lists the laws and regulations that apply to you, who owns each, and the evidence that you meet it.',
 steps=['Open Compliance, then Legal register.','Press Add duty and name the law or regulation.','Give it an owner and say how you meet it.','Attach or link the evidence.','Review the register at the interval you set.'],
 score='Feeds clauses 6.1.3 (compliance obligations) and 9.1.2 (evaluation of compliance).',start=('Add your first duty','legal.addDuty'),
 tabs={},statuses={'Not started':'Duty listed, no evidence yet.','Met':'Evidence shows the duty is met.','Review due':'The planned review date has passed.'},tips=['Start with health and safety and environmental law for your sites.']),
dict(id='documents',title='Documents, signatures and version control',route='/documents',clauses=['7.5'],module='Documents',
 what='Your controlled library: policies, procedures, records and certificates, each with an owner, versions, approval, signatures, review dates and a full audit trail.',
 steps=['Open Documents. The Overview shows published documents by purpose and your certificates.','Press Add certificate for ISO certificates, insurance and accreditations, with the expiry date.','Use Browse repositories, open a repository and press Upload. Choose the purpose (policy, procedure, process, legal, record) and what it is evidence of.','Send it for approval. A policy, procedure, process or legal document can only be published once someone has approved this version.','To get it signed, open the document and use Request signature: pick the signers; they get reminders on day 3 and 7, and the request expires after 30 days.','When you change it, use Add new version and say what changed. Every earlier version is kept, with who approved it.','Open Audit trail to see every action: uploaded, approved, published, signature requested, signed, new version, moved, binned, with who and when.','Set a review date, or let it follow the folder or repository interval; the owner is reminded before it passes.'],
 score='Documents carries 461 of 1,001 points, the largest area. Certificates and mandatory policies count once they are tagged with their evidence type, approved and in date.',start=('Add a certificate','documents.addCertificate'),
 tabs={'Overview':'Published documents by purpose, certificates, and files from other modules.','Repositories':'Folders, documents, upload and import.','Recycle Bin':'Binned repositories and documents, restorable for 30 days.','Document · Overview':'Status, version, signature progress, review dates, owners.','Document · Request signature':'Invite signers.','Document · Signed document':'Stamped signed copies to preview and download.','Document · Activities':'Comments and actions in plain words.','Document · Versions':'Every version, what changed, who approved it.','Document · Audit trail':'The tamper-evident record of every action.','Document · Compliance Settings':'Which clauses and modules the document supports.'},
 statuses={'Draft':'Not yet approved.','Awaiting approval':'Sent to an approver.','Published':'Approved and visible to the people who need it.','Past review':'Its review date has passed.','Signature pending':'Waiting for signers; reminders go out on day 3 and 7.','Signature expired':'Not signed within 30 days; resend or cancel.','Signed':'Every invited signer has signed this version.'},
 tips=['A document only counts towards your score once it is tagged with what it proves.','Signatures belong to one version: a new version needs signing again.','Nothing is ever overwritten: earlier versions and the audit trail stay for auditors.']),
dict(id='risks',title='Risks',route='/risks',clauses=['6.1','6.1.2'],module='Risks',
 what='Your risk register: raise a risk, score it, give it an owner and treat it. Types: hardware, software, people, premises, organisational and clinical.',
 steps=['Open Risks and press Raise risk.','Describe the risk, choose its type and unit, and score likelihood and impact.','Give it an owner and a review date.','Add actions to treat it; escalate if it needs a decision above the owner.','Mark it mitigated or accepted when you can.'],
 score='Feeds clause 6.1. Risks without a review date keep the clause "In progress".',start=('Set review dates','risks.reviewDate'),
 tabs={'Risks':'The register, with filters by status, type, unit and category.','Categories':'Group risks your way.'},
 statuses={'Open':'Raised and being worked on.','Escalated':'Sent above the owner for a decision; turns the pulse Hazardous.','Mitigated':'Controls bring it to an acceptable level.','Accepted':'Leadership has decided to live with it.'},tips=['Export gives you the register for your auditor.']),
dict(id='incidents',title='Incidents and 5 whys',route='/incidents',clauses=['9.1','10.2'],module='Incidents',
 what='Record what went wrong, investigate it, find the root cause with ALICE\'s 5 whys, and close it with actions.',
 steps=['Open Incidents and press Raise incident.','Set the priority from P1 (act today) to P4 (next review) and the owner.','Press Start investigation.','Use "Run a 5 whys with ALICE" to draft the root cause, then edit it.','Add actions and resolve the incident.'],
 score='Incidents carries 115 points. Investigations closed on time and safety inspections earn them.',start=('Start an investigation','incidents.startInvestigation'),
 tabs={'Incidents':'The register with filters by status, priority, unit and owner.','Categories':'Group incidents your way.'},
 statuses={'P1 to P4':'P1 needs action today; P4 can wait for the next review.','Open':'Not yet resolved.','Escalated':'Needs a decision above the owner.','Resolved':'Closed with actions recorded.'},tips=['Snooze hides a reminder for a set time; it doesn\'t close the incident.']),
dict(id='training',title='Training and competency',route='/training',clauses=['7.2','7.3'],module='Training',
 what='Each role lists the competencies it needs; people inherit them. The matrix shows who holds what, and staff acknowledge policies themselves.',
 steps=['Open Training, then Roles. Add each role and the competencies it needs.','Go to People and give each person their role(s).','Record who holds each competency, with dates, or import them.','Plan sessions for the gaps in Training plan and Sessions.','Use Auditor pack to export evidence for clauses 7.2 and 7.3.'],
 score='Training carries 167 points: mandatory competencies in date and inductions. Nothing counts until roles list the competencies they need.',start=('Set up roles and competencies','training.roles'),
 tabs={'Overview':'Headline figures and audit readiness.','Matrix':'People against competencies.','People':'Everyone and their roles.','Training plan':'What to book next.','Sessions':'Planned and completed sessions.','Courses':'Your course catalogue.','Roles':'Roles and the competencies they need.','Auditor pack':'Evidence export.','Settings':'Reminders and rules.','Change log':'Every change, for auditors.'},
 statuses={'Not set up':'No roles or competencies defined yet.','Fully compliant':'Holds every competency their roles need, all in date.','Due soon':'Expires within 30 days.','Expired':'Past its date; renew it.','Missing':'Required by a role, never recorded.'},tips=['Matrix CSV exports the whole matrix.']),
dict(id='inventory',title='Inventory and inspections',route='/inventory',clauses=['7.1.5','8.1'],module='Inventory',
 what='Every asset, its inspections and calibration, QR labels to scan on site, stock and disposals.',
 steps=['Import your asset register with Data import, or add assets in Asset register.','Set inspection and calibration schedules in Inspections & calibration.','Print QR labels and stick them on the assets.','Record inspection results by scanning the label on site.','Use Auditor pack for evidence.'],
 score='Inventory carries 167 points; PUWER inspections are worth up to 167.',start=('Import your asset register','inventory.import'),
 tabs={'Overview':'Assets and checks at a glance.','Asset register':'Every asset.','Inspections & calibration':'Schedules and results.','QR labels':'Print labels.','Consumables & stock':'Stock levels.','Disposals':'Retired assets.','Compliance map':'Assets against clauses.','Auditor pack':'Evidence export.','Settings':'Rules and reminders.'},
 statuses={'In service':'In use and in date.','Under maintenance':'Being repaired or serviced.','Quarantined':'Out of use until inspected.','Overdue checks':'An inspection or calibration date has passed.'},tips=['Register CSV and Schedule CSV export everything.']),
dict(id='suppliers',title='Suppliers and contractors',route='/suppliers',clauses=['8.4'],module='Suppliers',
 what='Your approved supplier list, their certificates and insurance, evaluations, and chasers sent before anything expires.',
 steps=['Open Suppliers and add your critical suppliers to the ASL (approved supplier list).','Record each supplier\'s documents with expiry dates.','Evaluate them in Evaluations.','Let iMS OS chase them in Communications before documents expire.','Use Auditor pack for clause 8.4.'],
 score='Feeds clause 8.4. Applies to your score when your scope includes contractors or critical suppliers.',start=('Add your critical suppliers','suppliers.add'),
 tabs={'Overview':'Live suppliers and what needs attention.','ASL':'Approved supplier list.','Documents':'Certificates and insurance.','Evaluations':'Supplier reviews.','Communications':'Chasers sent.','Auditor pack':'Evidence export.','Settings':'Rules and reminders.'},
 statuses={'Approved':'Cleared to use.','Conditional':'Usable with conditions or missing documents.','Critical':'Failure would stop your work.'},tips=['Start with the 5 to 10 suppliers you couldn\'t work without.']),
dict(id='audits',title='Audits and management reviews',route='/audits/internal',clauses=['9.2','9.3'],module='Audits',
 what='Plan internal and external audits, carry them out with findings, close them; plan leadership reviews and record decisions.',
 steps=['Open Audits, then Internal, and press Schedule audit. Give it a date, unit and auditor.','Carry it out and record findings, risks and OFIs.','Mark it completed.','Open Reviews, then Schedule, and press Schedule review; choose the interval.','Attach the agenda and mark the review complete with minutes.'],
 score='Audits & reviews carries 56 points.',start=('Schedule an audit with a date','audits.schedule'),
 tabs={},statuses={'Planned':'On the schedule.','Due in 30 days':'Coming up.','Overdue':'The date has passed.','Needs a date':'No date set yet.','Completed':'Carried out and recorded.'},tips=['Every audit needs a date, or it can never be overdue or upcoming.']),
dict(id='kpi-ofi-tasks',title='KPI, OFI and Tasks',route='/kpi-objectives',clauses=['6.2','10.3'],module='Reviews',
 what='Objectives you measure, opportunities for improvement you track, and one action queue for everything.',
 steps=['In KPI/Objectives press Add KPI: one each for quality, safety and the environment.','In OFI press Raise OFI for ideas that would make things better; give each an owner.','Move OFIs from Pending to In progress to Implemented.','In Tasks, filter to "Assigned to me" and clear what\'s due this week.','Create tasks for anything not created by a module.'],
 score='KPIs feed clause 6.2 and OFIs clause 10.3; tasks update the module they came from.',start=('Add three objectives','kpi.add'),
 tabs={'Organisation':'Organisation-wide objectives.','Business units':'Objectives per unit.'},
 statuses={'Pending':'Raised, not started.','In progress':'Being worked on.','Implemented':'Done and in use.','Complete':'Task finished.'},tips=['An OFI is an idea, not a fault: auditors like to see them.']),
dict(id='tender',title='Tender Autopilot',route='/tender',clauses=[],module='Tender',
 what='Import a questionnaire; ALICE drafts every answer from your library and evidence with a confidence score; you review, approve and submit.',
 steps=['Open Tender and press Import questionnaire, or New tender.','Press Draft all: ALICE writes each answer with a confidence score.','Edit any answer, then Accept it.','Approve accepted answers, add pricing, and pass the bid/no-bid gate.','Submit with the auditor pack attached.'],
 score='Uses your score and evidence; doesn\'t change them.',start=('Import a questionnaire','tender.import'),
 tabs={'Inbox':'Active tenders and questionnaires.','Library':'Reusable answers.','Evidence':'Files ALICE can cite.','Facts':'Company facts used in answers.','Audit log':'Who changed what.','Settings':'Rules.','Auditor pack':'Evidence export.'},
 statuses={'Draft':'Written by ALICE, not reviewed.','Accepted':'Reviewed by you.','Approved':'Signed off for submission.'},tips=['"Show me an example" drafts a sample so you can see how it works.']),
dict(id='users',title='Users and roles',route='/users',clauses=[],module='Organisation',
 what='Invite people and give each a role, so managers act and staff acknowledge from their phones.',
 steps=['Open Organisation, then Users, and press Add user.','Enter their work email and choose their role.','They receive an invitation; pending ones are under Invitations.','Give staff their training roles in Training, People.'],
 score='More people involved means evidence arrives without chasing.',start=('Invite your managers','users.add'),
 tabs={'All Users':'Everyone with access.','Invitations':'Invites not yet accepted.'},statuses={'Active':'Has signed in.','Invited':'Invitation sent.'},tips=['People who sign in with the same Microsoft or Google domain can be added automatically.']),
dict(id='data-import',title='Data import',route='/data-import',clauses=[],module='Organisation',
 what='Bring your spreadsheets in: assets, people, risks and more, in four steps.',
 steps=['Open Data import and choose what you are importing (Configure).','Upload your CSV and match its columns to iMS fields (Map).','Check the rows that need fixing (Validate).','Start the import; it runs in the background (Migrate).'],
 score='Imported records count as soon as they carry the evidence the score needs.',start=('Import a spreadsheet','import.start'),tabs={},statuses={'Configure':'Choose the module.','Map':'Match columns.','Validate':'Fix bad rows.','Migrate':'Import running.'},tips=['Export a sample first to see the expected columns.'])]
for m in M:
    m['video']=f"iMS-OS-guide-{m['id']}.mp4"
    out={k:m[k] for k in ['id','title','route','module','clauses','what','score','tabs','statuses','tips','video']}
    out['start']={'label':m['start'][0],'target':m['start'][1]}
    out['guideSteps']=[{'h':'What it does','body':m['what']},{'h':'Standards it covers','clauses':m['clauses']},{'h':'How it scores','body':m['score']},{'h':'Start here','action':out['start']}]
    out['howTo']=m['steps']
    json.dump(out,open(f"learn/modules/{m['id']}.json",'w'),indent=2,ensure_ascii=False)
    md=[f"# {m['title']}","",m['what'],""]
    if m['clauses']: md+=[f"**Standards:** ISO {', '.join(m['clauses'])}",""]
    md+=["## Step by step",""]+[f"{i+1}. {s}" for i,s in enumerate(m['steps'])]+[""]
    if m['tabs']: md+=["## The tabs",""]+[f"- **{k}:** {v}" for k,v in m['tabs'].items()]+[""]
    if m['statuses']: md+=["## What the statuses mean",""]+[f"- **{k}:** {v}" for k,v in m['statuses'].items()]+[""]
    md+=["## How it affects your score","",m['score'],"","## Tips",""]+[f"- {t}" for t in m['tips']]+["",f"Video: {m['video']} (about 1 minute, with subtitles). Still stuck? Ask ALICE, or email hello@imssystems.tech."]
    open(f"learn/guides/{m['id']}.md",'w').write("\n".join(md)+"\n")
gl={}
for m in M:
    for k,v in m['statuses'].items(): gl.setdefault(k,{'term':k,'definition':v,'modules':[]})['modules'].append(m['id'])
gl.update({'Verified evidence':{'term':'Verified evidence','definition':'The share of your points checked at source (a register, a connected system or an auditor) rather than uploaded by hand. Below 50% your score cannot pass 749.','modules':['score']},
 'Escalated risks':{'term':'Escalated risks','definition':'Risks sent above the owner for a decision; they turn the pulse Hazardous.','modules':['risks']},
 'Pulse':{'term':'Organisational pulse','definition':'Overall posture from every module: escalated risks, open incidents and non-compliant suppliers.','modules':['dashboard']}})
json.dump(sorted(gl.values(),key=lambda x:x['term']),open('learn/glossary.json','w'),indent=2,ensure_ascii=False)
idx=[{'kind':'guide','id':m['id'],'title':m['title'],'summary':m['what'],'route':m['route']} for m in M]+[{'kind':'term','id':g['term'],'title':g['term'],'summary':g['definition']} for g in gl.values()]
json.dump(idx,open('learn/index.json','w'),indent=2,ensure_ascii=False)
json.dump(M,open('modules_all.json','w'),ensure_ascii=False)
print(len(M),'modules',len(gl),'terms')
