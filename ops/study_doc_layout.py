import json,re
from pathlib import Path
from docx import Document
from docx.shared import Inches,Pt,RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
R=Path('/Users/lian/Project/calculus-quest-proactive'); W=R/'tmp/review-docx-r31'; O=R/'research/teacher-review-current'; C=json.loads((W/'catalog.json').read_text()); V=C['overview']
FONT='Arial Unicode MS'
def create(title,subject):
 d=Document();s=d.sections[0];s.page_width=Inches(8.5);s.page_height=Inches(11);s.top_margin=Inches(.7);s.bottom_margin=Inches(.65);s.left_margin=s.right_margin=Inches(.75)
 for st in d.styles:
  if st.type==1:
   st.font.name=FONT;st.font.color.rgb=RGBColor(0,0,0);r=st._element.get_or_add_rPr();f=r.get_or_add_rFonts()
   for a in list(f.attrib):
    if 'Theme' in a:del f.attrib[a]
   for k in ['ascii','hAnsi','eastAsia','cs']:f.set(qn('w:'+k),FONT)
   for b in list(st._element.iter(qn('w:pBdr'))):b.getparent().remove(b)
 d.styles['Normal'].font.size=Pt(11);pf=d.styles['Normal'].paragraph_format;pf.space_after=Pt(6);pf.line_spacing=1.18
 for n,size in [('Title',23),('Heading 1',17),('Heading 2',13),('Heading 3',11.5)]:d.styles[n].font.size=Pt(size);d.styles[n].paragraph_format.space_after=Pt(7)
 d.core_properties.title=title;d.core_properties.subject=subject;d.core_properties.author='Calculus Quest 研究项目'
 hd=s.header.paragraphs[0];hd.text=title;hd.runs[0].font.size=Pt(9);hd.runs[0].font.color.rgb=RGBColor.from_string('000000')
 ft=s.footer.paragraphs[0];ft.alignment=2;r=ft.add_run('第 ');f=OxmlElement('w:fldSimple');f.set(qn('w:instr'),'PAGE');ft._p.append(f);ft.add_run(' 页')
 d.add_paragraph(title,'Title');return d

def p(d,text,small=False):
 x=d.add_paragraph(str(text));
 if small:
  for r in x.runs:r.font.size=Pt(10)
 return x

def h(d,text,level=1,new=False):
 x=d.add_heading(re.sub(r'[^\w\s]', ' ', text, flags=re.UNICODE),level)
 if new:x.paragraph_format.page_break_before=True
 return x

def table(d,rows,widths=None):
 t=d.add_table(rows=0,cols=len(rows[0]));t.style='Table Grid'
 borders=OxmlElement('w:tblBorders')
 for edge in ['top','left','bottom','right','insideH','insideV']:
  border=OxmlElement('w:'+edge);border.set(qn('w:val'),'single');border.set(qn('w:sz'),'4');border.set(qn('w:color'),'D9D9D9');borders.append(border)
 t._tbl.tblPr.append(borders)
 if widths:
  t.autofit=False
  for c,w in zip(t.columns,widths):c.width=Inches(w)
 for ri,row in enumerate(rows):
  cells=t.add_row().cells;pr=t.rows[-1]._tr.get_or_add_trPr();pr.append(OxmlElement('w:cantSplit'))
  if ri==0:pr.append(OxmlElement('w:tblHeader'))
  for ci,(cell,v) in enumerate(zip(cells,row)):
   if widths:cell.width=Inches(widths[ci])
   cell.vertical_alignment=1;cell.text=str(v);tc=cell._tc.get_or_add_tcPr();mar=OxmlElement('w:tcMar')
   for edge in ['top','bottom','left','right']:
    x=OxmlElement('w:'+edge);x.set(qn('w:w'),'70');x.set(qn('w:type'),'dxa');mar.append(x)
   tc.append(mar)
   if ri==0:
    sh=OxmlElement('w:shd');sh.set(qn('w:fill'),'EEEEEE');tc.append(sh)
   for para in cell.paragraphs:
    para.paragraph_format.space_after=Pt(3);para.paragraph_format.line_spacing=1.12
    for r in para.runs:r.font.size=Pt(10.5);r.bold=ri==0
 d.add_paragraph().paragraph_format.space_after=Pt(1);return t

