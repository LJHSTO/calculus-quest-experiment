"""Build the commentable teacher edition from the questionnaire and the current platform catalogue."""
import argparse
import json
import re
from pathlib import Path

from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from study_doc_layout import R, O, create, table, question, p

STUDY_URL = 'https://edu-foundation.ecnu.edu.cn/calculus_quest/flow-test'
TITLE = '知点学习实验 · 教师审阅稿'
INK, BLUE, TEAL = '24364F', '224B88', '12665F'

def heading(doc, title, depth=1, separate=False):
    line = doc.add_heading(title, depth)
    line.paragraph_format.page_break_before = False
    if separate:
        line.paragraph_format.space_before = Pt(17)
    return line

def label(doc, copy):
    line = doc.add_paragraph()
    line.paragraph_format.space_before = Pt(5)
    line.paragraph_format.space_after = Pt(3)
    line.paragraph_format.keep_with_next = True
    run = line.add_run(copy)
    run.bold = True
    run.font.color.rgb = RGBColor.from_string(TEAL)
    return line

def jump(doc, title, address):
    para = doc.add_paragraph()
    ext = OxmlElement('w:hyperlink')
    ext.set(qn('r:id'), doc.part.relate_to(address, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', is_external=True))
    run = OxmlElement('w:r')
    style = OxmlElement('w:rPr')
    for tag,val in [('color',BLUE),('u','single')]:
        el = OxmlElement('w:'+tag); el.set(qn('w:val'),val); style.append(el)
    run.append(style)
    txt = OxmlElement('w:t'); txt.text=title; run.append(txt); ext.append(run); para._p.append(ext)

def grid(doc, headings, rows, widths):
    t = table(doc,[headings,*rows],widths)
    for i,row in enumerate(t.rows):
        for j,cell in enumerate(row.cells):
            pr = cell._tc.get_or_add_tcPr()
            sh = pr.find(qn('w:shd'))
            if sh is None:
                sh = OxmlElement('w:shd'); pr.append(sh)
            sh.set(qn('w:fill'), 'DEEAF7' if i==0 else ('EDF5F4' if j==0 else 'FFFFFF'))
            for para in cell.paragraphs:
                for run in para.runs:
                    run.font.color.rgb = RGBColor.from_string(BLUE if i==0 else INK)
                    run.bold = i==0 or j==0
    return t

def setup(doc):
    for name,size,color in [('Title',25,BLUE),('Heading 1',19,BLUE),('Heading 2',14,TEAL)]:
        st = doc.styles[name]; st.font.color.rgb=RGBColor.from_string(color); st.font.size=Pt(size)
        st.paragraph_format.space_before=Pt(10); st.paragraph_format.space_after=Pt(5)
    doc.styles['Normal'].font.size=Pt(10.8)
    doc.styles['Normal'].font.color.rgb=RGBColor.from_string(INK)
    doc.styles['Normal'].paragraph_format.space_after=Pt(4)
    doc.styles['Normal'].paragraph_format.line_spacing=1.12

def flow(doc,cat):
    heading(doc,'一、实验流程')
    p(doc,'学生在函数、极限和连续的六个知识点上使用 AI 学习伙伴“知点”。我们想知道，让学生自己设置知点如何帮忙，再让他们看见设置与学习经历的联系，能否帮助他们在三天后的新任务中决定何时求助、何时自己试。')
    jump(doc,'打开学校教师审阅页，查看课件、试题与评分规则',STUDY_URL)
    p(doc,'在飞书中选中题干、选项、图或评分句即可批注。学校审阅页可以保存建议、查看历史记录及签名。')
    heading(doc,'三组学生分别会经历什么',2)
    grid(doc,['组别','开始学习前','中段与结束时'],[
        ['A　固定配置','认识六项功能，查看统一设置。','按一句指引自行回想；中段回到课程。'],
        ['B　自主配置＋关联回顾','从相同默认值出发，自行保留或修改。','看知识点答题表和个人时间轴；中段可以保持或调整设置。'],
        ['C　自主配置＋自行回顾','和 B 组有相同的设置选项。','按与 A 相同的指引自行回想；中段与 B 在相同时点作配置决定。']],[1.7,2.4,2.9])
    p(doc,'三组都可以主动提问、拒绝邀请、结束帮助。六个知识点、形成性检测和独立测验相同。')
    heading(doc,'当天 90 分钟，三天后约 30 分钟',2)
    grid(doc,['环节','参与者依次做什么','时间预算'],cat['overview']['schedule'],[1.05,5.05,.9])
    heading(doc,'研究问题与结果指标',2)
    grid(doc,['想回答的问题','比较与证据'],[
        ['关联回顾有没有帮助？','主要比较 B 与 C。72 小时后做两道新任务，每题按决定依据、实际行动和根据新结果更新决定各评 0–2 分，两题合计 0–12 分。两组的差异包含系统提供的回顾材料和呈现方式。'],
        ['开放配置有哪些收益与成本？','C 与 A 比较开放配置的总体效果，B 与 A 比较完整方案。看数学后测和保持、自主与能力需要满足、实际耗时。只有 B/C 评价配置负担。'],
        ['哪段经历让学生保持或调整设置？','把六维配置、当时出现的帮助、学生的回应和可选理由按人、按阶段连起来。主动拒绝、有依据地保持原设置也纳入过程分析。']],[2,5])
    p(doc,'数学 X/Y 卷交叉平衡。主要分析保留随机组别，按数学前测及卷序调整，报告 B−C 分差与 95% 置信区间。两名评分者在看不到组别的条件下独立评分，报告一致性，分歧由第三人裁决。次要比较按结果类别作 Holm 校正。数学近迁移、单道配置情境和任务信心分别作探索性分析。')

def response(q):
    opts=q.get('options') or q.get('responseLabels') or []
    vals=[(v.get('label',v.get('text','')) if isinstance(v,dict) else v) for v in opts]
    if vals[:2]==['完全不符合','比较不符合']: out='五级符合程度'
    elif vals[:2]==['完全没有把握','把握较小']: out='五级把握程度'
    else: out=' ／ '.join(vals) if vals else '文字填写'
    if q.get('allowNotApplicable'): out+='；另可选“'+q['notApplicableLabel']+'”'
    if q.get('type')=='multi_choice':out='可多选。'+out
    return out

def surveys(doc, by, source, reg, urls):
    heading(doc,'二、问卷',separate=True)
    p(doc,'按学生实际遇到的顺序审阅。题号沿用问卷原稿。“本次施测”使用学校平台当前的题干和选项；标有“原稿保留”的题供核对原设计，不计入这一轮的作答题数。')
    heading(doc,'问卷一　报名与知情同意',2)
    p(doc,'报名时填写。研究团队核对资格、通知入选者，以 CQ 编号关联后续任务。')
    for s in reg['consent']:
        if s.startswith('第一阶段为首日线下'):s='第一阶段为首日线下学习活动，预计 90 分钟以内。'
        if s.startswith('第二阶段安排'):s='第二阶段安排在首日数学后测结束约 72 小时后，预计约 30 分钟。'
        if s.startswith('研究数据的保存期限为'):s='数据保存期限待研究团队补明。保存期届满后，将按团队确定的数据管理安排删除或匿名化处理。电子签名及其他第三方平台记录，还将按所使用平台的存储规则管理。'
        if re.match(r'^[一二三四五六七八九十]+、',s):label(doc,s.split('、',1)[1])
        else:p(doc,s)
    lab=reg['registration']
    for start,end,caption in [(1,7,'阅读说明与资格筛查'),(8,14,'报名信息与本人签署')]:
        label(doc,caption)
        rows=[]
        for i in range(start,end+1):
            code=f'R{i:02}'; kind,ask,opts,show=lab[code]
            if code=='R05':show='必答。按招募前确定的学习经历标准核验。'
            rows.append([code+'\n'+kind,ask,opts,show])
        grid(doc,['题号与用途','题目','题型与选项','填写安排'],rows,[1,2.05,2.45,1.5])
    p(doc,'提交后告知报名者留意筛选结果和活动安排。报名问卷中的姓名、联系方式和签名用于参与联系，评分材料使用研究编号。')
    base=by['baseline-survey']['items'];post=by['final-survey']['items'];follow=by['followup-survey']['items']
    mapping=dict(zip(['B06','B05','B10','学习前预期','B07','B08','B09'],base))
    mapping.update(dict(zip(['P01','P02','P03','P04','P05','P06','P07','P08','P11','P12','P13','P20','P39','P40','P17','P18','P19','P14','P15','P16','P41','P42'],post)))
    mapping.update(dict(zip(['F01','F03','F02','F04','F05','F06'],follow)))
    def block(title,ids):
        label(doc,title); rows=[]
        for code in ids:
            q=mapping.get(code)
            kind,ask,opts,who=source.get(code,['主动帮助的原有预期','','',''])
            if q:
                ask=q['text'];opts=response(q)
                flag='本次施测 · '+('B/C' if q.get('reviewGroup')=='B C' or q.get('appliesTo')==['B','C'] else '三组')
                if code in ('F02','F03'):flag='有额外学习时'
                if code=='F06':flag='有影响时，选填'
            else:flag='原稿保留'
            if q and code.startswith('P') and code in ('P01','P02','P03','P04'):kind='自主需要满足'
            meaning=kind if code!='学习前预期' else '初次使用前的预期'
            rows.append([code+'\n'+flag,ask,opts,meaning])
        grid(doc,['题号与安排','学生看到的题目','作答方式','这题了解什么'],rows,[1.13,2.75,2.05,1.07])
    def codes(letter,a,b):return [f'{letter}{i:02}' for i in range(a,b+1)]
    heading(doc,'问卷二　学习前背景与 AI 经验',2,True)
    p(doc,'同意参加后、数学前测和功能介绍前填写。三组各答 7 项。三道信心题前后用同一句话，问学生有多大把握，不要求先解数学题。')
    label(doc,'问卷共用的两种量尺')
    p(doc,'五级把握程度　完全没有把握／把握较小／有一些把握／把握较大／很有把握。\n五级符合程度　完全不符合／比较不符合／一般／比较符合／完全符合。')
    block('背景与既往经历',codes('B',1,6))
    block('独立完成学习任务的把握',codes('B',7,9))
    block('主动帮助经验与原有预期',['B10','学习前预期']+codes('B',11,16))
    heading(doc,'问卷三　当天学习体验',2,True)
    p(doc,'独立后测及最终回顾后填写一次。A 组 19 题，B/C 各 22 题。四道自主需要满足题、四道能力需要满足题分别取均分。三道任务信心题与学习前逐项配对；实际求助调节见三天后的行为任务。')
    for title,a,b in [('自主与能力需要满足',1,8),('学习内容和使用体验',9,13),('六项设置与任务信心',14,19),('帮助中的决定与思考',20,23),('表达需要与控制感',24,28),('计划、检查和调整',29,31),('知点怎样提供帮助',32,37),('回顾体验与功能识别',38,42)]:block(title,codes('P',a,b))
    p(doc,'自主、能力条目依据 BPNSFS 的两个正向分量表作学习情境改写。任务信心依据 Bandura 的任务特定自我效能测量原则。证据核查与元认知参考 MSLQ，主动表达需要参考能动参与研究。逐维体验和控制感题取自知点的具体操作。')
    for i in [2,3]:jump(doc,urls[i]['title'],urls[i]['url'])
    heading(doc,'问卷四　三天后随访',2,True)
    p(doc,'保持、近迁移、两道行为调节及配置情境全部结束后填写。正式随访有 3 个核心问题，按实际经历追加时长、资源或情况说明；开放说明可以留空。')
    block('自上次学习以来及本次作答条件',codes('F',1,6))
    block('三天后的回想与使用意向',codes('F',7,13))

def platform(doc, cat, by, photo_dir):
    heading(doc,'三、平台功能与课件目录',separate=True)
    heading(doc,'学生怎样开始一节课',2)
    p(doc,'先跟随高亮指引找到学习路径、互动课件和“知点”。进入知识点后，学生可以听讲解、试一种核心互动，再做两道形成性检测。四类互动都可以打开，学生按需要探索，其余三类不作为完成本节的条件。')
    points=[k for k in cat['courseware'] if k['studyMaterial']]
    for stage,start in [('第一阶段　函数、坐标与图像',0),('第二阶段　极限与连续',3)]:
        label(doc,stage)
        rows=[]
        for k in points[start:start+3]:
            lessons=k['resources']
            rows.append([k['title'],lessons[0]['teachingContext']['task'],
                         '\n'.join(['动手调一调　'+lessons[0]['title'].split('：')[-1],'找错并改正　'+lessons[2]['title'].split('：')[-1],'知识怎么连　'+lessons[1]['title'].split('：')[-1],'换个角度看　'+lessons[3]['title'].split('：')[-1]])])
        grid(doc,['知识点','学生亲手做什么','可选互动'],rows,[1.23,2.9,2.87])
    heading(doc,'知点怎样介入，学生怎样回应',2)
    p(doc,'例如学生连着两次没有完成当前任务。系统先看困难线索够不够，再按当时的设置决定什么时候提示、先说什么、放在哪里以及要不要先征求同意。正在阅读或拖动滑块的学生可以继续自己的操作。')
    grid(doc,['六项设置','它改变什么','学生能看到的例子'],[[q['label'],q['meaning'],q['example']] for q in by['common-introduction']['items']],[1.4,2.8,2.8])
    p(doc,'收到邀请后，学生可以打开帮助或继续自己做。打开帮助时看到与当前任务有关的一步线索，可以回课件试、请知点换一种讲法、做一道独立检查，或结束这轮帮助。复盘形成性错题时，先处理正在讨论的题，再进入下一题。')
    label(doc,'三组共同完成的操作核对')
    rows=[]
    for q in by['onboarding-checks']['items']:
        rows.append([q['text'],'\n'.join(x['label'] for x in q['options']),next(x['label'] for x in q['options'] if x['value']==q['correctValue'])])
    grid(doc,['学生看到的问题','选项','正确操作'],rows,[2.12,2.65,2.23])
    heading(doc,'关联回顾　把一轮帮助连起来看',2,True)
    p(doc,'B 组打开中段回顾，先看到已经做过的三个知识点。每个知识点一行，两道形成性检测分别显示首次结果，帮助后的独立检查列在右边。最终回顾再加入后来学过的内容。')
    doc.add_picture(str(photo_dir/'results.png'),width=Inches(6.7))
    p(doc,'中段示例。第一行两道检测都答对，另有一次独立检查答对；第二行一对一错，当时没有独立检查。',True)
    label(doc,'沿时间轴看“输入、输出和函数规则”的同一轮帮助')
    doc.add_picture(str(photo_dir/'radar.png'),width=Inches(6.7))
    p(doc,'时间轴的配置节点。每条轴对应一个设置，右边写明所选内容。读图时看六个选择，圆点的远近代表菜单中的位置。',True)
    grid(doc,['示例时间','谁做了什么','这一步能看到的记录'],[
        ['起点','学生保存设置','选择等当前小步结束，先问，再在任务旁给一条线索。'],
        ['约 2 分钟后','知点发出邀请','本任务已有两次尝试未达到要求。邀请对应上面刚生效的配置。'],
        ['同一分钟','学生接受邀请','回应和邀请标在同一知识点、同一轮。'],
        ['约 3 分钟后','知点显示第一条线索','请学生选一个旧记录之外的输入，比较两条规则的输出。'],
        ['约 5 分钟后','学生独立检查','新题首次答对。随后两道形成性检测的结果也各自保留。'],
        ['另一个知识点','学生拒绝下一次邀请','“坐标点与函数图像”留下拒绝记录；该次没有独立检查。']],[1.15,1.9,3.95])
    p(doc,'上图和时间表取自平台的教师预览示例。学生打开回顾时即可顺着读，无须逐个点亮节点。A/C 在相同时点看到一句回想指引。中段只有 B/C 作配置决定，可选保持或调整；A 可直接继续。')
    label(doc,'B/C 中段决定后的选填题')
    p(doc,by['midpoint-survey']['items'][0]['text'])

def append_bank(doc,by):
    heading(doc,'四、数学测验、调节任务与支架题库',separate=True)
    p(doc,'本章按试卷和用途分节。每道题下都有章节、知识点、原题选项及参考答案；简答和调节任务附评分依据。研究当天的前后测独立进行，完成三天后的测量后统一开放解析。')
    parts=[
        ('form-x','数学前后测 · X 卷','与 Y 卷使用同一蓝图。每人前测用一卷、后测换另一卷。六道单选各 1 分，两道简短推理各 2 分，共 10 分。','X'),
        ('form-y','数学前后测 · Y 卷','按组内分配的 XY 或 YX 卷序使用，题型和总分同 X 卷。','Y'),
        ('formative','学习中的形成性检测','每个知识点两道，三组共同完成。后续回顾中的“首次检测”取自这 12 题。','形成'),
        ('retention','三天后 · 数学保持','每个知识点一道，先于近迁移及调节任务。每题均可选“暂不作答”。','保持'),
        ('transfer','三天后 · 数学近迁移','三个新情境分别考察函数对应、变化证据和连续性。每题均可选“暂不作答”。','迁移'),
        ('regulation','三天后 · 行为调节与配置情境','前两项使用共同的操作界面和固定线索，分别记录数学作答和调节表现。第三项请学生为他人提出配置安排，按 0–6 分单列。','调节'),
        ('support-checks','帮助后独立检查 · 六个知识点的共同题池','每个知识点 8 道，共 48 道。学生需要检查这轮帮助是否足够时，平台从题池选用新题。','支架'),
        ('targeted-checks','帮助后独立检查 · 对应形成性错题的题池','12 道形成性检测各有 4 道对应检查，共 48 道。根据当前错题选用。','错题检查')]
    for sid,title,lead,short in parts:
        section=by[sid]; heading(doc,title,2,sid!='form-x'); p(doc,lead)
        for i,q in enumerate(section['items'],1):
            line=f'{short} {i:02}　'+q['reviewChapter']+' › '+q['reviewKnowledge']
            label(doc,line)
            if q.get('title') and q.get('context'):label(doc,q['title'])
            question(doc,q)
            if q.get('commentPrompt') and q.get('rubric') and q.get('type')=='short_answer':
                p(doc,q['commentPrompt'],True)

def build_review(catalog=None,output=None):
    catalog=Path(catalog or R/'tmp/review-r33/current-local.json')
    cc=json.loads(catalog.read_text()); cat=cc.get('data',cc)
    by={s['id']:s for s in cat['sections']}
    source=json.loads((O/'questionnaire-source-rows.json').read_text());reg=json.loads((O/'registration-source.json').read_text())
    assert len(source)==71 and len(reg['registration'])==14
    doc=create(TITLE,'实验流程、问卷、平台功能和完整测量题库');setup(doc)
    flow(doc,cat); surveys(doc,by,source,reg,cat['overview']['sources']);platform(doc,cat,by,O/'screenshots'/'教师审阅');append_bank(doc,by)
    target=Path(output or O/'实验流程与题目问卷审阅册.docx');doc.save(target)
    return target

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--catalog');parser.add_argument('--output');args=parser.parse_args()
    print(build_review(args.catalog,args.output))
