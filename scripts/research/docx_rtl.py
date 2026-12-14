"""Make a pandoc-made .docx read right to left (Arabic report V5.1.8).

Sets bidi on every paragraph, rtl on every run, a right-to-left table
layout, Arabic language tags and an Arabic-capable font. Usage:
    python3 scripts/research/docx_rtl.py file.docx
"""
import sys
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, Cm

FONT = "Arial"


def set_on(parent, tag, **attrs):
    el = parent.find(qn(tag))
    if el is None:
        el = OxmlElement(tag)
        parent.append(el)
    for k, v in attrs.items():
        el.set(qn(k), v)
    return el


def rtl_paragraph(p, ltr=False):
    ppr = p._p.get_or_add_pPr()
    if not ltr:
        set_on(ppr, "w:bidi")
        if p.alignment is None or p.alignment == WD_ALIGN_PARAGRAPH.LEFT:
            p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    for r in p.runs:
        rpr = r._r.get_or_add_rPr()
        fonts = set_on(rpr, "w:rFonts", **{"w:ascii": FONT, "w:hAnsi": FONT, "w:cs": FONT})
        if not ltr:
            set_on(rpr, "w:rtl")
        set_on(rpr, "w:lang", **{"w:bidi": "ar-EG"})


def is_latin(text):
    letters = [c for c in text if c.isalpha()]
    return bool(letters) and sum(1 for c in letters if c.isascii()) > 0.7 * len(letters)


def main(path):
    doc = Document(path)
    for s in doc.sections:
        s.page_width, s.page_height = Cm(21), Cm(29.7)
        s.left_margin = s.right_margin = Cm(2)
        set_on(s._sectPr, "w:bidi")
    for st in doc.styles:
        try:
            if st.font is not None:
                st.font.name = FONT
                rpr = st.element.get_or_add_rPr()
                set_on(rpr, "w:rFonts", **{"w:cs": FONT})
                set_on(rpr, "w:lang", **{"w:bidi": "ar-EG"})
        except (AttributeError, ValueError):
            pass
    try:
        doc.styles["Normal"].font.size = Pt(11)
    except KeyError:
        pass
    # pandoc turns the HTML <title> into a Title paragraph; the body has it already.
    for p in list(doc.paragraphs):
        if p.style is not None and p.style.name == "Title":
            p._p.getparent().remove(p._p)
    in_refs = False
    for p in doc.paragraphs:
        text = p.text.strip()
        if text.startswith("25."):
            in_refs = True
        # Latin references read left to right; everything else right to left.
        rtl_paragraph(p, ltr=in_refs and is_latin(text))
    for t in doc.tables:
        tpr = t._tbl.tblPr
        set_on(tpr, "w:bidiVisual")
        for row in t.rows:
            for cell in row.cells:
                for p in cell.paragraphs:
                    rtl_paragraph(p, ltr=False)
    doc.core_properties.language = "ar-EG"
    doc.save(path)


if __name__ == "__main__":
    main(sys.argv[1])