def link(d,label,url):
 x=d.add_paragraph();r=x.add_run(label+'：');r.bold=True
 hyp=OxmlElement('w:hyperlink');rid=d.part.relate_to(url,'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',is_external=True);hyp.set(qn('r:id'),rid);rr=OxmlElement('w:r');pr=OxmlElement('w:rPr');co=OxmlElement('w:color');co.set(qn('w:val'),'205B8D');pr.append(co);rr.append(pr);tx=OxmlElement('w:t');tx.text=url;rr.append(tx);hyp.append(rr);x._p.append(hyp)

def text(v):
 if v is None:return ''
 if isinstance(v,str):return v
 if isinstance(v,(float,int)):return str(v)
 if isinstance(v,list):return '；'.join(text(x) for x in v)
 return '；'.join(text(x) for k,x in v.items() if k not in ['id','version','source','instrumentVersion'])

def figure(d,q):
 if q.get('table'):table(d,q['table'])
 f=q.get('figure')
 if f and f.get('src'):
  fp=R/'tmp/review-docx-current/figures'/(Path(f['src']).stem+'.png')
  if fp.exists():d.add_picture(str(fp),width=Inches(5.9))
  if f.get('caption'):p(d,f['caption'],True)

def rubric(d,r):
 if not r:return
 p(d,'评分依据').runs[0].bold=True
 if isinstance(r,list):
  for x in r:p(d,('分值'+str(x.get('points'))+'：' if 'points' in x else '')+text(x.get('criterion',x)))
 elif isinstance(r,dict) and r.get('criteria'):
  for c in r['criteria']:
   p(d,c['label'])
   for i,v in enumerate(c['levels']):p(d,str(i)+'分：'+v)
  if r.get('guide'):p(d,'评阅提示：'+r['guide'])
  for k,v in r.get('mathKeys',{}).items():p(d,('初次尝试' if k=='initial' else '新题检查')+'答案：'+v['answer']+'。'+v['analysis'])
  if r.get('scoringProcedure'):p(d,r['scoringProcedure'])
  for a in r.get('scoringAnchors',[]):p(d,a['case']+'：'+a['example']+'。'+a['rule'])
  for key,value in r.get('dimensionEvidence',{}).items():p(d,key+'：'+value)
  if r.get('missingPolicy'):p(d,r['missingPolicy'])
 else:p(d,text(r))

