"""Render the teacher protocol as a concise editable Word review document."""
from pathlib import Path
import json
from docx import Document
from docx.shared import Cm, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'research/teacher-review-r26-20261116'
content=json.loads((OUT/'protocol-content.json').read_text())
doc=Document()
section=doc.sections[0]
section.page_width=Cm(21);section.page_height=Cm(29.7)
section.top_margin=Cm(1.8);section.bottom_margin=Cm(1.8)
section.left_margin=Cm(2.0);section.right_margin=Cm(2.0)
for name in ['Normal','Title','Subtitle','Heading 1','Heading 2']:
    style=doc.styles[name];style.font.name='Arial Unicode MS';style.font.color.rgb=RGBColor(0,0,0);style.font.underline=False
    fonts=style.element.get_or_add_rPr().get_or_add_rFonts()
    for key in list(fonts.attrib):
        if 'Theme' in key:del fonts.attrib[key]
    for kind in ['ascii','hAnsi','eastAsia','cs']:fonts.set(qn('w:'+kind),'Arial Unicode MS')
for style in doc.styles:
    for border in list(style.element.iter(qn('w:pBdr'))):border.getparent().remove(border)
normal=doc.styles['Normal'];normal.font.size=Pt(10.5)
normal.paragraph_format.line_spacing=1.35
normal.paragraph_format.space_after=Pt(7)
doc.styles['Title'].font.size=Pt(21)
doc.styles['Title'].paragraph_format.space_after=Pt(10)
doc.styles['Subtitle'].font.size=Pt(10)
doc.styles['Heading 1'].font.size=Pt(16)
doc.styles['Heading 1'].paragraph_format.space_before=Pt(4)
doc.styles['Heading 1'].paragraph_format.space_after=Pt(12)

def paragraph(text,small=False):
    p=doc.add_paragraph(text)
    if small:
        for r in p.runs:r.font.size=Pt(9)
    return p

def table(data):
    t=doc.add_table(rows=1, cols=len(data['headers']))
    t.alignment=WD_TABLE_ALIGNMENT.CENTER;t.autofit=False
    n=len(data['headers']);widths={2:[6.0,11.0],3:[2.7,7.3,7.0]}[n]
    props=t._tbl.tblPr
    borders=OxmlElement('w:tblBorders')
    for edge in ['top','left','bottom','right','insideH','insideV']:
        b=OxmlElement('w:'+edge);b.set(qn('w:val'),'single');b.set(qn('w:sz'),'4');b.set(qn('w:color'),'D9D9D9');borders.append(b)
    props.append(borders)
    for i,w in enumerate(widths):t.columns[i].width=Cm(w)
    for i,h in enumerate(data['headers']):t.rows[0].cells[i].text=h
    repeat=OxmlElement('w:tblHeader');t.rows[0]._tr.get_or_add_trPr().append(repeat)
    for row in data['rows']:
        cells=t.add_row().cells
        for i,value in enumerate(row):cells[i].text=value
    for ri,row in enumerate(t.rows):
        for i,c in enumerate(row.cells):
            c.width=Cm(widths[i]);c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
            pr=c._tc.get_or_add_tcPr();m=OxmlElement('w:tcMar')
            for e in ['top','bottom','left','right']:
                x=OxmlElement('w:'+e);x.set(qn('w:w'),'90');x.set(qn('w:type'),'dxa');m.append(x)
            pr.append(m)
            if ri==0:
                shade=OxmlElement('w:shd');shade.set(qn('w:fill'),'E8EEF4');pr.append(shade)
            for p in c.paragraphs:
                p.paragraph_format.space_after=Pt(2);p.paragraph_format.space_before=Pt(2);p.paragraph_format.line_spacing=1.2
                for r in p.runs:r.font.size=Pt(9.5);r.bold=ri==0
    doc.add_paragraph().paragraph_format.space_after=Pt(0)

for i,page in enumerate(content['pages']):
    if i:doc.add_page_break()
    else:
        doc.add_paragraph(content['title'],'Title')
        doc.add_paragraph(content['subtitle'],'Subtitle')
    doc.add_heading(f'{i+1} {page["title"]}',1)
    for text in page.get('paragraphs',[]):paragraph(text)
    if page.get('table'):table(page['table'])
    for text in page.get('notes',[]):paragraph(text,small=True)
    if i==0:
        paragraph('配套材料：materials-review.html。包括全部当前题面、图形、选项、答案、评分依据、问卷与课件目录，可逐项填写意见并导出。',small=True)
doc.core_properties.title=content['title']
doc.core_properties.subject='教师审阅实验流程 指标 评分与分析计划'
doc.core_properties.author='Calculus Quest 研究项目'
doc.save(OUT/'experiment-review.docx')
print(OUT/'experiment-review.docx')