def question(d,q,seen_context=None):
 context=q.get('context')
 if context and context!=seen_context:p(d,context)
 qq=q.get('question');core=qq if isinstance(qq,dict) else q
 body=(qq.get('prompt') if isinstance(qq,dict) else qq) or q.get('prompt') or q.get('text') or (q.get('title') if not q.get('phase') else None)
 if q.get('phases'):body=None
 if body and body!=context:p(d,body)
 if not q.get('phases'):figure(d,core)
 opts=None if q.get('phases') else (core.get('options') or q.get('options'))
 option_texts=[((str(i+1)+' '+o) if isinstance(o,str) else ((str(o.get('value')) if re.match(r'^[A-E]$',str(o.get('value',''))) else str(i+1))+' '+str(o.get('label',o.get('text',''))))).replace('__unknown__','不会').replace('__skip__','跳过') for i,o in enumerate(opts or [])]
 if sum(map(len,option_texts))<=180 and option_texts:p(d,'；  '.join(option_texts))
 else:
  for value in option_texts:p(d,value).paragraph_format.space_after=Pt(1)
 if q.get('responseLabels') and not opts:p(d,'回答选项：'+' ／ '.join(q['responseLabels']))
 if q.get('scale') and not q.get('responseLabels') and not opts and q['scale'] not in ['单选','开放填写']:p(d,'量尺：'+q['scale'])
 if q.get('optional'):p(d,'此项选填。',True)
 if q.get('type')=='multi_choice':p(d,'可多选。'+('没有使用与不愿回答须单独选择。' if q.get('exclusiveOptions') else ''),True)
 if q.get('source'):p(d,'依据：'+q['source'],True)
 if q.get('showIf'):
  cond=q['showIf'];source=next((a for s in C['sections'] for a in s['items'] if a['id']==cond['id']),None)
  if source:p(d,'显示条件：在“'+source['text']+'”选择'+('或'.join('“'+source['options'][v-1]+'”' for v in cond.get('values',[cond.get('value')])))+'时出现。',True)
 if q.get('allowNotApplicable'):p(d,'不适用选项：'+q['notApplicableLabel'])
 if q.get('referenceAnswer'):p(d,'参考答案：'+q['referenceAnswer'])
 elif 'answer' in q:
  answers=q['answer'] if isinstance(q['answer'],list) else [q['answer']];labels=[]
  for answer in answers:
   match=next((o for o in (opts or []) if isinstance(o,dict) and str(o.get('value'))==str(answer)),None)
   labels.append((((str(answer)+' · ') if re.match(r'^[A-E]$',str(answer)) else '')+match.get('label','')) if match else text(answer))
  p(d,'参考答案：'+'；'.join(labels))
 if q.get('analysis') and q.get('analysis')!=q.get('referenceAnswer'):p(d,'解析：'+q['analysis'])
 if q.get('example'):p(d,'操作例子：'+q['example'])
 if q.get('invitation'):p(d,q['invitation'])
 if q.get('help'):p(d,'线索：'+q['help']['text'])
 if q.get('actions'):p(d,'可执行的操作　'+' ／ '.join(action['label'] for action in q['actions']))
 for phase in q.get('phases',[]):
  name={'attempt':'初次尝试','support':'决定与行动','check':'新题独立检查','reflect':'根据新结果更新决定'}[phase['phase']]
  p(d,name+(' · 线索'+str(phase['level']) if phase['phase']=='support' else '')).runs[0].bold=True;question(d,phase,context)
  for key in ['choices','decisions']:
   if phase.get(key):p(d,'选择：'+' / '.join(x['label'] for x in phase[key]))
  if phase['phase']=='support' and phase.get('level')==1:p(d,'先保存行动前的决定理由，再实际查看线索、核对原题或结束帮助。自己核对需填写原题新答案与依据；使用线索或结束帮助分支直接进入新题，不重复填处理原题的说明。之后收起材料，进入新题检查。')
  if phase['phase']=='attempt':p(d,phase.get('reasonPrompt','请说明判断依据。')+'　'+' ／ '.join(a['label'] if isinstance(a,dict) else str(a) for a in phase.get('confidenceOptions',[])))
  if phase['phase']=='reflect':p(d,'说明新题里哪一点已想清楚，或还不确定，以及这怎样影响下一步；可以用短语或数式。')
  if phase['phase']=='check':p(d,'填写这道新题的判断依据。提交后给各组相同的对错回执，再进入后续决定；完整解析在全部测量结束后开放。')
 if q.get('dimensions'):
  table(d,[['设置','当前情况','可讨论选项']]+[[x['label'],next(o[1] for o in x['options'] if o[0]==q['currentSettings'][x['id']]),' / '.join(o[1] for o in x['options'])] for x in q['dimensions']],[1.1,2.5,3.4]);p(d,'补充：哪些具体情况支持你的安排？下一次观察什么，出现什么情况时重新考虑？若选择调整，最多选一至两项。')
 rubric(d,q.get('rubric'))

