"""Generate dokumen teks Model Aplikasi & Model Infrastruktur (A4 portrait).

Pemakaian (dari folder docs/):
    python generate_model_doc.py            -> tulis kedua dokumen ke _sumber/
    python generate_model_doc.py aplikasi   -> hanya Model Aplikasi
    python generate_model_doc.py infra      -> hanya Model Infrastruktur
    python generate_model_doc.py all <dir>  -> tulis ke folder lain (mis. untuk cek)

Hasilnya adalah dokumen asli TANPA lampiran; `merge_model_pdf.py` menambahkan
lampiran diagram SEB (generate_model_pdf.py) dan menulis PDF final ke docs/.

Cara mengubah isi: edit bagian ISI DOKUMEN di bawah. Markup teks sederhana:
    **tebal**   *miring*   `kode`   (karakter & < > otomatis di-escape)
Setiap perubahan kode aplikasi yang memengaruhi isi dokumen -> update di sini,
naikkan TANGGAL, lalu jalankan `python merge_model_pdf.py`.
"""
import io
import math
import os
import re
import sys
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor, white
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import (BaseDocTemplate, Flowable, Frame, PageBreak, PageTemplate,
                                Paragraph, Spacer, Table, TableStyle)

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LOGO = os.path.join(ROOT, "frontend", "public", "logo-kemnaker.png")

TANGGAL = "30 Desember 2026"
SISTEM = "Sistem Layanan Biro Umum & Rumah Tangga"

PW, PH = A4
MARGIN = 18 * mm
TOP = 20 * mm
BOTTOM = 20 * mm
CONTENT_X = MARGIN + 6          # frame padding 6 pt
CONTENT_W = PW - 2 * MARGIN - 12

NAVY = HexColor("#0f172a")
INK = HexColor("#1e293b")
MUTED = HexColor("#475569")
BLUE = HexColor("#2563eb")
LINE = HexColor("#cbd5e1")
ZEBRA = HexColor("#f1f5f9")

# ------------------------------------------------------------------ gaya teks
H1 = ParagraphStyle("H1", fontName="Helvetica-Bold", fontSize=16, leading=22, textColor=NAVY,
                    spaceBefore=6, spaceAfter=8)
H2 = ParagraphStyle("H2", fontName="Helvetica-Bold", fontSize=12, leading=18, textColor=BLUE,
                    spaceBefore=10, spaceAfter=4)
BODY = ParagraphStyle("Body", fontName="Helvetica", fontSize=9.5, leading=13.5, textColor=INK,
                      spaceBefore=6, spaceAfter=4)
BULLET = ParagraphStyle("Bullet", parent=BODY, leftIndent=12, bulletIndent=2, bulletFontSize=10,
                        spaceBefore=6, spaceAfter=0)
NOTE = ParagraphStyle("Note", fontName="Helvetica", fontSize=8, leading=10.5, textColor=INK,
                      spaceBefore=6, spaceAfter=0)
CAPTION = ParagraphStyle("Caption", fontName="Helvetica", fontSize=8, leading=10.5, textColor=MUTED,
                         alignment=TA_CENTER, spaceBefore=4, spaceAfter=8)
INTRO = ParagraphStyle("Intro", fontName="Helvetica", fontSize=10.5, leading=15.5, textColor=INK)
CELL = ParagraphStyle("Cell", fontName="Helvetica", fontSize=8, leading=10.5, textColor=INK)
CELL_HEAD = ParagraphStyle("CellHead", parent=CELL, fontName="Helvetica-Bold", textColor=white)


def md(text):
    """Markup ringan -> markup Paragraph ReportLab."""
    codes = []

    def keep(m):
        codes.append(m.group(1))
        return f"\x00{len(codes) - 1}\x00"

    text = re.sub(r"`([^`]+)`", keep, text)
    text = escape(text)
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"\*(\S.*?)\*", r"<i>\1</i>", text)
    return re.sub("\x00(\\d+)\x00", lambda m: f'<font face="Courier">{escape(codes[int(m.group(1))])}</font>', text)


# ------------------------------------------------------------ blok penyusun
class Heading(Paragraph):
    """Judul bab (H1) -- dicatat untuk Daftar Isi."""

    def __init__(self, text):
        super().__init__(md(text), H1)
        self.toc_text = text


def h1(text):
    return Heading(text)


def h2(text):
    return Paragraph(md(text), H2)


def p(text):
    return Paragraph(md(text), BODY)


def note(text):
    return Paragraph(md(text), NOTE)


def caption(text):
    return Paragraph(md(text), CAPTION)


def bullets(*items):
    return [Paragraph(md(t), BULLET, bulletText="•") for t in items]


def table(widths_mm, rows, header=True, width=None, zebra_first=False):
    """rows: list baris; baris pertama = judul kolom bila header=True."""
    data = []
    for r, row in enumerate(rows):
        st = CELL_HEAD if header and r == 0 else CELL
        data.append([Paragraph(md(c), st) for c in row])
    t = Table(data, colWidths=[w * mm for w in widths_mm], repeatRows=1 if header else 0,
              spaceBefore=5)
    style = [
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
    ]
    if header:
        style += [("BACKGROUND", (0, 0), (-1, 0), NAVY),
                  ("ROWBACKGROUNDS", (0, 1), (-1, -1), [None, ZEBRA])]
    else:
        style += [("ROWBACKGROUNDS", (0, 0), (-1, -1), [ZEBRA, None] if zebra_first else [None, ZEBRA])]
    t.setStyle(TableStyle(style))
    return t


class TocBlock(Flowable):
    """Daftar Isi: diisi nomor halaman pada build kedua."""

    PITCH = 23

    def __init__(self, doc):
        super().__init__()
        self.doc = doc

    def wrap(self, aw, ah):
        return CONTENT_W, max(len(self.doc.toc_entries), 1) * self.PITCH

    def draw(self):
        c = self.canv
        c.setFont("Helvetica", 10)
        c.setFillColor(NAVY)
        _, h = self.wrap(0, 0)
        for i, (text, page) in enumerate(self.doc.toc_entries):
            y = h - 13 - i * self.PITCH
            c.drawString(0, y, text)
            c.drawRightString(CONTENT_W, y, str(page))


# ------------------------------------------------------------------ diagram
PALET = {  # nama: (isi, garis)
    "blue": ("#e0edff", "#2563eb"), "indigo": ("#eef2ff", "#4f46e5"),
    "green": ("#ecfdf5", "#059669"), "amber": ("#fff7ed", "#d97706"),
    "amber2": ("#fffbeb", "#d97706"), "rose": ("#fff1f2", "#e11d48"),
    "violet": ("#f5f3ff", "#7c3aed"), "plain": ("#ffffff", "#cbd5e1"),
    "wIndigo": ("#ffffff", "#4f46e5"),
}
# ukuran teks kotak: (judul, keterangan, jarak baris)
SZ_M = (8, 6.7, 10.5)
SZ_L = (8.5, 7.2, 11)
SZ_S = (6.8, 5.5, 9.3)
SZ_XS = (7, 5.7, 9.5)


class Diagram(Flowable):
    """Gambar vektor. Koordinat ditulis dalam koordinat halaman (x dari kiri kertas,
    y dari atas kertas) relatif terhadap posisi atas flowable `top`."""

    def __init__(self, top, bottom, painter):
        super().__init__()
        self.top, self.h, self.painter = top, bottom - top, painter

    def wrap(self, aw, ah):
        return CONTENT_W, self.h

    def draw(self):
        self.painter(Pen(self.canv, self.top, self.h))


class Pen:
    def __init__(self, c, top, h):
        self.c, self.top, self.h = c, top, h

    def X(self, x):
        return x - CONTENT_X

    def Y(self, y):
        return self.h - (y - self.top)

    def text(self, x, y, s, size, color=MUTED, bold=False, align="left"):
        c = self.c
        c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        c.setFillColor(HexColor(color) if isinstance(color, str) else color)
        fn = {"left": c.drawString, "center": c.drawCentredString, "right": c.drawRightString}[align]
        fn(self.X(x), self.Y(y), s)

    def group(self, x, y, w, h, label, pal):
        c = self.c
        col = HexColor(PALET[pal][1])
        c.saveState()
        c.setStrokeColor(col)
        c.setLineWidth(0.8)
        c.setDash(3, 2)
        c.roundRect(self.X(x), self.Y(y + h), w, h, 8, stroke=1, fill=0)
        c.restoreState()
        self.text(x + 7, y + 11, label, 7.5, col, bold=True)

    def box(self, x, y, w, h, title, subs=(), pal="blue", sz=SZ_M):
        c = self.c
        fill, stroke = PALET[pal]
        c.setFillColor(HexColor(fill))
        c.setStrokeColor(HexColor(stroke))
        c.setLineWidth(1)
        c.roundRect(self.X(x), self.Y(y + h), w, h, 6, stroke=1, fill=1)
        ts, ss, pitch = sz
        lines = [title, *subs]
        cy = y + h / 2
        for i, s in enumerate(lines):
            by = cy - (len(lines) - 1) * pitch / 2 + i * pitch + ts * 0.33
            if i == 0:
                self.text(x + w / 2, by, s, ts, NAVY, bold=True, align="center")
            else:
                self.text(x + w / 2, by, s, ss, MUTED, align="center")

    def entity(self, x, y, w, title, rows, color):
        """Kotak tabel ERD. Baris berawalan PK/FK dicetak tebal."""
        c = self.c
        col = HexColor(color)
        h = 16 + len(rows) * 10.5 + 6
        c.setLineWidth(1)
        c.setStrokeColor(col)
        c.setFillColor(white)
        c.rect(self.X(x), self.Y(y + h), w, h, stroke=1, fill=1)
        c.setFillColor(col)
        c.rect(self.X(x), self.Y(y + 16), w, 16, stroke=1, fill=1)
        self.text(x + w / 2, y + 11.5, title, 8, white, bold=True, align="center")
        for i, r in enumerate(rows):
            self.text(x + 5, y + 27 + i * 10.5, r, 6.6, NAVY, bold=r.startswith(("PK", "FK")))

    def arrow(self, x1, y1, x2, y2, both=False):
        c = self.c
        col = MUTED
        c.setStrokeColor(col)
        c.setFillColor(col)
        c.setLineWidth(1.1)
        c.line(self.X(x1), self.Y(y1), self.X(x2), self.Y(y2))
        heads = [(x1, y1, x2, y2)] + ([(x2, y2, x1, y1)] if both else [])
        for ax, ay, bx, by in heads:
            ang = math.atan2(by - ay, bx - ax)
            ln, hw = 4.5, 2.175
            bxp, byp = bx - ln * math.cos(ang), by - ln * math.sin(ang)
            nx, ny = -math.sin(ang) * hw, math.cos(ang) * hw
            path = c.beginPath()
            path.moveTo(self.X(bx), self.Y(by))
            path.lineTo(self.X(bxp + nx), self.Y(byp + ny))
            path.lineTo(self.X(bxp - nx), self.Y(byp - ny))
            path.close()
            c.setLineWidth(1)
            c.drawPath(path, stroke=1, fill=1)
            c.setLineWidth(1.1)

    def polyline(self, pts):
        """Garis siku: semua ruas biasa, ruas terakhir diberi kepala panah."""
        for (x1, y1), (x2, y2) in zip(pts[:-2], pts[1:-1]):
            self.c.setStrokeColor(MUTED)
            self.c.setLineWidth(1.1)
            self.c.line(self.X(x1), self.Y(y1), self.X(x2), self.Y(y2))
        self.arrow(*pts[-2], *pts[-1])

    def diamond(self, cx, cy, w, h, title, subs=(), pal="amber2", sz=SZ_M):
        c = self.c
        fill, stroke = PALET[pal]
        c.setFillColor(HexColor(fill))
        c.setStrokeColor(HexColor(stroke))
        c.setLineWidth(1)
        path = c.beginPath()
        path.moveTo(self.X(cx), self.Y(cy - h / 2))
        path.lineTo(self.X(cx + w / 2), self.Y(cy))
        path.lineTo(self.X(cx), self.Y(cy + h / 2))
        path.lineTo(self.X(cx - w / 2), self.Y(cy))
        path.close()
        c.drawPath(path, stroke=1, fill=1)
        ts, ss, pitch = sz
        lines = [title, *subs]
        for i, s in enumerate(lines):
            by = cy - (len(lines) - 1) * pitch / 2 + i * pitch + ts * 0.33
            self.text(cx, by, s, ts if i == 0 else ss, NAVY if i == 0 else MUTED, bold=i == 0, align="center")


# ------------------------------------------------------------ flowchart
# Koordinat flowchart: x lokal 0..CONTENT_W (kiri area isi), y dari atas flowable.
SZ_FC = (7, 6.1, 9.4)
FC_KIND = {"start": "green", "proc": "blue", "dec": "amber2", "bad": "rose", "info": "violet", "note": "plain"}


class Flow:
    """Penyusun flowchart sederhana: node(kunci, jenis, cx, cy, teks...) lalu link(a, sisi, b, sisi)."""

    def __init__(self, g):
        self.g, self.n = g, {}

    def node(self, key, kind, cx, cy, title, *subs, w=130, h=None):
        h = h or (40 if kind == "dec" else 18 + 9.4 * len(subs))
        x = cx + CONTENT_X
        if kind == "dec":
            self.g.diamond(x, cy, w, h, title, subs, FC_KIND[kind], SZ_FC)
        else:
            self.g.box(x - w / 2, cy - h / 2, w, h, title, subs, FC_KIND[kind], SZ_FC)
        self.n[key] = (x, cy, w, h)

    def port(self, key, side):
        x, y, w, h = self.n[key]
        return {"t": (x, y - h / 2), "b": (x, y + h / 2), "l": (x - w / 2, y), "r": (x + w / 2, y)}[side]

    def link(self, a, sa, b, sb, label=None, via=()):
        p1, p2 = self.port(a, sa), self.port(b, sb)
        via = [(vx + CONTENT_X, vy) for vx, vy in via]
        if via:
            pts = [p1, *via, p2]
        elif p1[0] == p2[0] or p1[1] == p2[1]:
            pts = [p1, p2]
        elif sa in "tb":
            pts = [p1, (p1[0], p2[1]), p2] if sb in "lr" else \
                  [p1, (p1[0], (p1[1] + p2[1]) / 2), (p2[0], (p1[1] + p2[1]) / 2), p2]
        else:
            pts = [p1, (p2[0], p1[1]), p2] if sb in "tb" else \
                  [p1, ((p1[0] + p2[0]) / 2, p1[1]), ((p1[0] + p2[0]) / 2, p2[1]), p2]
        self.g.polyline(pts)
        if label:
            (x1, y1), (x2, y2) = pts[0], pts[1]
            if x1 == x2:
                self.g.text(x1 + 4, y1 + (9 if y2 > y1 else -4), label, 6.3, BLUE, bold=True)
            elif x2 > x1:
                self.g.text(x1 + 4, y1 - 3.5, label, 6.3, BLUE, bold=True)
            else:
                self.g.text(x1 - 4, y1 - 3.5, label, 6.3, BLUE, bold=True, align="right")


def flowchart(height, painter):
    return Diagram(0, height, lambda g: painter(Flow(g)))


# ------------------------------------------------------------------ dokumen
class ModelDoc(BaseDocTemplate):
    def __init__(self, filename, judul, intro, **kw):
        super().__init__(filename, pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN,
                         topMargin=TOP, bottomMargin=BOTTOM, title=judul, subject=judul,
                         author="Biro Umum & Rumah Tangga", **kw)
        self.judul, self.intro = judul, intro
        self.toc_entries = []
        frame = Frame(MARGIN, BOTTOM, PW - 2 * MARGIN, PH - TOP - BOTTOM, id="f")
        self.addPageTemplates([PageTemplate("cover", [frame], onPage=self._cover),
                               PageTemplate("isi", [frame], onPage=self._page)])

    def afterFlowable(self, f):
        if isinstance(f, Heading):
            self._found.append((f.toc_text, self.page))

    def _cover(self, c, d):
        c.saveState()
        c.setFillColor(NAVY)
        c.rect(0, PH - 95 * mm, PW, 95 * mm, stroke=0, fill=1)
        c.setFillColor(BLUE)
        c.rect(0, PH - 98 * mm, PW, 3 * mm, stroke=0, fill=1)
        bx, btop, bs = CONTENT_X, 68.4, 26 * mm
        c.setFillColor(white)
        c.rect(bx, PH - btop - bs, bs, bs, stroke=0, fill=1)
        if os.path.exists(LOGO):
            c.drawImage(LOGO, bx + 4 * mm, PH - btop - 22 * mm, 18 * mm, 18 * mm, mask="auto")
        c.setFillColor(white)
        c.setFont("Helvetica-Bold", 26)
        c.drawString(CONTENT_X, PH - 185.1, self.judul)
        c.setFillColor(HexColor("#bfdbfe"))
        c.setFont("Helvetica", 12.5)
        c.drawString(CONTENT_X, PH - 202.6, SISTEM)
        c.drawString(CONTENT_X, PH - 219.6, "Kementerian Ketenagakerjaan")
        c.restoreState()

    def _page(self, c, d):
        c.saveState()
        c.setFillColor(BLUE)
        c.rect(0, PH - 6 * mm, PW, 6 * mm, stroke=0, fill=1)
        c.setFillColor(MUTED)
        c.setFont("Helvetica", 7.5)
        c.drawString(MARGIN, PH - 36.9, f"{self.judul}  |  {SISTEM}")
        c.setStrokeColor(LINE)
        c.setLineWidth(1)
        c.line(MARGIN, 14 * mm, PW - MARGIN, 14 * mm)
        c.drawString(MARGIN, PH - 813.5, f"Versi {TANGGAL}")
        c.drawRightString(PW - MARGIN, PH - 813.5, f"Halaman {d.page}")
        c.restoreState()

    def story(self, body):
        from reportlab.platypus.doctemplate import NextPageTemplate
        info = table([40, 120], [
            ["Dokumen", self.judul],
            ["Sistem", "Aplikasi Layanan Biro Umum & Rumah Tangga (web internal)"],
            ["Kode sumber", "biro-umum-app (backend/ & frontend/)"],
            ["Tanggal", TANGGAL],
            ["Disusun oleh", "Tim Biro Umum & Rumah Tangga"],
        ], header=False, zebra_first=True)
        return [Spacer(1, 280.8), Paragraph(md(self.intro), INTRO), Spacer(1, 22.6), info,
                NextPageTemplate("isi"), PageBreak(),
                Paragraph("Daftar Isi", H1), TocBlock(self), PageBreak(), *body]


def build(filename, judul, intro, body_fn):
    doc = ModelDoc(filename, judul, intro)
    # build pertama ke memori agar jumlah entri Daftar Isi sudah benar
    doc.filename = io.BytesIO()
    doc._found = []
    doc.build(doc.story(body_fn()))
    doc.toc_entries = doc._found
    doc.filename = filename
    doc._found = []
    doc.build(doc.story(body_fn()))
    assert doc._found == doc.toc_entries, "Daftar Isi berubah antar build"


# ============================================================ ISI DOKUMEN
# ------------------------------------------------------------ Model Aplikasi
def d_arsitektur(g):
    g.group(62, 383.7, 470, 90, "LAPISAN PRESENTASI  (Browser - React 18 SPA)", "blue")
    for i, (t, s) in enumerate([
            ("Halaman Publik", ["Landing, Jadwal Rapat"]),
            ("Autentikasi", ["Login, Daftar, Reset"]),
            ("Modul Operasional", ["Dashboard, Pemeliharaan,", "Pengadaan, Kendaraan, Rapat"]),
            ("Administrasi", ["Akun & Akses, Settings"])]):
        g.box(72 + 115 * i, 405.7, 108, 58, t, s, "blue")
    g.arrow(297, 473.7, 297, 485.7, both=True)
    g.text(303, 481.7, "HTTPS JSON + SSE", 6.8)
    g.group(62, 485.7, 470, 98, "LAPISAN APLIKASI  (Node.js - Express REST API :4000)", "indigo")
    g.box(72, 502.7, 450, 26, "Middleware",
          ["Security headers, CORS, rate limit, JWT (requireAuth), role (requireRole), maintenance"], "indigo")
    for i, r in enumerate(["auth", "dashboard", "pemeliharaan", "pengadaan", "kendaraan",
                           "ruang-rapat", "maintenance", "users"]):
        g.box(72 + 56.5 * i, 537.7, 52, 36, r, ["route"], "wIndigo", SZ_S)
    g.arrow(297, 583.7, 297, 593.7, both=True)
    g.group(62, 593.7, 470, 80, "LAPISAN DATA", "green")
    for i, (t, s) in enumerate([("Prisma ORM 6", ["schema.prisma", "30 migration"]),
                                ("PostgreSQL", ["biro_umum_db", "8 tabel inti"]),
                                ("File Storage", ["backend/uploads/", "(PDF, JPG, PNG)"])]):
        g.box(72 + 155 * i, 608.7, 140, 55, t, s, "green", SZ_L)
    g.arrow(212, 636.7, 227, 636.7)


def d_alur_permintaan(g):
    steps = [("Permintaan", ["Tambah + dokumen", "status: pending"], "blue"),
             ("Tahap 1", ["Analisa & HPS", "(BOQ, nilai HPS)"], "blue"),
             ("Tahap 2", ["Invoice & Pembayaran", "GUP/TUP/LS + RM/PNBP"], "blue"),
             ("Tahap 3", ["Dokumentasi / BAST", "dokumen final"], "blue"),
             ("Selesai", ["status: selesai", "tanggal_selesai"], "green")]
    for i, (t, s, pal) in enumerate(steps):
        x = 59 + 96 * i
        g.box(x, 132.7, 86, 55, t, s, pal)
        if i < len(steps) - 1:
            g.arrow(x + 86, 160.7, x + 96, 160.7)
    g.text(297.02, 204.7, 'Status tahap: pending -> on_progress -> selesai. "Simpan Draf" menyimpan tanpa '
           'pindah tahap.', 7, align="center")


def d_alur_booking(g):
    g.box(59, 319.7, 88, 48, "Isi Form", ["ruang, agenda, PIC,", "tanggal, jam"], "blue", SZ_L)
    g.box(167, 319.7, 95, 48, "Validasi", ["frontend + backend", "maks. 90 hari"], "blue", SZ_L)
    g.box(282, 319.7, 110, 48, "Kunci Ruangan", ["advisory lock per ruang", "cek bentrok tanggal+jam"],
          "indigo", SZ_L)
    g.box(412, 319.7, 120, 33, "Tersimpan (201)", ["SSE broadcast ke semua"], "green", SZ_L)
    g.box(412, 362.7, 120, 33, "Bentrok (409)", ["pesan booking yang bentrok"], "rose", SZ_L)
    g.arrow(147, 343.7, 167, 343.7)
    g.arrow(262, 343.7, 282, 343.7)
    g.arrow(392, 337.7, 412, 336.7)
    g.arrow(392, 353.7, 412, 377.7)
    g.box(59, 404.7, 150, 48, "Cancel per tanggal",
          ["pilih tanggal yang dibatalkan", "(tanggal diklik tercentang)"], "amber", SZ_L)
    g.box(229, 404.7, 150, 48, "Pecah rentang",
          ["28 Sep-1 Okt, batal 29 Sep", "-> 28 Sep & 30 Sep-1 Okt"], "amber", SZ_L)
    g.box(399, 404.7, 133, 48, "Semua tanggal dipilih", ["booking berstatus batal", "+ SSE broadcast"], "amber", SZ_L)
    g.arrow(209, 428.7, 229, 428.7)
    g.arrow(379, 428.7, 399, 428.7)


def d_alur_auth(g):
    steps = [(59, 85, "Daftar Akun", ["validasi per kolom", "role: karyawan"], "blue"),
             (159, 85, "Halaman Login", ['pesan "akun dibuat"', "email terisi"], "blue"),
             (259, 85, "POST /auth/login", ["bcrypt compare", "rate limit IP+email"], "indigo"),
             (359, 80, "Transisi", ["layar penuh", '"Selamat pagi"'], "violet"),
             (454, 80, "Dashboard", ["JWT 8 jam", "di localStorage"], "green")]
    for i, (x, w, t, s, pal) in enumerate(steps):
        g.box(x, 511.2, w, 45, t, s, pal, SZ_L)
        if i < len(steps) - 1:
            g.arrow(x + w, 534.2, steps[i + 1][0], 534.2)
    g.box(59, 571.2, 230, 38, "Lupa Kata Sandi",
          ["link reset 1 jam via email (SMTP) atau dari admin"], "plain", SZ_L)
    g.box(304, 571.2, 230, 38, "Logout (dari Sidebar)",
          ['popup "Sampai jumpa" 3 detik -> sesi dihapus -> Landing'], "violet", SZ_L)


def d_erd(g):
    g.entity(239, 142.2, 118, "users", [
        "PK id", "nama_lengkap, email (unik)", "password_hash, role (enum)", "no_hp, unit_kerja",
        "is_active, last_login_at", "sso_provider, reset_token"], "#0f172a")
    g.entity(62, 142.2, 142, "pemeliharaan", [
        "PK id, kode (unik)", "judul, lokasi, kategori", "status + tahap1..3_status",
        "stage1_* (BOQ, HPS)", "stage2_* (pembayaran, invoice)", "stage3_* (dokumentasi, BAST)",
        "FK created_by, updated_by"], "#059669")
    g.entity(394, 142.2, 138, "pengadaan", [
        "PK id, kode (unik)", "nama_barang_jasa, nilai_hps", "status + tahap1..3_status",
        "stage2_* (pembayaran)", "stage3_final_document_*", "FK created_by, updated_by"], "#d97706")
    g.entity(62, 262.2, 142, "kendaraan", [
        "PK id, plate (unik)", "nama_barang, merk, tipe, jenis", "masa_berlaku_stnk, waktu_pajak",
        "photos, bpkb_*, stnk_*", "FK created_by, updated_by"], "#0d9488")
    g.entity(62, 354.2, 142, "kendaraan_service / _pinjam", ["FK kendaraan_id (cascade)"], "#0d9488")
    g.entity(239, 282.2, 118, "maintenance_mode", [
        "PK id, menu_key (unik)", "is_active, message", "FK updated_by"], "#e11d48")
    g.entity(394, 262.2, 138, "ruang_rapat", [
        "PK id, room, agenda, pic", "booking_date .. end_date", "start_time .. end_time",
        "surat_status, nomor_surat", "FK created_by, updated_by, guest_id"], "#7c3aed")
    g.entity(394, 354.2, 138, "guest_accounts", ["PK id, google_sub (unik)", "email, nama, is_blocked"], "#2563eb")
    g.arrow(204, 175.2, 239, 175.2)
    g.text(204.7, 171.2, "created_by", 6.8)
    g.arrow(394, 175.2, 357, 175.2)
    g.text(358.7, 171.2, "created_by", 6.8)
    g.arrow(167, 262.2, 262, 227.2)
    g.arrow(452, 262.2, 337, 227.2)
    g.arrow(298, 282.2, 298, 227.2)
    g.text(303, 254.7, "updated_by", 6.5)
    g.arrow(117, 354.2, 117, 336.7)
    g.text(123, 347.4, "1 kendaraan : N service", 6.5)
    g.arrow(463, 354.2, 463, 336.7)
    g.text(469, 347.4, "1 tamu : N booking", 6.5)


# Flowchart bab 9. Kolom: kiri 62, utama 220, kanan 400 (x lokal area isi, lebar 481).
def fc_umum(f):
    f.node("buka", "start", 220, 14, "Buka website")
    f.node("kios", "start", 400, 14, "Layar kiosk")
    f.node("dl", "dec", 220, 62, "Landing sedang", "maintenance?", w=140)
    f.node("mtl", "bad", 62, 62, "Pesan maintenance", w=110)
    f.node("jdw", "proc", 400, 62, "/jadwal-rapat", "jadwal baca saja", w=120)
    f.node("land", "proc", 220, 114, "Landing page /", "ringkasan + jadwal rapat real-time", w=150)
    f.node("akun", "dec", 220, 166, "Sudah punya", "akun?", w=120)
    f.node("daftar", "proc", 62, 166, "Daftar Akun", "peran awal: karyawan", w=110)
    f.node("login", "proc", 220, 218, "Login", "email + kata sandi", w=150)
    f.node("ok", "dec", 220, 272, "Login berhasil &", "akun aktif?", w=140, h=44)
    f.node("err", "bad", 400, 272, "Pesan error /", "popup akun diblokir", w=120)
    f.node("dash", "proc", 220, 326, "Dashboard", "KPI, ruang kosong, pajak H-14", w=150)
    f.node("logout", "start", 400, 326, "Logout", "token dicabut, ke landing", w=120)
    f.node("menu", "dec", 220, 380, "Pilih menu", "di sidebar", w=120)
    f.node("prof", "proc", 62, 380, "Profil", "semua peran", w=110)
    f.node("adm", "proc", 400, 380, "Settings, Akun & Akses", "admin & kabag", w=120)
    f.node("modul", "proc", 220, 434, "Pemeliharaan, Pengadaan,", "Kendaraan, Ruang Rapat", w=150)
    f.node("mt", "dec", 220, 490, "Menu maintenance", "& bukan admin/kabag?", w=160, h=46)
    f.node("mtm", "bad", 400, 490, "Pemberitahuan", "maintenance (MenuGate)", w=120)
    f.node("buka2", "start", 220, 546, "Halaman modul terbuka", w=150)
    f.link("buka", "b", "dl", "t")
    f.link("dl", "l", "mtl", "r", "Ya")
    f.link("dl", "b", "land", "t", "Tidak")
    f.link("kios", "b", "jdw", "t")
    f.link("land", "b", "akun", "t")
    f.link("akun", "l", "daftar", "r", "Belum")
    f.link("daftar", "b", "login", "l")
    f.link("akun", "b", "login", "t", "Sudah")
    f.link("login", "b", "ok", "t")
    f.link("ok", "r", "err", "l", "Tidak")
    f.link("err", "t", "login", "r")
    f.link("ok", "b", "dash", "t", "Ya")
    f.link("dash", "r", "logout", "l")
    f.link("logout", "r", "land", "r", via=[(472, 326), (472, 114)])
    f.link("dash", "b", "menu", "t")
    f.link("menu", "l", "prof", "r")
    f.link("menu", "r", "adm", "l")
    f.link("menu", "b", "modul", "t")
    f.link("modul", "b", "mt", "t")
    f.link("mt", "r", "mtm", "l", "Ya")
    f.link("mt", "b", "buka2", "t", "Tidak")


def fc_login(f):
    f.node("login", "start", 220, 14, "Halaman Login")
    f.node("lim", "dec", 220, 118, "5x gagal dalam 1 menit", "(IP + email)?", w=160, h=46)
    f.node("lock", "bad", 62, 118, "Tombol terkunci", "hitung mundur 1 menit", w=114)
    f.node("cek", "dec", 220, 174, "Email & sandi", "cocok?", w=130)
    f.node("salah", "bad", 62, 174, "Pesan: email atau", "kata sandi salah", w=114)
    f.node("aktif", "dec", 220, 230, "Akun aktif?", "(is_active)", w=130)
    f.node("ban", "bad", 62, 230, "Popup", "Akun Anda Diblokir", w=114)
    f.node("jwt", "proc", 220, 282, "Terbit JWT 8 jam", "catat last_login_at", w=150)
    f.node("dash", "start", 220, 330, "Transisi, lalu Dashboard", w=150)
    f.g.group(CONTENT_X, 362, CONTENT_W, 216, "LUPA KATA SANDI", "indigo")
    f.node("lupa", "proc", 220, 398, "/forgot-password", "isi email akun", w=150)
    f.node("smtp", "dec", 220, 452, "SMTP aktif &", "email terkirim?", w=140, h=44)
    f.node("mail", "proc", 400, 452, "Link reset (1 jam)", "dikirim ke email pemilik", w=120)
    f.node("notif", "info", 62, 452, "Notifikasi ke admin", "menu Akun & Akses", w=114)
    f.node("kirim", "info", 62, 504, "Admin klik Kirim Link", "email / salin / WhatsApp", w=114)
    f.node("reset", "proc", 220, 552, "/reset-password", "sandi baru: awal huruf besar + angka, min. 7", w=150)
    f.link("login", "b", "lim", "t")
    f.link("lim", "l", "lock", "r", "Ya")
    f.link("lim", "b", "cek", "t", "Tidak")
    f.link("cek", "l", "salah", "r", "Tidak")
    f.link("cek", "b", "aktif", "t", "Ya")
    f.link("aktif", "l", "ban", "r", "Tidak")
    f.link("aktif", "b", "jwt", "t", "Ya")
    f.link("jwt", "b", "dash", "t")
    f.link("lupa", "b", "smtp", "t")
    f.link("smtp", "r", "mail", "l", "Ya")
    f.link("smtp", "l", "notif", "r", "Tidak")
    f.link("notif", "b", "kirim", "t")
    f.link("mail", "b", "reset", "r")
    f.link("kirim", "b", "reset", "l")


def fc_request(f):
    tolak = [("auth", "JWT valid?", "(requireAuth)", "Tidak", "401", "kembali ke Login"),
             ("aktif", "Akun ada & aktif?", "(dibaca ulang dari DB)", "Tidak", "401 ACCOUNT_BANNED",
              "pengguna dikeluarkan"),
             ("mt", "Menu maintenance &", "bukan admin/kabag?", "Ya", "503", "pesan maintenance"),
             ("role", "Peran diizinkan?", "(requireRole)", "Tidak", "403", "peran tidak berwenang"),
             ("pic", "PIC mengubah data", "milik orang lain?", "Ya", "403", "cek created_by"),
             ("val", "Input & berkas", "valid? (magic number)", "Tidak", "400", "pesan error jelas")]
    f.node("req", "start", 200, 14, "Request dari browser", w=150)
    f.node("api", "proc", 200, 58, "Nginx (HTTPS)", "Express /api, security headers, rate limit", w=170)
    f.link("req", "b", "api", "t")
    prev, lolos = "api", None
    for i, (k, t, s, jawab, kode, ket) in enumerate(tolak):
        y = 114 + 56 * i
        f.node(k, "dec", 200, y, t, s, w=160, h=46)
        f.node(k + "x", "bad", 400, y, kode, ket, w=130)
        f.link(prev, "b", k, "t", lolos)
        f.link(k, "r", k + "x", "l", jawab)
        prev, lolos = k, "Ya" if jawab == "Tidak" else "Tidak"
    f.node("db", "proc", 200, 470, "Simpan / baca data", "PostgreSQL melalui Prisma", w=150)
    f.node("res", "start", 200, 520, "Response JSON 200 / 201", w=150)
    f.node("sse", "info", 400, 470, "Siarkan sinyal SSE", "ke pengguna yang online", w=130)
    f.link("val", "b", "db", "t", "Ya")
    f.link("db", "b", "res", "t")
    f.link("db", "r", "sse", "l", "data berubah")
    f.g.text(CONTENT_X + 200, 556, "Aturan PIC (data milik sendiri) hanya berlaku di Pemeliharaan dan Pengadaan.",
             6.8, align="center")


def fc_tahapan(f):
    f.node("add", "start", 220, 14, "Tambah Permintaan", "semua peran", w=150)
    f.node("form", "proc", 220, 62, "Isi form + dokumen awal", "status: pending", w=150)
    f.node("kar", "dec", 220, 114, "Pengaju masih", "karyawan?", w=130)
    f.node("pic", "info", 400, 114, "Peran otomatis", "naik menjadi PIC", w=120)
    tahap = [("t1", "Tahap 1 - Analisa & HPS", "BOQ, nilai HPS, dokumen"),
             ("t2", "Tahap 2 - Invoice & Pembayaran", "GUP 1-20 / TUP 1-10 / LS + tanggal",
              "asal anggaran RM / PNBP, vendor, invoice"),
             ("t3", "Tahap 3 - Dokumentasi / BAST", "dokumentasi & catatan BAST")]
    f.link("add", "b", "form", "t")
    f.link("form", "b", "kar", "t")
    y = 170
    prev, side = "kar", "b"
    for i, (k, t, *s) in enumerate(tahap):
        f.node(k, "proc", 220, y, t, *s, w=170)
        f.link(prev, side, k, "t", "Tidak" if prev == "kar" else "Ya")
        h = f.n[k][3]
        yd = y + h / 2 + 34
        f.node(k + "c", "dec", 220, yd, "Selesaikan &" if k == "t3" else "Lanjut & kolom",
               "kolom wajib lengkap?" if k == "t3" else "wajib lengkap?", w=150, h=44)
        f.node(k + "p", "bad", 62, yd, "Popup daftar", "kolom yang kosong", w=110)
        f.link(k, "b", k + "c", "t")
        f.link(k + "c", "l", k + "p", "r", "Tidak")
        f.link(k + "p", "t", k, "l")
        prev, side = k + "c", "b"
        y = yd + 60
    f.link("kar", "r", "pic", "l", "Ya")
    f.link("pic", "b", "t1", "r")
    f.node("done", "start", 220, y, "Status: selesai", "tanggal_selesai otomatis", w=150)
    f.link(prev, "b", "done", "t", "Ya")
    f.node("xl", "note", 400, y, "Export Excel", "filter kolom + rentang tanggal", w=120)
    f.g.text(CONTENT_X + 400, f.n["t2"][1] - 2, "Simpan Draf: simpan", 6.5, align="center")
    f.g.text(CONTENT_X + 400, f.n["t2"][1] + 8, "tanpa cek kelengkapan", 6.5, align="center")


def fc_kendaraan(f):
    f.node("menu", "start", 240, 14, "Menu Kendaraan", w=150)
    f.node("list", "proc", 240, 62, "Daftar kendaraan", "cari, filter merek / status / tahun, tab Roda 2/4/6",
           w=210)
    f.node("aksi", "dec", 240, 118, "Aksi", w=100)
    f.node("add", "proc", 100, 174, "Tambah Kendaraan", "Admin / Kabag", w=140)
    f.node("bmn", "proc", 100, 224, "Data BMN", "No Polisi unik, plat khusus", w=140)
    f.node("foto", "proc", 100, 274, "Foto maks. 6", "dikompres di browser (1600 px)", w=140)
    f.node("pdf", "proc", 100, 324, "PDF BPKB & STNK", "opsional", w=140)
    f.node("save", "start", 100, 376, "Tersimpan", "SSE ke pengguna lain", w=140)
    f.node("det", "proc", 360, 174, "Buka Detail", "foto, dokumen, riwayat service", w=150)
    f.node("rol", "dec", 360, 230, "Admin /", "Kabag?", w=120)
    f.node("view", "note", 452, 286, "Hanya lihat", w=56, h=22)
    f.node("kelola", "proc", 330, 330, "Kelola kendaraan",
           "ubah status Tersedia / Digunakan / Servis", "update masa berlaku STNK & waktu pajak",
           "tambah / ganti / hapus foto (maks. 6)", "ganti dokumen BPKB / STNK",
           "riwayat service + invoice PDF", "hapus kendaraan", w=170)
    f.node("dash", "info", 330, 430, "Dashboard", "belum bayar pajak & peringatan H-14", w=170)
    f.link("menu", "b", "list", "t")
    f.link("list", "b", "aksi", "t")
    f.link("aksi", "l", "add", "t", "Tambah")
    f.link("aksi", "r", "det", "t", "Detail")
    f.link("add", "b", "bmn", "t")
    f.link("bmn", "b", "foto", "t")
    f.link("foto", "b", "pdf", "t")
    f.link("pdf", "b", "save", "t")
    f.link("det", "b", "rol", "t")
    f.link("rol", "r", "view", "t", "Tidak")
    f.link("rol", "b", "kelola", "t", "Ya", via=[(360, 270), (330, 270)])
    f.link("kelola", "b", "dash", "t")


def fc_rapat(f):
    f.node("menu", "start", 200, 14, "Menu Ruang Rapat", w=150)
    f.node("grid", "proc", 200, 62, "Grid jadwal per bulan", "ruangan x tanggal, infinite scroll", w=170)
    f.node("add", "proc", 200, 118, "Tambah Booking", "rentang tanggal / pilih beberapa tanggal", w=170)
    f.node("val", "dec", 200, 174, "Jam & rentang valid?", "(maks. 90 hari)", w=150, h=44)
    f.node("valx", "bad", 46, 174, "Pesan validasi", "per kolom", w=88)
    f.node("lock", "proc", 200, 230, "Kunci ruangan", "advisory lock per ruang", w=150)
    f.node("bentrok", "dec", 200, 286, "Bentrok tanggal", "+ jam?", w=140, h=44)
    f.node("bx", "bad", 46, 286, "409 - tampil", "booking bentrok", w=88)
    f.node("ok", "proc", 200, 342, "Booking tersimpan (201)", "nomor surat opsional", w=150)
    f.node("sse", "info", 200, 400, "Sinyal SSE", "kalender, dashboard, landing & kiosk", w=170)
    f.node("cancel", "start", 400, 118, "Cancel booking", w=130)
    f.node("pilih", "proc", 400, 174, "Pilih tanggal", "+ alasan (opsional)", w=130)
    f.node("batal", "proc", 400, 230, "Tanggal terpilih batal", "rentang dipecah bila di tengah", w=130)
    f.node("simpan", "proc", 400, 286, "Data tetap tersimpan", "cancelled_at, cancel_reason", w=130)
    f.link("menu", "b", "grid", "t")
    f.link("grid", "b", "add", "t")
    f.link("add", "b", "val", "t")
    f.link("val", "l", "valx", "r", "Tidak")
    f.link("val", "b", "lock", "t", "Ya")
    f.link("lock", "b", "bentrok", "t")
    f.link("bentrok", "l", "bx", "r", "Ya")
    f.link("bentrok", "b", "ok", "t", "Tidak")
    f.link("ok", "b", "sse", "t")
    f.link("grid", "r", "cancel", "t")
    f.link("cancel", "b", "pilih", "t")
    f.link("pilih", "b", "batal", "t")
    f.link("batal", "b", "simpan", "t")
    f.link("simpan", "r", "sse", "r", via=[(476, 286), (476, 400)])


def fc_tamu(f):
    f.node("buka", "start", 220, 14, "Buka kiosk /jadwal-rapat", w=150)
    f.node("mt", "dec", 220, 62, "Kiosk maintenance", "& bukan admin/kabag?", w=160, h=46)
    f.node("mtp", "bad", 400, 62, "Halaman pemeliharaan", "+ pesan admin", w=120)
    f.node("hero", "proc", 220, 118, "Status ruangan saat ini", "jam, ringkasan, kartu, pita agenda", w=170)
    f.node("kal", "info", 400, 118, "Kalender booking", "baca saja, putar 30 dtk", w=120)
    f.node("sesi", "dec", 220, 174, "Sudah login", "Google?", w=130)
    f.node("google", "proc", 62, 174, "Login Google", "OAuth 2.0 + PKCE", w=110)
    f.node("blk", "dec", 62, 232, "Akun diblokir /", "login gagal?", w=110, h=44)
    f.node("blkx", "bad", 62, 290, "Popup pesan", "login ditolak", w=110)
    f.node("form", "proc", 220, 232, "Isi form booking", "semua kolom wajib + surat", w=150)
    f.node("tgl", "proc", 220, 290, "Pilih tanggal (wajib 1 cara)", "rentang maks. 7 hari / beberapa tgl", w=170)
    f.node("cek", "dec", 220, 348, "Bentrok di cek", "ketersediaan?", w=140, h=44)
    f.node("cx", "bad", 400, 348, "Jam terisi merah,", "tombol Kirim dikunci", w=120)
    f.node("cap", "proc", 220, 404, "Kirim + captcha 6 angka", "berlaku 5 menit", w=150)
    f.node("srv", "dec", 220, 462, "Server: anti-spam, captcha", "& bentrok lolos?", w=170, h=46)
    f.node("sx", "bad", 400, 462, "429 / 409 / captcha salah", "captcha baru dimuat", w=120)
    f.node("ok", "proc", 220, 520, "Booking tersimpan (201)", "1 pengajuan = booking_group", w=150)
    f.node("sse", "info", 62, 520, "Sinyal SSE", "kiosk, landing, Ruang Rapat", w=110)
    f.node("mine", "proc", 220, 576, "Booking Anda", "1 kartu per pengajuan", w=150)
    f.node("batal", "start", 400, 576, "Batalkan tanggal", "centang tanggal yang batal", w=120)
    f.node("edit", "start", 62, 576, "Edit pengajuan", "hanya milik sendiri,", "sebelum berjalan", w=110)
    f.link("buka", "b", "mt", "t")
    f.link("mt", "r", "mtp", "l", "Ya")
    f.link("mt", "b", "hero", "t", "Tidak")
    f.link("hero", "r", "kal", "l")
    f.link("hero", "b", "sesi", "t")
    f.link("sesi", "l", "google", "r", "Belum")
    f.link("google", "b", "blk", "t")
    f.link("blk", "b", "blkx", "t", "Ya")
    f.link("blk", "r", "form", "l", "Tidak")
    f.link("sesi", "b", "form", "t", "Sudah")
    f.link("form", "b", "tgl", "t")
    f.link("tgl", "b", "cek", "t")
    f.link("cek", "r", "cx", "l", "Ya")
    f.link("cx", "t", "tgl", "r")
    f.link("cek", "b", "cap", "t", "Tidak")
    f.link("cap", "b", "srv", "t")
    f.link("srv", "r", "sx", "l", "Tidak")
    f.link("sx", "t", "cap", "r")
    f.link("srv", "b", "ok", "t", "Ya")
    f.link("ok", "l", "sse", "r")
    f.link("ok", "b", "mine", "t")
    f.link("mine", "r", "batal", "l")
    f.link("mine", "l", "edit", "r")


def fc_admin(f):
    f.node("adm", "start", 240, 14, "Admin / Kabag", w=150)
    f.node("set", "proc", 110, 70, "Settings", "Mode Maintenance", w=160)
    f.node("tog", "proc", 110, 120, "Aktif / nonaktifkan menu", "+ pesan khusus per menu", w=160)
    f.node("sse", "info", 110, 170, "Sinyal SSE ke semua", "pengguna yang online", w=160)
    f.node("ui", "proc", 110, 220, "Frontend: menu terkunci", "(MenuGate)", w=160)
    f.node("api", "bad", 110, 270, "Backend: API menolak", "HTTP 503", w=160)
    f.node("bebas", "note", 110, 322, "Admin & kabag tetap bisa", "membuka semua menu", w=160)
    f.node("akun", "proc", 370, 70, "Akun & Akses", "daftar akun, peran, login terakhir", w=170)
    f.node("pilih", "dec", 370, 126, "Aksi", w=100)
    f.node("ban", "proc", 370, 186, "Ban / aktifkan akun", "kecuali akun sendiri", w=170)
    f.node("efek", "bad", 370, 236, "Ditolak di request berikutnya", "link reset aktif ikut dihapus", w=170)
    f.node("rst", "proc", 370, 290, "Permintaan reset sandi", "Kirim Link: email / salin / WA", w=170)
    f.node("pg", "note", 370, 346, "pgAdmin 4", "ubah peran (termasuk admin) manual", w=170)
    f.link("adm", "b", "set", "t")
    f.link("adm", "b", "akun", "t")
    f.link("set", "b", "tog", "t")
    f.link("tog", "b", "sse", "t")
    f.link("sse", "b", "ui", "t")
    f.link("ui", "b", "api", "t")
    f.link("api", "b", "bebas", "t")
    f.link("akun", "b", "pilih", "t")
    f.link("pilih", "b", "ban", "t", "Ban")
    f.link("ban", "b", "efek", "t")
    f.link("pilih", "r", "rst", "r", "Reset", via=[(470, 126), (470, 290)])


def isi_aplikasi():
    return [
        h1("1. Ringkasan Aplikasi"),
        p("Aplikasi Layanan Biro Umum & Rumah Tangga adalah aplikasi web internal untuk mengelola layanan "
          "operasional kantor dalam satu portal: permintaan **pemeliharaan** fasilitas, **pengadaan** "
          "barang/jasa, data aset **kendaraan** dinas beserta riwayat service, dan **booking ruang rapat**. "
          "Aplikasi juga menyediakan halaman publik (landing page & layar kiosk) yang menampilkan jadwal "
          "ruang rapat secara real-time."),
        h2("Tujuan utama"),
        *bullets(
            "Menggantikan pencatatan manual/terpisah dengan satu basis data terpusat (PostgreSQL).",
            "Memantau progres permintaan dari pengajuan hingga selesai melalui alur 3 tahap yang terdokumentasi.",
            "Mencegah jadwal ruang rapat bentrok dan menampilkan ketersediaan ruangan secara langsung.",
            "Mengingatkan jatuh tempo pajak kendaraan (H-14) dan mencatat riwayat service.",
            "Memberi kendali akses berbasis peran (karyawan, PIC, kabag, admin) yang diterapkan di frontend "
            "dan backend."),
        h2("Gambaran arsitektur aplikasi"),
        p("Aplikasi memakai arsitektur tiga lapis: antarmuka Single Page Application (React) di browser, "
          "REST API (Node.js/Express) sebagai lapisan logika bisnis, dan lapisan data (Prisma ORM + "
          "PostgreSQL + penyimpanan berkas). Perubahan jadwal rapat dan status maintenance dikirim ke "
          "browser secara real-time melalui Server-Sent Events (SSE)."),
        Diagram(377.7, 677.7, d_arsitektur),
        caption("Gambar 1. Arsitektur logis aplikasi (3 lapis)"),

        PageBreak(),
        h1("2. Pengguna & Hak Akses"),
        p("Sistem mengenal lima peran (*enum* `user_role`). Peran dan status aktif pengguna dibaca ulang dari "
          "database (bukan dari token), dengan cache singkat 5 detik di memori backend: perubahan lewat menu Akun & "
          "Akses langsung berlaku, perubahan lewat pgAdmin 4 berlaku paling lambat 5 detik, dan request yang mengubah "
          "data (POST/PUT/DELETE) selalu dicek langsung ke database. Tidak perlu login ulang."),
        table([25, 62, 87], [
            ["Peran", "Cara mendapatkan", "Ringkasan wewenang"],
            ["Karyawan", "Daftar mandiri lewat halaman Daftar Akun (satu-satunya peran yang bisa dipilih).",
             "Melihat data, mengajukan permintaan Pemeliharaan/Pengadaan, booking ruang rapat (edit/surat/cancel hanya booking yang dibuatnya sendiri)."],
            ["PIC", "Otomatis: karyawan yang menambahkan permintaan Pemeliharaan/Pengadaan pertamanya "
             "dinaikkan menjadi PIC.",
             "Seperti karyawan + memproses tahapan, mengedit & menghapus **data yang dibuatnya sendiri**; "
             "hanya melihat data kendaraan (tambah/ubah/hapus kendaraan hanya Admin dan Kabag)."],
            ["Kabag", "Diberikan Admin/Kabag lewat menu Akun & Akses (atau pgAdmin 4).",
             "Setara admin: mengedit/menghapus seluruh data, Mode Maintenance, Akun & Akses, dan tetap dapat "
             "mengakses menu yang sedang maintenance. Pengecualian: akun **Admin** tidak bisa disentuh Kabag "
             "(ubah role, ban/aktifkan, link reset kata sandi, verifikasi email hanya oleh Admin)."],
            ["Admin", "Diberikan Admin lain lewat menu Akun & Akses; admin pertama lewat pgAdmin 4 (tidak tersedia di form Daftar).",
             "Mengedit/menghapus seluruh data + Mode Maintenance, Akun & Akses (ban/aktifkan akun, kirim link "
             "reset, ubah role), tetap dapat mengakses menu yang sedang maintenance."],
            ["Pengelola Ruang Rapat (per biro)", "Diberikan Admin/Kabag lewat menu Akun & Akses dengan memilih *Pengelola Ruang - nama biro* (role `ruang_rapat` + kolom `users.ruang_satker`, migration 0042-0043). Biro Umum tidak punya pengelola karena ruangannya dikelola Admin.",
             "Setelah login langsung ke Jadwal Ruang Rapat; sidebar **hanya** berisi menu Jadwal Ruang Rapat, Approval Booking, dan Foto & Fasilitas Ruang. "
             "Menyetujui / menolak **booking di ruangan biro-nya** (menu Approval Booking, lihat 3.11); booking-nya sendiri di ruangan biro-nya langsung disetujui. "
             "Mengelola booking seperti pegawai lain, serta menambah, mengubah, dan menghapus ruangan (termasuk lokasi/lantai, maintenance ruangan), foto, "
             "dan fasilitas **hanya untuk ruangan biro-nya sendiri**; ruangan biro lain tidak tampil dan ditolak server (403). Dashboard, Pemeliharaan, Pengadaan, dan Kendaraan ditolak (frontend diarahkan "
             "ke Jadwal Ruang Rapat, API 403)."],
        ]),
        h2("Matriks hak akses per modul"),
        table([55, 15, 19, 20, 23, 21, 21], [
            ["Modul / aksi", "Publik", "Karyawan", "PIC", "Peng. Ruang", "Kabag", "Admin"],
            ["Landing page & jadwal rapat publik", "Lihat", "Lihat", "Lihat", "Lihat", "Lihat", "Lihat"],
            ["Dashboard", "-", "Lihat", "Lihat", "-", "Lihat", "Lihat"],
            ["Pemeliharaan / Pengadaan: lihat & ajukan", "-", "Ya", "Ya", "-", "Ya", "Ya"],
            ["Pemeliharaan / Pengadaan: proses tahap, edit, hapus", "-", "-", "Data sendiri", "-", "Semua", "Semua"],
            ["Kendaraan: lihat", "-", "Ya", "Ya", "-", "Ya", "Ya"],
            ["Kendaraan: lihat detail", "-", "Ya", "Ya", "-", "Ya", "Ya"],
            ["Kendaraan: tambah", "-", "-", "-", "-", "Ya", "Ya"],
            ["Kendaraan: ubah, hapus, foto, dokumen, service", "-", "-", "-", "-", "Ya", "Ya"],
            ["Kendaraan: pinjam & unduh PDF formulir", "-", "Ya", "Ya", "-", "Ya", "Ya"],
            ["Kendaraan: ubah, kembalikan, hapus peminjaman", "-", "Buatan sendiri", "Buatan sendiri", "-", "Semua", "Semua"],
            ["Ruang Rapat: lihat jadwal & booking baru", "-", "Ya", "Ya", "Ya", "Ya", "Ya"],
            ["Ruang Rapat: edit, surat/status, cancel booking", "-", "Buatan sendiri", "Buatan sendiri", "Buatan sendiri", "Semua", "Semua"],
            ["Ruang Rapat: booking langsung disetujui (tanpa antre approval)", "-", "-", "-", "Ruangan biro sendiri", "Semua", "Semua"],
            ["Approval Booking: setujui / tolak booking", "-", "-", "-", "Ruangan biro sendiri", "Semua", "Semua"],
            ["Foto & Fasilitas Ruang: tambah & ubah ruangan, foto, fasilitas", "-", "-", "-", "Biro sendiri", "Semua", "Semua"],
            ["Foto & Fasilitas Ruang: hapus ruangan", "-", "-", "-", "Biro sendiri", "Semua", "Semua"],
            ["Foto & Fasilitas Ruang: atur *wajib approval* per ruangan", "-", "-", "-", "Biro sendiri", "Semua", "Semua"],
            ["Akun & Akses, Riwayat, Settings (Pendaftaran Akun, Kiosk, Mode Maintenance)", "-", "-", "-", "-", "Ya", "Ya"],
            ["Kelola akun Admin (role, ban, link reset, verifikasi)", "-", "-", "-", "-", "-", "Ya"],
            ["Akses menu saat maintenance", "-", "-", "-", "-", "Ya", "Ya"],
        ]),
        note("Otorisasi diterapkan dua lapis: tombol/menu disembunyikan di frontend, dan setiap endpoint API "
             "memeriksa ulang peran (HTTP 403 bila ditolak)."),

        PageBreak(),
        h1("3. Modul & Fitur"),
        h2("3.1 Landing Page & Layar Kiosk"),
        *bullets(
            "Halaman awal (**/**) memakai lebar layar penuh (maks. 1800px, tanpa ruang kosong kiri-kanan di monitor lebar; klik logo Biro Umum di navbar/footer kembali ke awal halaman) dan berisi hero, ringkasan modul, dan jadwal ruang rapat (tampilan grid "
            "ruangan x tanggal per bulan, sama dengan menu Ruang Rapat) yang diperbarui real-time. Tautan ke kiosk "
            "(tombol *Kiosk & booking tamu*, tautan footer, sorotan *Tampilan kiosk*, info booking tamu di FAQ) bisa **ditampilkan / disembunyikan** "
            "Admin/Kabag lewat Settings (panel *Kiosk di Landing Page*; default disembunyikan, berubah real-time); halaman /jadwal-rapat sendiri tetap ada dan bisa ditutup lewat Mode Maintenance *Kiosk*.",
            "Tampilan landing: hero dengan aurora, grid titik, partikel emas, kata judul berganti, kartu live "
            "*Ruang rapat hari ini* berbingkai cahaya + chip kaca melayang; judul bagian disorot emas; kartu layanan "
            "berikon besar samar; bagian *Cara mengajukan* berupa pita gelap. Bila OS meminta gerakan dikurangi "
            "(mis. Windows *Animation effects* mati), gerakan besar dimatikan tetapi efek halus (fade, kilau, kelip) tetap jalan.",
            "Halaman kiosk **/jadwal-rapat** menampilkan jadwal yang sama dalam mode baca saja untuk layar di "
            "dekat ruang rapat, dengan latar krem. Bagian atasnya berupa hero gelap bermotif kawung berlabel *Kiosk informasi*: "
            "judul *Jadwal Ruang Rapat*, jam live (jam:menit + detik) & tanggal lengkap, sapaan sesuai jam (pagi/siang/sore/malam), "
            "ringkasan hari ini (*Rapat hari ini*, *Sedang berlangsung*, *Ruangan tersedia* x/total), indikator *Live*, "
            "tombol *Layar per ruangan* (ke /ruang) & tombol layar penuh, serta papan *Status ruangan saat ini* (dengan keterangan warna "
            "dan tab bagian) berisi kartu tiap ruangan: foto sampul, kapasitas kursi, label Maintenance bila diblokir, status Tersedia / Segera dipakai "
            "(<= 15 menit) / Sedang dipakai, agenda berjalan + progres & sisa waktu atau agenda berikutnya (*Mulai dalam N menit*), "
            "timeline mini 07-19 (melebar otomatis bila ada rapat di luar jam itu, sama untuk semua kartu supaya sejajar) berisi blok rapat "
            "(lewat redup, berjalan merah, nanti emas) dan penanda waktu sekarang, serta jumlah *rapat tersisa hari ini*; klik kartu = foto & fasilitas. "
            "Di bawah papan ada pita bergeser *Agenda hari ini* (rapat yang sedang/akan berlangsung di semua ruangan, label *Berlangsung*, berhenti saat disentuh/hover). "
            "Data hari ini ikut sinyal real-time, dimuat ulang tiap menit & saat tanggal berganti. Layar dijaga tetap menyala (Screen Wake Lock). Bila jadwal gagal dimuat, indikator Live berganti *Offline* (jam data terakhir), "
            "kartu menampilkan *Status tidak diketahui* (tidak pernah ditebak Tersedia), dan dicoba ulang tiap 15 detik. "
            "Di bawahnya panel booking tamu (login Google), *Kalender booking* dengan keterangan warna status surat (merah *Belum ada surat*, "
            "biru *Surat ditinjau*, hijau *Surat diterima*), catatan bahwa jadwal hanya untuk dilihat, dan footer (tautan *Beranda*, *Layar ruangan*, *Masuk pegawai*). "
            "Tabel kalender di kiosk bertampilan khusus: header gelap dengan garis warna tema layar tiap ruangan, latar sel bermotif kawung "
            "(bukan putih polos), pemisah bulan biru-emas, dan kartu booking bergaris kiri sewarna status surat; landing & menu Ruang Rapat tetap tampilan biasa.",
            "Kiosk **/jadwal-rapat** berputar otomatis: ruangan berganti sendiri tiap 30 detik (Semua -> tiap ruangan) "
            "dan tabel digulir ke baris hari ini, dengan bilah waktu; disentuh = jeda 30 detik lalu lanjut; bisa dimatikan "
            "dengan tombol *Putar otomatis*; mati secara default bila dibuka dengan ?ruang=.",
            "**Menu per bagian** (satuan kerja, mis. Biro Umum, Biro Keuangan dan BMN, PPSDM Ketenagakerjaan) di "
            "landing page, kiosk, dan menu Ruang Rapat: hanya ruangan bagian itu yang tampil di kartu status, ringkasan, "
            "pita agenda, dan tabel jadwal; ada pilihan *Semua bagian*. Di kiosk, kartu status untuk *Semua bagian* tampil dalam satu baris yang digeser ke kiri-kanan (jari, trackpad, atau tombol panah) agar tidak memanjang ke bawah; satu bagian tetap berupa grid. Putar otomatis kiosk berputar di dalam bagian terpilih.",
            "Pilihan bagian & ruangan di landing page & kiosk tetap real-time dan tersimpan di URL, mis. "
            "**/jadwal-rapat?bagian=Biro%20Umum** atau **/jadwal-rapat?ruang=SERBAGUNA** (kiosk tiap satuan kerja bisa dibuka dengan link bagiannya).",
            "Layar per ruangan **/ruang/:ruang** (mis. **/ruang/serbaguna**, **/ruang/setjen-ii**) untuk tablet/monitor "
            "di depan tiap ruang: status besar Tersedia / Segera digunakan (<= 15 menit) / Sedang digunakan, rapat "
            "berlangsung (agenda, PIC, jam, sisa waktu), dan agenda 7 hari berupa slide per hari (strip tanggal, swipe/panah, "
            "hari berganti otomatis tiap 30 detik dengan bilah waktu, kembali ke hari ini setelah hari ke-7; disentuh = jeda 30 detik dengan hitung mundur lalu lanjut sendiri). Publik & baca saja, "
            "real-time + muat ulang tiap menit, layar dijaga tetap menyala (Wake Lock), tombol layar penuh. **/ruang** "
            "menampilkan daftar ruangan; di landing page tiap ruangan pada kartu *Ruang rapat hari ini* dan bagian "
            "*Layar per ruangan* (dikelompokkan per bagian) menautkan ke layarnya. Layar menampilkan satuan kerja & kapasitas ruangan, dan **tiap ruangan punya tema layar sendiri** (40 warna dalam 5 kelompok: merah & merah muda, jingga/kuning/cokelat, hijau, biru & ungu, netral; x 40 motif latar dalam 4 kelompok: batik & tradisional (Kawung, Parang, Truntum, Mega Mendung, dll.), garis, titik & lingkaran, geometris & alam; warna & motif dipilih admin dari daftar ringkas yang bisa dicari; isi awal 28 ruangan semuanya beda, migration 0034); warna status tetap hijau/kuning/merah di semua layar. Ruangan yang punya foto (Serbaguna, Setjen II, Biro Umum, serta 11 ruangan satuan kerja lain dari link dokumentasi spreadsheet) menampilkan "
            "**slideshow foto ruangan** (crossfade + zoom pelan, ganti otomatis tiap 5 detik (disentuh = jeda 10 detik), swipe/panah, ketuk = tampilan penuh "
            "yang tertutup sendiri setelah 45 detik) beserta daftar **fasilitas**. Foto & fasilitas diambil dari database "
            "(`GET /ruang-info`) dan dikelola Admin/Kabag & Pengelola Ruang Rapat di menu **Foto & Fasilitas Ruang** (lihat 3.9); "
            "perubahan langsung tampil di layar lewat SSE (topik ruang-info).",
            "**Booking ruang rapat untuk tamu** (tanpa akun pegawai): tombol *Login dengan Google untuk booking* "
            "di halaman kiosk **/jadwal-rapat** (di atas jadwal; tautan dari landing page sementara disembunyikan). Setelah login Google (OAuth 2.0 + PKCE), "
            "panel menampilkan foto & nama akun Google, email, masa berlaku sesi, tombol *Isi form booking* dan *Keluar*. Tamu mengisi form booking "
            "(popup; Esc atau tombol X menutup, klik di luar popup sengaja tidak menutup supaya isian & surat tidak hilang; Nama PIC terisi otomatis dari akun Google) "
            "yang **semua kolomnya wajib** (agenda, nomor surat, PIC, No. HP PIC, ruangan, tanggal, "
            "jam, file surat permohonan). **Tanggal wajib diisi lewat salah satu dari dua cara**: *Rentang tanggal* (hari berturut-turut, "
            "maks. 7 hari / 1 minggu) atau *Pilih beberapa tanggal* di kalender (boleh loncat-loncat, mis. Senin & Kamis saja, maks. 7 tanggal; "
            "tanggal di luar hari ini s/d 90 hari ke depan tampil redup); jam sama untuk semua tanggal; server menyimpan satu baris "
            "per rentang tanggal berurutan yang diikat `booking_group` (satu pengajuan); tombol Kirim baru aktif bila semua terisi. Saat submit wajib mengisi "
            "**captcha 6 angka** (gambar PNG dari server) yang **berlaku 5 menit** dan hangus setelah sekali dicek. "
            "Begitu ruangan, tanggal & jam dipilih, form langsung **mengecek ketersediaan** (jadwal publik, ikut real-time): "
            "daftar *Jam terisi* di ruangan itu ditampilkan, jam yang bentrok ditandai merah dan tombol Kirim dikunci; "
            "bila tersedia muncul tanda *Ruangan tersedia*. Server tetap mengecek ulang bentrok di dalam transaksi dengan kunci "
            "per ruangan (dua pengajuan bersamaan tidak bisa sama-sama lolos); bila keduluan (409), daftar jam terisi di form diperbarui. "
            "Pilihan ruangan menampilkan pratinjau ruangan (foto, kapasitas, fasilitas). File surat dicek isi aslinya (PDF/JPG/PNG, maks. 8 MB) "
            "sebelum dikirim. Captcha menampilkan hitung mundur masa berlaku dan tombol *Ganti captcha*; setiap pengajuan gagal otomatis memuat captcha baru.",
            "Sesi akun Google tamu **berlaku 7 hari**. Anti-spam: jeda 60 detik antar pengajuan, maks. 3 pengajuan "
            "per 24 jam dan 5 booking aktif per akun (dihitung per pengajuan, bukan per tanggal), satu pengajuan maks. 7 hari berturut-turut (rentang) atau 7 tanggal (pilih) & maks. 90 hari "
            "ke depan, rate limit per akun & IP, serta akun bisa diblokir admin. Daftar *Booking Anda* tampil di "
            "panel yang sama: satu kartu per pengajuan berisi ruangan, jam, jumlah & daftar tanggalnya, status approval (Menunggu / Disetujui), tombol *Batalkan* "
            "atau label *Dibatalkan oleh Anda* / *Ditolak* / *Dibatalkan Biro Umum* + alasannya. Alur lengkap kiosk & booking tamu ada di Gambar 12 (9.7).",
            "Kalender kiosk punya tombol **+ Booking / Tambah** di setiap sel ruangan-tanggal (seperti di menu Ruang Rapat pegawai): "
            "bila tamu sudah login Google, form booking terbuka dengan ruangan & tanggal sel itu terisi (tanggal lewat atau lebih dari 90 hari ditolak); "
            "bila belum login, tamu diarahkan ke tombol *Login dengan Google*. Kalender di landing page tetap hanya-lihat.",
            "Tamu bisa **mengedit booking miliknya sendiri** (tombol *Edit* di kartu *Booking Anda*) selama booking belum berjalan: "
            "semua kolom bisa diubah (agenda, nomor surat, PIC, No. HP, ruangan, tanggal dengan dua cara yang sama, jam, dan file surat; "
            "file surat wajib diunggah ulang), wajib captcha, dan berlaku untuk seluruh tanggal pengajuan yang belum lewat "
            "(tanggal yang sudah lewat, mis. 4 Nov dari pengajuan 4 & 6 Nov, dibiarkan sebagai riwayat). "
            "Judul *Jadwal bentrok* hanya muncul untuk bentrok jadwal sungguhan; penolakan lain punya judulnya sendiri. Bila SMTP di `.env` terisi, tamu menerima **email konfirmasi** ke alamat Google-nya saat mengajukan, mengedit (beserta data sebelumnya) dan membatalkan booking, termasuk bila **Biro Umum yang membatalkan** (seluruh booking atau tanggal tertentu, lengkap dengan alasan). Penjadwal di backend (`src/reminders.js`, tiap 5 menit) juga mengirim **email pengingat** H-1 dan 2 jam sebelum mulai (`REMINDER_JAM_SEBELUM`), satu kali per baris booking (penanda `reminder_h1_at` / `reminder_jam_at`, diklaim lewat UPDATE bersyarat sehingga tidak dobel), dan direset bila jadwal diedit; booking yang baru diajukan setelah batas pengingat lewat tidak diingatkan lagi. Semua email dikirim di latar belakang sehingga gangguan SMTP tidak menggagalkan simpan booking. Server memeriksa pemilik lewat `guest_id`, "
            "jadi tamu lain yang login mendapat 404 walau menebak ID booking. Perubahan dicek bentrok seperti booking baru "
            "(tanpa menghitung pengajuan itu sendiri), ikut batas anti-spam 6 pengiriman per 10 menit per akun, "
            "dan tercatat di riwayat aktivitas sebagai *ubah* oleh tamu. Jumlah rentang tanggal boleh berubah: baris lama dipakai ulang, "
            "kekurangan dibuat, kelebihan dihapus.",
            "Tamu bisa **membatalkan booking miliknya sendiri** (alasan opsional) selama booking belum lewat. Booking lebih dari "
            "1 tanggal: popup menampilkan daftar tanggal yang belum lewat untuk **dicentang** (ada *Pilih semua*); hanya tanggal "
            "yang dicentang yang batal, sisanya tetap aktif (rentang dipecah dengan logika yang sama dengan cancel per tanggal pegawai, "
            "satu `booking_group`), dan ruangan di tanggal itu langsung bisa dibooking orang lain. Booking 1 tanggal langsung batal; data "
            "tidak dihapus, pembatal dicatat di `cancelled_by_guest_id` dan tampil \"Dibatalkan oleh nama (tamu)\" di menu Ruang Rapat.",
            "Mengikuti Mode Maintenance menu *landing*; status dibaca dari endpoint publik tanpa login."),
        h2("3.2 Autentikasi"),
        *bullets(
            "Login email & kata sandi; validasi per kolom (email wajib & berformat benar, kata sandi wajib).",
            "Kotak **Ingat saya (30 hari)**: bila dicentang token berlaku 30 hari (`JWT_REMEMBER_EXPIRES_IN`) dan email "
            "terisi otomatis berikutnya (kata sandi tidak disimpan); tanpa centang tetap 8 jam. Logout/ban/ganti sandi tetap langsung mencabut sesi.",
            "Setelah login berhasil tampil **transisi layar penuh** sekitar 3 detik (sapaan sesuai waktu + nama); halaman berganti "
            "di belakangnya lalu terbuka ke Dashboard. Saat logout tampil transisi \"Sampai jumpa\", token dicabut di server, lalu kembali ke landing page "
            "(sesi yang berakhir karena hal lain, mis. token kedaluwarsa, diarahkan ke halaman login).",
            "Daftar Akun: nama (min. 3 huruf, boleh gelar), email kedinasan @kemnaker.go.id, nomor HP Indonesia, unit kerja, kata sandi "
            "diawali huruf besar, berisi angka, min. 10 karakter (maks. 128; daftar syarat tercentang otomatis di bawah kolom sandi). Setelah daftar, pengguna diarahkan ke halaman Login (tidak "
            "otomatis masuk). **Verifikasi email**: akun baru belum bisa login sampai pemilik email mengklik link verifikasi "
            "(berlaku 24 jam) yang dikirim ke alamat @kemnaker.go.id-nya, jadi orang lain tidak bisa membuat akun memakai email "
            "pegawai lain. Di halaman verifikasi, pemilik email wajib memasukkan kata sandi saat daftar; bila tidak cocok (email sempat "
            "didaftarkan ulang orang lain) verifikasi ditolak dan pemilik diminta daftar ulang, jadi akun tidak pernah aktif dengan sandi orang lain. "
            "Login sebelum verifikasi ditolak (kode EMAIL_UNVERIFIED) dengan tombol *Kirim ulang link verifikasi*. "
            "Email yang masih tertunda (belum diverifikasi) boleh didaftarkan ulang oleh pemilik aslinya: data & sandi akun tertunda "
            "diganti dan link baru dikirim ke kotak masuk pemilik email. Bila SMTP belum diisi / email tidak sampai, Admin/Kabag "
            "memverifikasi manual (tombol *Verifikasi* di menu Akun & Akses). Akun yang ada sebelum fitur ini dianggap sudah "
            "terverifikasi (migration 0036).",
            "Lupa kata sandi: link reset berlaku 1 jam, dikirim via email (SMTP) atau diteruskan admin dari "
            "menu Akun & Akses. Kata sandi baru mengikuti aturan yang sama dengan Daftar Akun (diawali huruf besar, ada angka, "
            "7-128 karakter), diperiksa di frontend dan backend.",
            "Login pegawai hanya dengan email & kata sandi. Login Google hanya untuk **tamu** yang booking ruang "
            "rapat dari halaman kiosk /jadwal-rapat (tabel `guest_accounts`, tidak bisa masuk aplikasi internal). Akun lama "
            "dengan domain lain tetap bisa login dengan email & kata sandi.",
            "Proteksi percobaan login: 5 kali per menit per kombinasi IP + email, dengan hitung mundur di "
            "layar; plus batas longgar 120 percobaan per menit per IP (`LOGIN_IP_MAX_PER_MIN`), karena satu kantor "
            "biasanya keluar lewat satu IP."),
        h2("3.3 Dashboard"),
        *bullets(
            "**Tampilan bergaya Hummingbird UI** (sejak 9 Des 2026, `frontend/src/hb-dashboard.css`, kelas `hb-*`): kartu putih "
            "bersudut lembut dengan garis tipis abu kebiruan, badge & ikon berwarna lembut, tombol bulat. Hummingbird asli butuh "
            "Tailwind v4, jadi gayanya ditiru tanpa paket tambahan dan hanya berlaku di halaman Dashboard; tema gelap ikut lewat variabel warna.",
            "Header berisi tanggal, sapaan, badge ringkasan (jumlah hal yang perlu ditindaklanjuti dan ruang rapat kosong), "
            "jam berjalan, dan tombol **Refresh**.",
            "Kartu ringkasan hal yang perlu ditindaklanjuti: permintaan Pending dan On Progress (gabungan "
            "Pemeliharaan + Pengadaan, dengan bilah porsi dari total permintaan), pajak kendaraan perlu tindakan (belum bayar + jatuh tempo H-14), dan "
            "jumlah ruang rapat kosong saat ini (dengan bilah porsi dari total ruang).",
            "Kartu modul Pemeliharaan & Pengadaan menampilkan komposisi status dalam diagram donat (Pending / "
            "On Progress / Selesai beserta persentasenya); kartu Kendaraan menampilkan jumlah belum bayar pajak dan peringatan pajak H-14.",
            "Warna dipakai konsisten hanya untuk status: merah = Pending, kuning = On Progress, hijau = Selesai.",
            "Pilihan tampilan Terang/Gelap di sidebar, berlaku di semua menu dashboard dan disimpan per browser; "
            "landing page dan halaman login tetap terang.",
            "Bila data gagal dimuat, tampil pesan error + tombol Coba lagi; angka tidak ditampilkan sebagai 0 "
            "(tampil \"-\" sebelum data pertama termuat, atau data terakhir beserta jamnya).",
            "Status ruang rapat saat ini: Kosong / Dipakai s.d. jam tertentu, termasuk booking multi-hari yang "
            "sedang berjalan.",
            "Daftar aktivitas terbaru gabungan Pemeliharaan & Pengadaan; klik baris untuk membuka menu terkait.",
            "Khusus Admin/Kabag: **Panel Admin/Kepala Bagian** di bawah kartu ringkasan. Kiri: daftar **Perlu Tindakan "
            "Anda** dalam bahasa sederhana (permintaan Pemeliharaan/Pengadaan Pending, permintaan reset kata sandi, "
            "kendaraan belum bayar pajak / jatuh tempo H-14, menu yang sedang maintenance) beserta langkah singkat dan "
            "tombol langsung ke menunya; bila kosong tampil \"Tidak ada yang perlu ditindaklanjuti\". Kanan: pintasan "
            "Akun & Akses (dengan badge jumlah permintaan reset), Riwayat Aktivitas, Foto & Fasilitas Ruang, dan "
            "Settings, masing-masing dengan penjelasan kegunaannya.",
            "Khusus Admin/Kabag (di Dashboard dan menu Akun & Akses): panel **Akun Tamu Booking Ruang Rapat** berisi semua akun yang pernah login Google di kiosk "
            "/jadwal-rapat, termasuk yang belum booking (nama, email, login terakhir, booking terakhir, total booking, jumlah dibatalkan sendiri) dengan tombol **Blokir / "
            "Buka blokir**; blokir langsung memutus sesi tamu tersebut. Tersedia pencarian nama/email dan ringkasan "
            "jumlah akun, sudah booking, dan diblokir; di Dashboard hanya 5 akun teratas yang tampil (tombol "
            "\"Tampilkan semua\"). Detail booking di menu Ruang Rapat menampilkan label nama & email tamu pengaju."),
        h2("3.4 Pemeliharaan & Pengadaan"),
        *bullets(
            "Pengajuan permintaan dengan dokumen pendukung (PDF/gambar/Office).",
            "Kartu ringkasan Total / Pending / On Progress / Selesai di atas tabel; klik kartu status untuk "
            "memfilter tabel (klik lagi atau kartu Total untuk menampilkan semua).",
            "Alur 3 tahap: (1) Analisa & HPS, (2) Invoice & Pembayaran - metode GUP (1-20), TUP (1-10) atau "
            "LS + tanggal, asal anggaran RM/PNBP, (3) Dokumentasi/BAST.",
            "Simpan Draf, Lanjut ke Tahap, Selesaikan (tanggal selesai otomatis).",
            "Filter per kolom, export Excel (.xlsx, Webix: nilai invoice berupa angka Rupiah, tanggal berupa tanggal) berdasarkan filter & rentang tanggal; pesan error + tombol Coba "
            "lagi bila data gagal dimuat."),
        h2("3.5 Kendaraan"),
        *bullets(
            "Data aset sesuai nomenklatur BMN: nama barang, merk, tipe, No BPKB, No Polisi (unik), plat "
            "khusus, tanggal perolehan, masa berlaku STNK, waktu pajak.",
            "Galeri hingga 6 foto (dikompres di browser, maks. 1600 px), dokumen PDF BPKB & STNK. Di modal "
            "Detail foto bisa dibuka ukuran penuh; Admin/Kabag dapat menambah, mengganti, dan menghapus "
            "foto (tetap maks. 6).",
            "Modal Detail: tombol **Edit Data** untuk mengubah semua data yang diisi saat Tambah Kendaraan "
            "(Admin/Kabag; karyawan & PIC hanya melihat).",
            "Status Tersedia / Digunakan / Servis; riwayat service per tanggal (satu catatan per tanggal) "
            "dengan invoice PDF.",
            "Pencarian dan filter pill: merek, status, tahun perolehan; tab Roda 2/4/6.",
            "Kartu ringkasan per tab (Total, Tersedia, Digunakan, Servis); kartu status sekaligus filter cepat.",
            "**Pinjam kendaraan** (tombol *Pinjam* di kolom Aksi, semua pegawai): form mengikuti formulir kertas "
            "*format pinjam mobil* - Merk/Type Mobil & Nomor TNKB (otomatis), Keperluan, Tanggal pemakaian & pukul pinjam (\"s.d\" = pukul dikembalikan dari form pengembalian), "
            "Peminjam & Pemakai Kendaraan Dinas. **Pengembalian** lewat tombol *Kembalikan* (di riwayat peminjaman, dan di kolom Aksi tabel "
            "selama ada peminjaman yang belum dikembalikan): kondisi + tanggal & pukul dikembalikan wajib, diterima opsional; tombol "
            "*Simpan & Export PDF* langsung mengunduh formulirnya. Kolom Status menampilkan keterangan *Dipinjam* (tanggal, jam, peminjam); "
            "kolom Aksi (Detail, Pinjam, Kembalikan) menempel di kanan saat tabel digulir. Masa pinjam (tanggal+jam pinjam s.d tanggal+jam dikembalikan; belum kembali = masih terbuka) "
            "tidak boleh beririsan dengan peminjaman lain kendaraan itu, jadi kendaraan yang belum dikembalikan tidak bisa dipinjam lagi "
            "(409, dicek dengan kunci per kendaraan); kendaraan berstatus Servis tidak bisa dipinjam. Ubah/hapus hanya pembuatnya "
            "atau Admin/Kabag (403). Tabel `kendaraan_pinjam` (migration 0044); setiap pinjam/ubah/hapus tercatat di Riwayat.",
            "**Export PDF** (satu file berisi peminjaman + pengembalian; bagian yang belum diisi tercetak kosong) dibuat di browser (jsPDF, `frontend/src/utils/pdfPinjamKendaraan.js`) dengan tata letak "
            "sama dengan formulir kertas; ruang di atas \"( nama )\" dikosongkan untuk tanda tangan basah (tanda tangan digital menyusul)."),
        h2("3.6 Ruang Rapat"),
        *bullets(
            "Daftar ruangan diambil dari database (tabel `ruang_profil`, dikelola Admin/Kabag di menu Foto & Fasilitas Ruang), "
            "isi awal 28 ruangan dari spreadsheet *Data Ruang Rapat di Sekretariat Jenderal Kemnaker* (migration 0033) ditambah Galeri Kemnaker (migration 0035), total 29, "
            "dikelompokkan per **bagian / satuan kerja**: Biro Umum (Biro Umum, Setjen II, Tri Dharma, Serbaguna, Graha Kemnaker, Galeri Kemnaker), "
            "Biro Keuangan dan BMN, Biro Perencanaan, Politeknik Ketenagakerjaan, Biro Hubungan Masyarakat, Biro Kerja Sama, "
            "Biro Organisasi dan SDM Aparatur, PPSDM Ketenagakerjaan, dan Pusat Pasar Kerja.",
            "**Hak ubah booking**: booking hanya bisa diedit dan dibatalkan (seluruh/sebagian) oleh **akun yang membuatnya**; "
            "Admin/Kabag boleh semua booking. Booking buatan orang lain tetap terlihat (detail saja, dengan keterangan terkunci) dan "
            "server menolak perubahan (HTTP 403). Booking tamu Google & data lama tanpa pembuat hanya bisa dikelola Admin/Kabag.",
            "**Isian wajib form booking pegawai per peran**: semua peran selain Admin/Kabag (Karyawan, PIC, Pengelola Ruang Rapat) "
            "wajib mengisi Nama PIC & No. HP PIC (dicek di frontend & backend, HTTP 400). *Admin/Kabag* boleh booking tanpa PIC "
            "(PIC kosong disimpan \"-\"; No. HP yang diisi tetap harus valid).",
            "**Nota dinas tidak lagi wajib** (sejak 8 Des 2026) dan diganti **approval per booking** (3.11): setiap booking baru "
            "(pegawai maupun tamu) berstatus *Menunggu approval* sampai diputus pengelola ruang rapat biro pemilik ruangan atau Admin/Kabag. "
            "Booking yang menunggu **belum mengunci slot**: beberapa pengajuan boleh menunggu di ruangan & jam yang sama. "
            "**Warna kartu di kalender mengikuti status approval** (sejak 9 Des 2026, berlaku juga di kiosk & landing): "
            "**merah** = *Menunggu Approval*, **hijau** = *Disetujui*; label status surat tidak lagi ditampilkan di tabel. "
            "Menyetujui satu pengajuan otomatis menolak pengajuan lain di ruangan & jam yang sama, sehingga hilang dari tabel. "
            "detail booking menampilkan status & pemutusnya. Booking yang ditolak otomatis dibatalkan (label *Ditolak* + alasan saat "
            "*Tampilkan yang dibatalkan* aktif). **Tab Surat di detail booking dihapus** (9 Des 2026): file surat tidak lagi diunggah lewat aplikasi; surat lama tetap tersimpan dan masih bisa diunduh lewat *Export Surat (ZIP)*.",
            "Tombol **Bagian** di atas kalender memilih bagian yang ditampilkan (default bagian pertama, ada *Semua bagian*); "
            "pilihan ruangan di form booking pegawai & tamu dikelompokkan per bagian. Backend menolak booking ke ruangan yang tidak ada di daftar.",
            "**Form booking pegawai berbentuk kartu** (sejak 9 Des 2026, `frontend/src/components/RuangKartu.jsx`): tombol *Booking Ruang Rapat* "
            "membuka dua langkah: (1) **pilih ruangan** dari kartu bergambar (foto sampul, lokasi, kapasitas, fasilitas, label *Tersedia* / *Maintenance*), "
            "bisa difilter per biro & dicari; ruangan yang maintenance tanpa periode tidak bisa dipilih; (2) **isi form** (agenda, PIC, tanggal, jam) dengan "
            "kartu ruangan terpilih di atasnya dan tombol *Ganti ruangan*. Klik sel kosong di kalender langsung ke langkah 2. "
            "Detail booking menampilkan **foto besar ruangan** (banner berisi nama, biro, lokasi, kapasitas, status approval, tombol slideshow foto). "
            "Aturan bentrok, maintenance, dan approval tetap dicek backend seperti biasa.",
            "Kartu ringkasan: booking hari ini, sedang berlangsung, ruang kosong sekarang, dan booking mendatang "
            "yang masih menunggu approval (dihitung dari bulan yang sedang ditampilkan).",
            "Grid jadwal: **nama ruangan horizontal** (kolom) dan **tanggal vertikal** (baris, dikelompokkan "
            "per bulan); header ruangan & kolom tanggal menempel saat digulir; penanda hari ini, hari libur "
            "nasional, cuti bersama, dan akhir pekan.",
            "Klik sel kosong (tombol **+ Booking**, muncul saat sel disorot) untuk langsung membuka form booking "
            "dengan ruangan & tanggal sel tersebut sudah terisi; sel yang sudah berisi booking punya tombol "
            "**+ Tambah** untuk booking jam lain di hari & ruangan yang sama.",
            "**Quick filter bulan** (pilih tahun lalu Jan-Des, tombol Bulan Ini) dan **infinite scroll**: bulan "
            "berikutnya dimuat otomatis saat digulir ke bawah, maks. 12 bulan sekaligus.",
            "**Pilih beberapa tanggal** (loncat-loncat, maks. 60) lewat kalender di form booking; tanggal berurutan "
            "digabung jadi satu booking, semua dicek bentrok sekaligus (satu bentrok = tidak ada yang disimpan). "
            "Centang **Jam berbeda tiap tanggal** untuk mengatur jam mulai & selesai masing-masing tanggal (tombol *Samakan semua*); "
            "API menerima `dates: [{ date, start, end }]`, tanggal berurutan hanya digabung bila jamnya sama, dan bentrok dicek per tanggal dengan jamnya sendiri.",
            "**Booking multi-hari** (maks. 90 hari, jam sama setiap hari) dengan label \"Hari 2/3\" di "
            "kalender.",
            "Cek bentrok berdasarkan irisan rentang tanggal dan jam; penguncian per ruangan mencegah "
            "double-booking bersamaan.",
            "**Cancel per tanggal** untuk **satu pengajuan** (kode booking_group): semua tanggal pengajuan, termasuk yang "
            "loncat-loncat, tampil di satu popup; tanggal yang dipilih saja yang dibatalkan; rentang otomatis dipecah bila "
            "tanggal di tengah dibatalkan.",
            "**Cancel tidak menghapus data**: booking/tanggal yang dibatalkan tetap tersimpan di database dengan "
            "status batal (cancelled_at, cancelled_by) dan **alasan pembatalan opsional** yang diisi di popup "
            "Cancel. Booking batal tidak tampil di jadwal, dashboard, dan export, serta diabaikan saat cek bentrok.",
            "Toggle **Tampilkan yang dibatalkan** di menu Ruang Rapat: booking batal tampil abu-abu & dicoret; "
            "klik untuk melihat alasan, siapa yang membatalkan, dan waktunya (`GET /ruang-rapat?include_cancelled=1`).",
            "Nomor surat (opsional), export Excel, "
            "\"Terakhir diedit oleh\", pembaruan real-time (SSE).",
            "Export Excel (.xlsx, Webix) per hari (booking multi-hari dipecah satu baris per tanggal) dengan kolom Tanggal, "
            "Ruang Rapat, Nama Rapat, PIC, Nomor Surat.",
            "**Export Surat (ZIP)** dengan rentang tanggal yang sama: semua file surat booking aktif diunduh "
            "dalam satu ZIP (+ daftar_surat.csv); nomor surat yang sama cukup satu file "
            "(`GET /ruang-rapat/surat-export`)."),
        h2("3.7 Settings - Mode Maintenance (Admin)"),
        *bullets(
            "Panel **Pendaftaran Akun** (Admin/Kabag): sakelar buka/sembunyikan Daftar Akun. Disimpan di `maintenance_mode` sebagai baris "
            "`daftar-tutup` (is_active = ditutup; belum ada baris = dibuka), dibaca publik lewat `GET /maintenance/public-status/daftar-tutup`. "
            "Saat ditutup, tautan Daftar di landing page & halaman Login disembunyikan, halaman /register menampilkan pemberitahuan, dan "
            "`POST /auth/register` ditolak (HTTP 403, kode DAFTAR_TUTUP). Akun yang sudah ada tetap bisa login.",
            "Panel **Kiosk di Landing Page** (Admin/Kabag): sakelar tampil/sembunyi tautan kiosk /jadwal-rapat di landing page. "
            "Disimpan di tabel `maintenance_mode` sebagai baris `kiosk-tampil` (is_active = ditampilkan; belum ada baris = disembunyikan), "
            "dibaca publik lewat `GET /maintenance/public-status/kiosk-tampil`, diubah lewat `PUT /maintenance/kiosk-tampil` (role lain 403). "
            "Baris ini bukan maintenance, jadi tidak dihitung di peringatan *menu sedang maintenance* Dashboard.",
            "Menonaktifkan menu Landing, Kiosk Jadwal Rapat, Dashboard, Pemeliharaan, Pengadaan, Kendaraan, Ruang Rapat dengan "
            "pesan khusus.",
            "Kiosk Jadwal Rapat (`kiosk`) menutup halaman publik /jadwal-rapat bagi pengunjung (halaman pemeliharaan "
            "+ pesan admin) dan menolak booking/pembatalan tamu Google (503); Admin/Kabag yang login tetap bisa "
            "membuka kiosk dengan banner pemberitahuan. Layar per ruangan /ruang tidak terpengaruh.",
            "Berlaku real-time lewat SSE; API menolak akses dengan HTTP 503 kecuali untuk admin.",
            "Halaman Profil (gaya Hummingbird UI sejak 9 Des 2026) menampilkan banner + avatar inisial, nama, email, tanggal terdaftar, "
            "unit kerja, peran; 3 kartu angka akun sendiri (Pemeliharaan & Pengadaan diajukan + yang selesai, pengajuan booking ruang rapat); "
            "tab **Informasi Akun** (nama, email, No. HP, unit kerja, metode login, tanggal terdaftar) dan **Booking Mendatang** (maks. 3, dengan status approval); "
            "kolom kanan grafik **Aktivitas Anda** 7 hari dan heatmap **Riwayat Aktivitas** 13 minggu dari tabel riwayat aktivitas "
            "(`GET /auth/me/ringkasan`, hanya data akun sendiri). Tombol **Edit profil** mengubah nama lengkap & No. HP "
            "akun sendiri (validasi sama dengan Daftar Akun) dan langsung tersimpan ke database; email, peran, "
            "dan unit kerja tetap tidak bisa diubah sendiri."),
        h2("3.8 Akun & Akses (Admin)"),
        *bullets(
            "Kartu ringkasan: total akun (jumlah admin/kabag/PIC), akun aktif, akun di-ban, dan permintaan "
            "reset kata sandi.",
            "Daftar semua akun (dengan avatar inisial): peran, status, metode login, tanggal daftar, login terakhir.",
            "Ban/aktifkan akun (kecuali akun sendiri), notifikasi permintaan reset kata sandi, kirim/salin "
            "link reset.",
            "Ubah role langsung dari tabel (dropdown + konfirmasi, `PUT /users/:id/role`): role akun sendiri tidak "
            "bisa diubah; memberi/mencabut role Admin hanya oleh Admin. Berlaku seketika (role dibaca dari "
            "database tiap request) dan tampilan pemilik akun diperbarui lewat SSE.",
            "Akun yang di-ban melihat popup *Akun Anda Diblokir* (melanggar ketentuan / spam berlebihan) saat "
            "login dengan kata sandi yang benar, atau langsung dikeluarkan bila sedang login. "
            "Link reset kata sandi yang masih berlaku ikut dihapus saat akun di-ban."),
        h2("3.9 Foto & Fasilitas Ruang (Admin & Pengelola Ruang Rapat)"),
        *bullets(
            "Menu **/foto-ruang** (Admin/Kabag untuk semua ruangan; Pengelola Ruang Rapat hanya ruangan biro-nya, satuan kerja terkunci ke biro itu) untuk mengelola **daftar ruang rapat per bagian** serta slideshow foto & daftar fasilitas yang tampil di "
            "layar depan tiap ruang rapat (/ruang/:ruang). Ruangan dipilih lewat tombol bagian lalu kartu ruangan (sampul serta jumlah foto & fasilitas).",
            "**Tambah Ruangan**: nama, satuan kerja / bagian (daftar pilihan yang bisa dicari: satuan kerja yang sudah punya ruangan beserta jumlahnya, lalu unit Sekretariat Jenderal, Inspektorat Jenderal, dan keempat Ditjen dari frontend/src/utils/satuanKerja.js; nama lain tetap boleh diketik), kapasitas kursi, **lokasi / lantai** (gedung, lantai, atau nomor ruang; maks. 150 karakter), link dokumentasi foto "
            "(mis. folder Google Drive), dan fasilitas (satu per baris, ikon dipilih otomatis). Ruangan baru langsung bisa dibooking dan "
            "tampil di jadwal, kiosk, landing, & layar ruangan.",
            "**Detail ruangan**: ubah nama (semua booking & foto ikut pindah ke nama baru), satuan kerja, kapasitas, lokasi / lantai, dan link foto. "
            "**Hapus ruangan** (Admin/Kabag; Pengelola Ruang Rapat hanya ruangan biro-nya) ditolak bila masih ada booking aktif hari ini/ke depan; riwayat booking lama tetap tersimpan (dan tetap bisa diedit selama ruangannya tidak diganti), foto ikut dihapus.",
            "**Blokir ruangan (maintenance)**: panel di atas Detail ruangan untuk menutup sementara satu ruangan (mis. renovasi, AC rusak) "
            "dengan keterangan opsional. Lama blokir dipilih: *Sampai dibuka lagi*, atau *Pilih tanggal* (dari tanggal - sampai tanggal; "
            "tanggal selesai dikosongkan = 1 hari). Selama periode blokir ruangan tidak bisa dibooking pegawai maupun tamu (dicek di server "
            "di dalam kunci booking ruangan untuk setiap tanggal booking; pindah ruangan atau ganti tanggal booking ke periode itu juga ditolak), "
            "dan di luar periode tetap bisa dibooking. Setelah tanggal selesai lewat, ruangan otomatis bisa dibooking lagi (layar yang terbuka lama seperti kiosk & layar ruangan memuat ulang status ruangan sesaat setelah tengah malam). Label **Maintenance** "
            "(dengan tanggalnya bila terjadwal, mis. *Maintenance 3 Nov - 5 Nov*) tampil di form booking, kartu ruangan admin, header tabel "
            "jadwal & kiosk, kartu status kiosk, landing, dan layar ruangan (banner besar saat hari ini termasuk periode). Dashboard hanya "
            "menghitung ruangan yang diblokir hari ini (tidak dihitung sebagai ruang kosong). Ruangan tanpa batas tanggal dinonaktifkan di "
            "pilihan form booking. Booking yang sudah ada tidak dihapus: admin diberi tahu jumlah booking aktif pada periode blokir supaya "
            "bisa dipindah/dibatalkan. *Buka blokir* mengembalikan ruangan; blokir, ubah periode/keterangan, dan buka blokir tercatat di Riwayat Aktivitas.",
            "Kapasitas & link dokumentasi foto tampil di popup foto ruangan, kartu ruangan di form booking, dan kartu status kiosk. "
            "Lokasi / lantai tampil di popup foto ruangan, kartu ruangan di form booking, judul detail ruangan, dan baris atas layar ruangan.",
            "**Tema layar ruangan** di panel Detail ruangan: pilih warna & motif latar dengan pratinjau; tema yang sudah dipakai ruangan lain "
            "ditandai supaya tiap layar tetap beda. Ruangan baru otomatis mendapat tema yang belum dipakai.",
            "Foto: tambah beberapa sekaligus (klik atau seret), maks. 12 per ruangan. Sebelum upload tiap foto "
            "bisa diberi keterangan dan **dipotong bagian bawahnya** (pratinjau area merah) untuk membuang "
            "watermark tanggal/alamat kamera. Browser mengecilkan foto ke maks. 1920px & menyimpan ulang sebagai "
            "JPEG (metadata EXIF/GPS terbuang); server memeriksa magic number & batas 5MB.",
            "Ubah keterangan langsung di kartu foto, geser urutan kiri/kanan, *Jadikan sampul* (foto pertama), "
            "dan hapus (file ikut dihapus dari server).",
            "Fasilitas: pilihan cepat (mikrofon, monitor, kamera, layar, proyektor, sound system, AC, Wi-Fi, dll.) "
            "atau fasilitas lain dengan ikon pilihan, urutan bisa diatur, lalu *Simpan fasilitas*. Fasilitas "
            "tampil di layar bila ruangan punya minimal 1 foto.",
            "Foto & fasilitas yang sama tampil di semua tempat yang menampilkan ruang rapat: header kolom tabel "
            "jadwal (kiosk, landing, menu Jadwal Ruang Rapat) & filter ruangan, kartu landing *Ruang rapat hari ini* "
            "dan *Layar per ruangan*, Dashboard, form booking pegawai & tamu (pratinjau ruangan yang dipilih), dan "
            "detail booking. Klik foto/nama ruangan = popup slideshow foto & fasilitas.",
            "Isi awal foto (Serbaguna, Setjen II, Biro Umum, dan 11 ruangan satuan kerja lain yang fotonya diunduh dari link "
            "dokumentasi Google Drive di spreadsheet) dari `backend/seed/ruang-foto/` lewat "
            "`npm run ruang:seed-foto` (sekali setelah migration 0033; ruangan yang sudah punya foto dilewati). Daftar ruangan, "
            "kapasitas, link foto, & fasilitas diisi migration 0033 dari spreadsheet data ruang rapat."),
        h2("3.10 Riwayat Aktivitas (Admin)"),
        *bullets(
            "Menu **/riwayat** (Admin/Kabag) = *audit trail*: siapa menambah, mengubah, menghapus, atau membatalkan data, kapan, "
            "di data mana, dan apa yang berubah. Mencakup Pemeliharaan, Pengadaan, Kendaraan (termasuk riwayat service), "
            "Ruang Rapat (booking pegawai & tamu Google, ubah jadwal, batal sebagian/seluruhnya + alasan), Ruangan & Foto "
            "(tambah/ubah/ganti nama/hapus ruangan, fasilitas, foto & urutannya), dan Akun "
            "(daftar & verifikasi email, ubah role, ban/aktifkan, link reset sandi, blokir tamu) dan Approval Booking (keputusan setujui/tolak booking ruang rapat).",
            "Tiap perubahan dicatat per kolom **sebelum -> sesudah** (mis. Status: Pending -> On Progress; Nilai HPS; Jam mulai), "
            "unggahan dokumen dicatat nama filenya (isi file tidak ikut disalin). Data yang **dihapus tetap ada jejaknya**: "
            "isi terakhirnya disimpan di riwayat. Simpan tanpa perubahan tidak dicatat. Daftar file (foto kendaraan, dokumentasi final) "
            "dibandingkan per isi file (1 diganti / ditambah / dihapus / urutan diubah). *Riwayat data ini* untuk booking mencakup satu "
            "pengajuan utuh walau dipecah karena batal sebagian (kolom ref_grup = booking_group, migration 0038), untuk ruangan "
            "termasuk nama lamanya bila pernah ganti nama.",
            "Tampilan garis waktu per hari; filter modul, jenis aksi, pelaku, rentang tanggal, dan pencarian (kode, nama data, "
            "nomor polisi, nama pelaku); tombol *Riwayat data ini* menampilkan seluruh riwayat satu data. Filter tersimpan di URL. "
            "Kartu ringkasan: aktivitas hari ini, 7 hari, hapus & batal 30 hari. **Unduh Excel** (.xlsx, maks. 20.000 baris) sesuai filter. Real-time (SSE).",
            "Tabel `riwayat_aktivitas` (migration 0037) hanya bisa ditambah: trigger database menolak UPDATE/DELETE, termasuk "
            "oleh admin. Nama, role, & email pelaku serta label data disimpan sebagai salinan saat kejadian. Pencatatan "
            "lewat `backend/src/audit.js`; gagal mencatat tidak menggagalkan aksi pengguna. Riwayat baru tercatat sejak fitur dipasang."),
        h2("3.11 Approval Booking Ruang Rapat (per booking)"),
        *bullets(
            "Pengganti nota dinas (migration 0049, menggantikan approval akses per akun dari migration 0046-0048 yang dihapus). "
            "Kolom `ruang_rapat.status_approval` = menunggu / disetujui / ditolak; booking lama dianggap disetujui. Berlaku untuk **semua ruangan**, "
            "dari dashboard maupun kiosk tamu.",
            "**Siapa yang memutus**: Pengelola Ruang Rapat yang biro-nya (`users.ruang_satker`) sama dengan biro pemilik ruangan "
            "(`ruang_profil.satuan_kerja`); **Admin dan Kabag** untuk semua ruangan. Ruangan Biro Umum / tanpa biro hanya diputus Admin/Kabag. "
            "Booking yang dibuat oleh pemberi approval ruangan itu sendiri langsung disetujui (riwayat: *Disetujui otomatis*).",
            "**Pengajuan bersaing**: yang mengunci slot hanya booking *disetujui* (booking baru yang bentrok dengan booking disetujui ditolak HTTP 409). "
            "Beberapa pengajuan *menunggu* boleh bertumpuk di ruangan & jam yang sama; tabel Persetujuan menandainya *Bentrok N pengajuan* dan dialog Setujui "
            "memperingatkan. Begitu satu pengajuan disetujui (manual, otomatis, atau booking disetujui dipindah jadwalnya), pengajuan lain yang bentrok "
            "**otomatis ditolak** dengan alasan jadwal bentrok (riwayat *Otomatis: ...*, email & badge ke pemohon). Hanya tanggal yang bentrok yang ditolak; "
            "booking rentang/multi-tanggal dipecah dan tanggal lainnya tetap menunggu. Pengajuan yang bentrok dengan booking disetujui tidak bisa disetujui (409). "
            "**Tolak** wajib disertai alasan (HTTP 400 bila kosong); booking "
            "yang ditolak otomatis dibatalkan (`cancelled_at` + alasan) sehingga slotnya lepas. Satu pengajuan multi-tanggal (`booking_group`) "
            "diputus sekaligus. Bila pemohon yang bukan pemberi approval mengubah tanggal/jam/ruangan booking yang sudah disetujui, statusnya "
            "kembali *Menunggu* (riwayat: *Jadwal diubah*); ubah agenda/PIC/surat saja tidak.",
            "Menu **/approval-booking** (semua akun login; `/akses-ruang` dialihkan ke sini) dengan tab **Persetujuan** (pemberi approval; "
            "kartu ringkasan Menunggu / Disetujui / Ditolak / Total, filter pil, pencarian, tombol Setujui & Tolak), **Booking Saya** "
            "(status tiap pengajuan, umpan balik/alasan penolakan, penanda BARU, kontak PIC ruangan untuk yang masih menunggu), dan "
            "**Riwayat Approval** (Excel, filter biro untuk Admin/Kabag). Keputusan dikirim lewat email ke pemohon bila SMTP diisi.",
            "**Riwayat Approval** (tabel `ruang_rapat_approval`): aksi ajukan / otomatis / disetujui / ditolak / ubah / batal, dengan booking, "
            "ruangan, biro, agenda, jadwal, pemohon (nama & email disalin; tamu ditandai *(tamu)*), pelaku, waktu, serta catatan/alasan. "
            "Riwayat tetap ada walau booking dihapus. Tombol riwayat di tabel membuka **garis waktu** satu pengajuan.",
            "Badge menu Approval Booking = booking menunggu yang bisa diputus + keputusan yang belum dibaca pemohon "
            "(`ruang_rapat.approval_dilihat_at`, ditandai lewat `PUT /approval-booking/saya/dilihat` tanpa broadcast). Real-time lewat topik SSE `approval-booking`.",
            "Tampilan publik: kalender kiosk menandai booking *Menunggu approval*; layar ruangan, landing (rapat hari ini), dan *Jadwal rapat hari ini* "
            "hanya menampilkan booking yang sudah disetujui. Daftar *Booking Anda* di kiosk tamu menampilkan status Menunggu / Disetujui / Ditolak. "
            "Pengingat email & dashboard hanya menghitung booking yang disetujui.",
            "**PIC per ruangan**: di Foto & Fasilitas Ruang, Admin/Kabag (semua ruangan) dan Pengelola Ruang Rapat (ruangan biro-nya) mengisi "
            "Nama PIC & No. HP/WhatsApp PIC (`ruang_profil.pic_nama`, `pic_hp`, migration 0047; HP format 08... / +628...). Kontak tampil dengan tombol "
            "WhatsApp & Telepon di form booking, detail booking, dan tab Booking Saya. Hanya untuk akun login lewat `GET /ruang-info/kontak`; "
            "tidak ikut `GET /ruang-info` publik (landing, kiosk, layar ruangan).",
            "Aturan pemberi approval ada di `backend/src/approvalBooking.js` (dipakai booking pegawai, tamu, dan route `/api/approval-booking`); "
            "keputusan dijalankan dalam transaksi setelah kunci ruangan."),

        PageBreak(),
        h1("4. Alur Proses Bisnis"),
        h2("4.1 Alur permintaan Pemeliharaan / Pengadaan"),
        Diagram(116.7, 211.7, d_alur_permintaan),
        caption("Gambar 2. Alur 3 tahap permintaan Pemeliharaan dan Pengadaan"),
        p("Setiap tahap memiliki status sendiri (`tahap1_status` .. `tahap3_status`). Kolom wajib diperiksa "
          "saat tombol Lanjut/Selesaikan ditekan; Simpan Draf menyimpan tanpa validasi kelengkapan. Karyawan "
          "yang mengajukan permintaan pertama otomatis menjadi PIC atas permintaan tersebut."),
        h2("4.2 Alur booking & pembatalan ruang rapat"),
        Diagram(306.7, 456.7, d_alur_booking),
        caption("Gambar 3. Alur booking ruang rapat, cek bentrok, dan cancel per tanggal"),
        h2("4.3 Alur autentikasi"),
        Diagram(503.2, 613.2, d_alur_auth),
        caption("Gambar 4. Alur daftar akun, login, dan logout"),

        PageBreak(),
        h1("5. Struktur Halaman (Frontend)"),
        table([42, 38, 18, 76], [
            ["Rute", "Halaman", "Akses", "Keterangan"],
            ["/", "Landing", "Publik", "Ringkasan modul + jadwal rapat real-time"],
            ["/jadwal-rapat", "Jadwal Rapat (kiosk)", "Publik", "Jadwal baca saja untuk layar besar + panel booking tamu (Google)"],
            ["/ruang, /ruang/:ruang", "Layar Ruangan", "Publik", "Status & agenda satu ruangan untuk tablet di depan ruang"],
            ["/login", "Login", "Publik", "Validasi kolom, anti-spam, transisi masuk"],
            ["/register", "Daftar Akun", "Publik", "Validasi lengkap, kirim link verifikasi email, lanjut ke Login"],
            ["/verifikasi-email", "Verifikasi Email", "Publik", "Tujuan link di email verifikasi (token di #fragment, sekali pakai)"],
            ["/forgot-password, /reset-password", "Lupa & Reset Kata Sandi", "Publik",
             "Link reset berlaku 1 jam; aturan sandi sama dengan Daftar Akun"],
            ["/dashboard", "Dashboard", "Pegawai*", "KPI, status ruang, aktivitas"],
            ["/pemeliharaan", "Pemeliharaan", "Pegawai*", "Daftar, tahapan, export"],
            ["/pengadaan", "Pengadaan", "Pegawai*", "Daftar, tahapan, export"],
            ["/kendaraan", "Kendaraan", "Pegawai*", "Aset, foto, dokumen, service, peminjaman + PDF"],
            ["/ruang-rapat", "Jadwal Ruang Rapat", "Login", "Kalender, booking, surat, export"],
            ["/profile", "Profil", "Login", "Data pengguna yang sedang masuk"],
            ["/akun", "Akun & Akses", "Admin", "Manajemen akun"],
            ["/riwayat", "Riwayat Aktivitas", "Admin/Kabag", "Audit trail semua modul: filter, riwayat per data, unduh Excel"],
            ["/settings", "Settings", "Admin", "Mode Maintenance per menu"],
            ["/foto-ruang", "Foto & Fasilitas Ruang", "Admin, Peng. Ruang", "Daftar ruang rapat per bagian, lokasi/lantai, foto slideshow & fasilitas, PIC per ruangan"],
            ["/approval-booking", "Approval Booking", "Login", "Persetujuan booking (Pengelola Ruang Rapat biro pemilik & Admin/Kabag), Booking Saya, Riwayat Approval"],
        ]),
        note("*Pegawai = semua peran login kecuali Pengelola Ruang Rapat (diarahkan ke /ruang-rapat; menunya hanya Jadwal Ruang Rapat, "
             "Approval Booking, dan Foto & Fasilitas Ruang)."),
        h2("Komponen bersama"),
        *bullets(
            "**ProtectedRoute** & **Sidebar**: layout halaman login yang dipasang sekali (sidebar tetap di "
            "tempat saat pindah menu), menu per peran; **MenuGate**: notifikasi maintenance per menu.",
            "**PageTransition** & **SlideTransition**: animasi masuk halaman dan animasi geser antar-tahap, "
            "dan antar-tab kendaraan.",
            "**RoomDateGrid** + **MonthFilter** + hook **useMonthSchedule**: grid jadwal ruang rapat per bulan "
            "dengan infinite scroll, dipakai menu Ruang Rapat, landing page, dan kiosk. Lebar kolom ruangan tetap (nama panjang "
            "maks. 2 baris); bila ruangan tidak muat, muncul tombol panah kiri/kanan + bayangan tepi; tabel juga bisa digeser dengan "
            "jari (layar sentuh) atau klik-tahan-seret mouse (klik di akhir seretan tidak membuka booking).",
            "**AuthContext**: sesi, peran, status maintenance, sinkronisasi berkala (30 detik, hanya saat tab terlihat) + sinyal live.",
            "**live.js** + hook **useLive**: satu koneksi SSE bersama per tab; halaman berlangganan topik "
            "modulnya dan memuat ulang data tanpa kedip saat ada perubahan dari pengguna lain. Tab yang sedang "
            "tersembunyi menunda muat ulang sampai dibuka lagi; polling berkala (utils/visibleInterval.js) juga berhenti selama tab tersembunyi.",
            "Hook **useIncrementalRows**: tabel Pemeliharaan, Pengadaan, dan Akun merender 50 baris dulu lalu menambah 50 "
            "baris otomatis saat digulir (ada tombol \"Tampilkan 50 lagi\"); filter, angka ringkasan, dan Export tetap memakai semua data.",
            "**App.jsx**: code splitting per halaman (React.lazy) -- pembukaan pertama hanya mengunduh halaman yang dibuka, "
            "halaman lain di-prefetch saat browser senggang; library (React, router, axios) dipisah ke berkas vendor yang tetap ter-cache antar-deploy.",
            "**Feedback**: popup konfirmasi/peringatan dan notifikasi toast yang seragam.",
            "**DocumentViewer**: pratinjau dokumen melalui Blob URL; **SessionTransition**: transisi layar penuh "
            "saat login/logout (dipasang sekali di App.jsx; mengikuti pengaturan kurangi-animasi perangkat).",
            "**utils**: validation.js (aturan validasi), holidays.js (hari libur otomatis), fileSignature.js "
            "(cek magic number), imageCompress.js."),

        PageBreak(),
        h1("6. Antarmuka API (REST)"),
        p("Seluruh endpoint berada di bawah prefix `/api`, bertukar data JSON (berkas dikirim sebagai data URL "
          "Base64, maks. 25 MB per request bertoken; tanpa token maks. 256 KB). Endpoint bertanda Login memerlukan header "
          "`Authorization: Bearer <JWT>`."),
        table([24, 70, 32, 48], [
            ["Kelompok", "Metode & path", "Akses", "Fungsi"],
            ["Auth", "POST /auth/register", "Publik", "Daftar akun karyawan (tanpa token); 403 DAFTAR_TUTUP bila pendaftaran ditutup"],
            ["", "POST /auth/login", "Publik", "Login, mengembalikan JWT (ditolak bila email belum diverifikasi)"],
            ["", "POST /auth/verify-email, /auth/resend-verification", "Publik", "Pakai & kirim ulang link verifikasi email"],
            ["", "POST /auth/forgot-password, /auth/reset-password", "Publik", "Minta & pakai link reset"],
            ["", "POST /auth/logout", "Login", "Cabut token (token_version naik)"],
            ["", "GET /auth/me", "Login", "Profil sesi"],
            ["", "GET /auth/me/ringkasan", "Login", "Angka, aktivitas 13 minggu & booking mendatang akun sendiri (halaman Profil)"],
            ["", "PUT /auth/me", "Login", "Ubah nama & No. HP akun sendiri"],
            ["Dashboard", "GET /dashboard/summary, /dashboard/activities", "Login", "Ringkasan KPI & aktivitas"],
            ["Pemeliharaan", "GET / , GET /:id, POST /", "Login", "Daftar, detail, ajukan"],
            ["", "PUT /:id, DELETE /:id", "PIC (milik)/Kabag/Admin", "Proses tahap, ubah, hapus"],
            ["Pengadaan", "GET / , GET /:id, POST /, PUT /:id, DELETE /:id", "Sama dengan Pemeliharaan",
             "Alur pengadaan"],
            ["Kendaraan", "GET / , GET /:id, GET /:id/services, GET .../invoice", "Login",
             "Data aset & riwayat service"],
            ["", "POST /, PUT /:id, DELETE /:id, POST/PUT/DELETE services", "PIC/Kabag/Admin",
             "Kelola aset, dokumen, service"],
            ["", "GET /:id/pinjam, POST /:id/pinjam; PUT/DELETE /:id/pinjam/:pinjamId; PUT /:id/pinjam/:pinjamId/kembali", "Pegawai; ubah/kembalikan/hapus: pembuat atau Admin/Kabag",
             "Peminjaman kendaraan (formulir pinjam mobil)"],
            ["Ruang Rapat", "GET /public-schedule, GET /stream (SSE)", "Publik", "Jadwal publik & sinyal real-time"],
            ["", "GET / , GET /:id, POST /, PUT /:id, DELETE /:id", "Login", "Kelola booking; POST menerima `dates` berupa tanggal atau { date, start, end } (jam per tanggal); booking baru berstatus menunggu kecuali dibuat pemberi approval ruangan itu"],
            ["Approval Booking", "GET /approval-booking/kelola?status=; PUT /approval-booking/:id/keputusan", "Peng. Ruang (ruangan biro sendiri), Admin/Kabag", "Daftar pengajuan per booking_group; setujui / tolak (alasan wajib untuk tolak, email ke pemohon)"],
            ["", "GET /approval-booking/saya; PUT /approval-booking/saya/dilihat; GET /approval-booking/jumlah", "Login", "Status booking sendiri + umpan balik; tandai dibaca; badge (menunggu + keputusan baru)"],
            ["", "GET /approval-booking/riwayat?lingkup=saya|kelola", "Login (saya); Peng. Ruang & Admin/Kabag (kelola)", "Riwayat approval: diajukan, otomatis, disetujui, ditolak, jadwal diubah, dibatalkan + alasan & pelaku"],
            ["Ruang Info", "GET /ruang-info/kontak", "Login", "Kontak PIC per ruangan (nama & No. HP)"],
            ["", "GET /:id/group-dates; POST /:id/cancel-dates", "Login", "Tanggal satu pengajuan; batalkan tanggal tertentu"],
            ["Tamu (Google)", "GET /auth/google, GET /auth/google/callback", "Publik", "Login Google tamu (OAuth 2.0 + PKCE)"],
            ["", "GET /guest/me, /guest/captcha, /guest/bookings; POST /guest/bookings, /guest/bookings/:id/cancel, /guest/logout; PUT /guest/bookings/:id", "Tamu (token Google 7 hari)",
             "Sesi, captcha 5 menit, booking milik sendiri, ajukan, edit & batalkan booking sendiri (semua atau tanggal terpilih), keluar"],
            ["", "GET /guest/admin/accounts; PUT /guest/admin/accounts/:id/block", "Admin/Kabag",
             "Daftar semua akun tamu Google & blokir"],
            ["Foto ruang", "GET /ruang-info, GET /ruang-info/foto/:id/file", "Publik", "Daftar ruang rapat per bagian + kapasitas, link foto, foto & fasilitas"],
            ["", "POST /ruang-info/foto; PUT /ruang-info/foto/:id, /ruang-info/urutan, /ruang-info/fasilitas; DELETE /ruang-info/foto/:id", "Admin/Kabag",
             "Tambah/ubah keterangan/urutkan/hapus foto & simpan fasilitas"],
            ["", "POST, PUT, DELETE /ruang-info/ruangan", "Admin/Kabag",
             "Tambah ruangan, ubah detail/nama (booking & foto ikut pindah), hapus ruangan"],
            ["", "PUT /ruang-info/maintenance", "Admin/Kabag",
             "Blokir/buka blokir ruangan (maintenance) + keterangan + periode opsional (mulai, sampai); balas jumlah booking aktif terdampak"],
            ["Maintenance", "GET /landing-status, GET /public-status/kiosk, GET /stream (SSE)", "Publik", "Status landing & kiosk, sinyal real-time"],
            ["", "GET / ; PUT /:menu_key", "Login; Admin/Kabag", "Baca & ubah mode maintenance"],
            ["Live", "GET /live/stream (SSE)", "Publik", "Satu sinyal real-time untuk semua modul"],
            ["Users", "GET /, GET /reset-requests/count, PUT /:id/status, PUT /:id/role, POST /:id/reset-link", "Admin/Kabag",
             "Akun & Akses"],
            ["Riwayat", "GET /riwayat, /riwayat/ringkasan, /riwayat/aktor, /riwayat/export", "Admin/Kabag",
             "Riwayat aktivitas (baca saja), ringkasan, daftar pelaku, data export (format=json untuk Excel, default CSV)"],
            ["Health", "GET /health", "Publik", "Cek backend hidup"],
        ]),
        note("Kode respons umum: 200/201 berhasil, 400 input tidak valid (dengan pesan jelas), 401 belum/sesi "
             "habis, 403 peran tidak berwenang, 404 data tidak ada, 409 bentrok/duplikat, 413 berkas terlalu "
             "besar, 429 terlalu banyak permintaan, 503 menu sedang maintenance. Akun yang di-ban mendapat kode "
             "`ACCOUNT_BANNED` (403 saat login, 401 pada request lain)."),

        PageBreak(),
        h1("7. Model Data"),
        p("Skema database didefinisikan di `backend/prisma/schema.prisma` dan diterapkan melalui 30 migration "
          "berurutan (0001 s.d. 0030). Relasi *created_by/updated_by* ke tabel users memakai ON DELETE SET "
          "NULL agar data tetap ada saat akun dihapus."),
        Diagram(137.2, 399.2, d_erd),
        caption("Gambar 5. Diagram relasi entitas (ringkas)"),
        table([32, 42, 100], [
            ["Tabel", "Isi", "Kunci & aturan penting"],
            ["users", "Akun pengguna", "email unik; role enum; password bcrypt; token reset disimpan sebagai hash; token_version untuk mencabut sesi"],
            ["pemeliharaan", "Permintaan pemeliharaan",
             "kode unik REQ-tahun-nnnn; kategori sarana/prasarana; status tahap enum"],
            ["pengadaan", "Permintaan pengadaan", "kode unik PGD-tahun-nnnn; nilai_hps desimal (18,2)"],
            ["kendaraan", "Aset kendaraan", "plate unik; foto JSON; dokumen BPKB/STNK"],
            ["kendaraan_service", "Riwayat service",
             "unik (kendaraan_id, tanggal_service); ikut terhapus bersama kendaraan"],
            ["kendaraan_pinjam", "Peminjaman kendaraan",
             "keperluan, tanggal_pakai, jam_mulai (jam pinjam; jam selesai = jam_kembali, kolom jam_selesai dihapus migration 0045), nama_peminjam/pemakai, kondisi, "
             "tanggal & jam kembali/terima (opsional); index (kendaraan_id, tanggal_pakai); ikut terhapus bersama kendaraan"],
            ["ruang_rapat", "Booking ruang rapat",
             "booking_date..end_date (CHECK end_date >= booking_date); end_time > start_time; batal = "
             "cancelled_at terisi + cancel_reason (tidak dihapus); guest_id terisi bila diajukan tamu; cancelled_by_guest_id bila dibatalkan tamu; "
             "status_approval CHECK menunggu/disetujui/ditolak + approval_catatan, approval_oleh, approval_at, approval_dilihat_at (migration 0049)"],
            ["guest_accounts", "Akun tamu (login Google)",
             "google_sub unik; is_blocked (blokir admin); token_version untuk mencabut sesi"],
            ["ruang_foto", "Foto slideshow ruang rapat", "room + sort_order (urutan, 0 = sampul); file di uploads/ruang-foto/"],
            ["ruang_profil", "Daftar ruang rapat (yang bisa dibooking)", "room = PK; satuan_kerja (bagian), kapasitas, link_foto, sort_order, tema (\"palet/motif\" layar ruangan); fasilitas JSONB [{ icon, label }]; maintenance, maintenance_ket, maintenance_at, maintenance_mulai & maintenance_sampai (ruangan diblokir sementara; periode NULL = sampai dibuka lagi); pic_nama & pic_hp (kontak PIC ruangan, migration 0047, hanya untuk akun login)"],
            ["ruang_rapat_approval", "Riwayat approval booking ruang rapat", "aksi CHECK ajukan/otomatis/disetujui/ditolak/ubah/batal; booking_id, pemohon_id, oleh_id SET NULL (riwayat tidak ikut terhapus); booking_group, room, satuan_kerja, agenda, jadwal; salinan nama/email pemohon & nama pelaku; catatan (migration 0049)"],
            ["maintenance_mode", "Status maintenance per menu", "menu_key unik"],
        ]),

        PageBreak(),
        h1("8. Aturan Validasi & Bisnis"),
        table([36, 138], [
            ["Area", "Aturan"],
            ["Daftar akun", "Nama 3-150 karakter (huruf, spasi, . , ' -); email valid berdomain @kemnaker.go.id; HP 08/62/+62 10-15 digit; "
             "unit kerja wajib; kata sandi 7-128 karakter, diawali huruf besar (A-Z) & berisi angka; email tidak boleh ganda (kecuali akun tertunda yang belum diverifikasi); "
             "akun baru harus verifikasi email (link 24 jam) sebelum bisa login."],
            ["Reset kata sandi", "Token reset 32-256 karakter dan belum kedaluwarsa (1 jam); kata sandi baru "
             "7-128 karakter, diawali huruf besar & berisi angka (sama dengan daftar akun)."],
            ["Login", "Email berformat benar; kunci 1 menit setelah 5 percobaan gagal per IP+email; akun "
             "yang di-ban ditolak dengan pesan ban hanya bila kata sandi benar (selain itu pesan umum "
             "\"Email atau kata sandi salah\")."],
            ["Pemeliharaan/Pengadaan", "Panjang teks sesuai kolom database; tanggal harus benar-benar ada "
             "(31 Feb ditolak); nominal angka >= 0; status hanya pending/on_progress/selesai; nomor GUP 1-20, "
             "TUP 1-10; asal anggaran RM/PNBP; metode pembayaran hanya GUP/TUP/LS; urgensi hanya rendah/sedang/tinggi; "
             "nama file dokumentasi final maks. 255 karakter."],
            ["Kendaraan", "Nama barang dari daftar BMN; jenis Roda 2/4/6; No Polisi unik (dicek sebelum foto/dokumen disimpan); "
             "saat edit, kendaraan dicek masih ada sebelum foto/dokumen disimpan; tanggal tahun 1950-2100, masa berlaku STNK & waktu pajak tidak sebelum tanggal perolehan; tanggal service tidak melebihi hari ini "
             "dan tidak ganda per tanggal; maks. 6 foto. Peminjaman: keperluan, tanggal, jam pinjam & nama peminjam wajib; masa pinjam "
             "tidak beririsan dengan peminjaman lain; tanggal & jam dikembalikan/diterima bebas dipilih (hanya dicek valid). Di modal Detail: mengosongkan tanggal & keluar dari status Servis tanpa "
             "riwayat service minta konfirmasi."],
            ["Ruang Rapat", "Jam selesai > jam mulai; rentang maks. 90 hari; tidak boleh beririsan tanggal+jam "
             "di ruangan yang sama (per tanggal dengan jamnya sendiri bila jam berbeda tiap tanggal); booking baru menunggu approval pengelola biro pemilik ruangan atau Admin/Kabag (yang mengunci slot hanya booking disetujui); Nama & No. HP PIC wajib (kecuali Admin/Kabag), nota dinas tidak wajib, nama PIC harus berisi huruf (\"-\" saja ditolak); No. HP PIC format 08... / +628... (sama dengan Daftar Akun; nilai lama seperti \"-\" tetap diterima selama tidak diubah); nomor surat maks. 100 karakter; nama file surat maks. 255 "
             "karakter."],
            ["Berkas", "Hanya PDF/JPG/PNG/WebP/DOC/DOCX/XLS/XLSX; isi dicek magic number di server & browser; "
             "surat rapat maks. 8 MB, dokumen lain maks. 12 MB; nama berkas disanitasi."],
        ]),

        PageBreak(),
        h1("9. Flowchart Aplikasi"),
        h2("9.1 Alur umum pengguna"),
        p("Pengunjung masuk lewat landing page. Halaman dashboard hanya bisa dibuka setelah login, dan setiap "
          "menu modul dapat ditutup oleh Mode Maintenance kecuali untuk admin & kabag."),
        flowchart(560, fc_umum),
        caption("Gambar 6. Flowchart alur umum: landing page, login, dashboard, dan menu"),
        PageBreak(),
        h2("9.2 Login dan lupa kata sandi"),
        p("Link reset kata sandi tidak pernah ditampilkan kepada peminta; link hanya dikirim ke email pemilik "
          "akun atau diteruskan oleh admin."),
        flowchart(580, fc_login),
        caption("Gambar 7. Flowchart login email/sandi dan lupa kata sandi"),
        PageBreak(),
        h2("9.3 Pemeriksaan setiap request API"),
        p("Setiap request ke modul yang memerlukan login melewati pemeriksaan berurutan di backend. Peran dan "
          "status akun dibaca ulang dari database, bukan dari isi token (cache 5 detik untuk request baca, "
          "dikosongkan setiap ada perubahan data; status maintenance di-cache 10 detik dengan cara yang sama)."),
        flowchart(562, fc_request),
        caption("Gambar 8. Flowchart pemeriksaan request API dan kode respons penolakannya"),
        PageBreak(),
        h2("9.4 Pemeliharaan & Pengadaan"),
        p("Kedua modul memakai alur yang sama. Tahapan diproses oleh kabag, admin, atau PIC untuk data yang "
          "dibuatnya sendiri; karyawan hanya melihat dan mengajukan."),
        flowchart(520, fc_tahapan),
        caption("Gambar 9. Flowchart permintaan Pemeliharaan / Pengadaan dari pengajuan hingga selesai"),
        PageBreak(),
        h2("9.5 Kendaraan"),
        p("Menambah, mengubah, menghapus, mengelola foto/dokumen, dan mencatat riwayat service kendaraan hanya "
          "untuk Admin dan Kabag. Karyawan dan PIC hanya bisa melihat daftar dan detail kendaraan (tanpa tombol edit)."),
        flowchart(445, fc_kendaraan),
        caption("Gambar 10. Flowchart tambah kendaraan dan pengelolaan dari modal Detail"),
        PageBreak(),
        h2("9.6 Ruang Rapat"),
        p("Semua peran dapat booking, mengedit booking & surat, dan membatalkan. Edit booking melewati "
          "pemeriksaan bentrok yang sama dengan booking baru."),
        flowchart(415, fc_rapat),
        caption("Gambar 11. Flowchart booking ruang rapat dan cancel per tanggal"),
        PageBreak(),
        h2("9.7 Kiosk & Booking Tamu"),
        p("Kiosk /jadwal-rapat terbuka untuk publik. Tamu tanpa akun pegawai booking lewat login Google; "
          "tanggal wajib dipilih lewat salah satu cara (rentang atau beberapa tanggal), dan server mengecek ulang "
          "anti-spam, captcha, dan bentrok sebelum menyimpan."),
        flowchart(600, fc_tamu),
        caption("Gambar 12. Flowchart kiosk jadwal rapat dan booking ruang rapat oleh tamu (login Google)"),
        PageBreak(),
        h2("9.8 Mode Maintenance & Akun"),
        p("Settings dan Akun & Akses hanya untuk admin dan kabag. Peran admin hanya dapat diberikan manual "
          "melalui pgAdmin 4."),
        flowchart(362, fc_admin),
        caption("Gambar 13. Flowchart Mode Maintenance dan pengelolaan akun"),
    ]


# ------------------------------------------------------ Model Infrastruktur
def d_topologi(g):
    g.group(62, 142.2, 470, 76, "PENGGUNA", "blue")
    for i, (t, s) in enumerate([("Pegawai Internal", ["browser PC / HP", "(jaringan kantor)"]),
                                ("Pengunjung Publik", ["Landing & jadwal rapat", "tanpa login"]),
                                ("Layar Kiosk", ["/jadwal-rapat, /ruang", "dekat ruang rapat"])]):
        g.box(72 + 155 * i, 163.2, 140, 45, t, s, "blue", SZ_L)
    g.arrow(142, 208.2, 142, 258.2)
    g.text(148, 235.2, "memuat HTML/JS", 6.8)
    g.arrow(297, 208.2, 297, 258.2, both=True)
    g.text(303, 235.2, "HTTPS REST + SSE", 6.8)
    g.arrow(452, 208.2, 452, 258.2)
    g.group(62, 238.2, 470, 150, "SERVER APLIKASI", "indigo")
    g.box(72, 258.2, 140, 50, "Frontend (statis)", ["Vite build -> dist/", "dev: Vite :5173"], "indigo", SZ_L)
    g.box(227, 258.2, 140, 50, "Backend API", ["Node.js 22 + Express 4", "port 4000  /api/*"], "indigo", SZ_L)
    g.box(382, 258.2, 140, 50, "Reverse Proxy (disarankan)", ["HTTPS / TLS di depan", "frontend & backend"],
          "plain", SZ_L)
    g.box(72, 331.2, 140, 45, "Prisma Client", ["query engine", "migrate deploy"], "wIndigo", SZ_L)
    g.box(227, 331.2, 140, 45, "File Upload & Log", ["backend/uploads/", "backend/logs/app.log"], "wIndigo", SZ_L)
    g.arrow(212, 283.2, 227, 283.2)
    g.arrow(262, 308.2, 187, 331.2)
    g.arrow(297, 308.2, 297, 331.2)
    g.group(62, 401.2, 300, 82, "SERVER DATABASE", "green")
    g.box(72, 421.2, 135, 52, "PostgreSQL 18", ["biro_umum_db", "port 5432"], "green", SZ_L)
    g.box(217, 421.2, 135, 52, "pgAdmin 4", ["administrasi DB", "peran admin manual"], "green", SZ_L)
    g.arrow(142, 376.2, 142, 421.2, both=True)
    g.text(148, 393.7, "TCP 5432", 6.8)
    g.arrow(207, 447.2, 217, 447.2, both=True)
    g.group(372, 401.2, 160, 82, "EKSTERNAL (opsional)", "amber")
    g.box(382, 435.2, 140, 24, "SMTP (email reset)", [], "amber2", (7.5, 7.5, 0))
    g.arrow(357, 308.2, 512, 435.2)


def d_lapisan_keamanan(g):
    items = [("Header", "keamanan"), ("CORS", "origin"), ("Rate", "limit"), ("JWT +", "cek DB"),
             ("Role", "RBAC"), ("Maintenance", "mode"), ("Validasi", "input"), ("Magic", "number")]
    for i, (t, s) in enumerate(items):
        x = 59 + 60 * i
        g.box(x, 100.7, 54, 38, t, [s], "blue" if i % 2 == 0 else "indigo", SZ_XS)
        if i < len(items) - 1:
            g.arrow(x + 54, 119.7, x + 60, 119.7)
    g.text(297.02, 151.7, "Urutan pemeriksaan setiap request API sebelum menyentuh database/berkas", 7,
           align="center")


def isi_infra():
    return [
        h1("1. Topologi Sistem"),
        p("Sistem terdiri atas frontend statis (hasil build Vite), backend REST API Node.js, database "
          "PostgreSQL, dan penyimpanan berkas di disk server aplikasi. Layanan eksternal (SMTP) "
          "bersifat opsional dan hanya aktif bila dikonfigurasi."),
        Diagram(137.2, 487.2, d_topologi),
        caption("Gambar 1. Topologi infrastruktur"),
        h2("Arus komunikasi"),
        *bullets(
            "Browser memuat berkas statis frontend, lalu memanggil backend di `/api/*` (JSON melalui "
            "HTTP/HTTPS).",
            "Pembaruan real-time memakai **Server-Sent Events** (koneksi HTTP satu arah yang tetap terbuka): "
            "satu koneksi per tab ke `/api/live/stream` untuk semua modul (Pemeliharaan, Pengadaan, Kendaraan, "
            "Ruang Rapat, Maintenance, Akun). Setiap perubahan data yang berhasil mengirim sinyal nama modul, "
            "lalu halaman yang terbuka mengambil ulang datanya setelah jeda acak 0-2 detik per tab (supaya ribuan tab "
            "tidak refetch serentak). Heartbeat 25 detik, reconnect otomatis 3 detik, "
            "dan setelah reconnect semua halaman memuat ulang sekali.",
            "Syarat deploy real-time: backend dijalankan sebagai satu proses (bukan cluster/beberapa instance), "
            "reverse proxy tidak mem-buffer `/api/live/stream`, dan TRUST_PROXY=true bila di belakang proxy.",
            "Kapasitas: maks. 5.000 koneksi live total dan 3.000 per IP (`SSE_MAX_TOTAL`, `SSE_MAX_PER_IP`); "
            "Nginx perlu `worker_connections` besar (tiap koneksi live = 2 koneksi Nginx). Log request ditulis async "
            "ke `logs/app.log` (log error tetap sinkron; `LOG_HTTP_CONSOLE=false` di production supaya baris per request "
            "tidak ikut dicetak ke console).",
            "**Cache respons bersama** (`backend/src/responseCache.js`, `RESPONSE_CACHE_MS`, default 5 detik) untuk daftar yang "
            "isinya sama bagi semua pengguna: Pemeliharaan, Pengadaan, Kendaraan, jadwal Ruang Rapat (internal & publik), "
            "Dashboard, status maintenance, dan info ruang. Dipasang setelah cek login/role/maintenance; setiap perubahan "
            "data lewat aplikasi langsung mengosongkan cache; request bersamaan untuk URL yang sama menunggu satu query; "
            "isi disimpan juga dalam bentuk gzip (daftar ribuan baris beberapa MB terkirim ratusan KB).",
            "Login/logout tidak lagi mengirim sinyal live ke semua tab (kolom \"Terakhir Login\" di menu Akun terbarui saat "
            "halaman dibuka ulang). Cek kata sandi (bcryptjs) berjalan di worker thread (`backend/src/password.js`) sehingga "
            "lonjakan login tidak memperlambat pengguna lain.",
            "Load test lokal 4 Nov 2026 (data uji 4.000 pemeliharaan, 4.000 pengadaan, 23.555 booking; ada penyimpanan data "
            "tiap 2 detik): 500 pengguna aktif terus-menerus -> median 15 ms, 0 gagal; 1.000 -> median 80 ms; 2.000 -> "
            "median 0,37 detik, ~1.000 request/detik; 2.000 pengunjung landing page -> median 5 ms, 0 gagal; 3.000 koneksi "
            "live tersambung semua. Sebelum optimasi, 200 pengguna saja sudah median 9 detik.",
            "Hemat beban server: tab yang tersembunyi tidak polling dan menunda muat ulang dari sinyal SSE; Nginx "
            "mengompres (gzip) JS/CSS/JSON/CSV kecuali stream SSE; berkas `/assets/` ber-hash di-cache 30 hari; frontend "
            "dipecah per halaman sehingga unduhan pertama sekitar setengah dari sebelumnya.",
            "Backend mengakses PostgreSQL melalui Prisma Client (TCP 5432); pgAdmin 4 dipakai admin untuk "
            "administrasi database.",
            "Berkas unggahan disimpan di `backend/uploads/` dan tidak diekspos sebagai folder publik; isi "
            "berkas hanya diambil lewat endpoint yang terautentikasi."),

        PageBreak(),
        h1("2. Komponen & Teknologi"),
        table([26, 70, 78], [
            ["Lapisan", "Komponen", "Versi / keterangan"],
            ["Frontend", "React, React DOM", "18.3"],
            ["", "React Router DOM", "7.18 (routing SPA)"],
            ["", "Axios", "1.23 (HTTP client, interceptor token & 401)"],
            ["", "Vite + @vitejs/plugin-react", "8.4 (dev server :5173, build ke dist/)"],
            ["", "jsPDF", "4.2 (PDF formulir peminjaman kendaraan, dibuat di browser)"],
            ["", "Webix (GPLv3)", "11.4 (tabel Akun & export Excel .xlsx; mode CSP-aman, SheetJS lokal di /webix/extras)"],
            ["", "Tailwind CSS 3 (dibundel saat build) + app-theme.css; font dibundel lokal: Inter variabel (isi), Plus Jakarta Sans (judul), JetBrains Mono (jam)", "Styling & animasi, tanpa CDN"],
            ["Backend", "Node.js", "22 LTS"],
            ["", "Express", "4.22 (REST API, port 4000)"],
            ["", "Prisma ORM & Prisma Client", "6.19"],
            ["", "jsonwebtoken", "9 (JWT HS256, masa berlaku 8 jam)"],
            ["", "bcryptjs", "2.4 (hash kata sandi, cost 12)"],
            ["", "nodemailer", "10 (email reset kata sandi, opsional)"],
            ["", "cors, dotenv", "CORS & konfigurasi environment"],
            ["Database", "PostgreSQL", "18 (database biro_umum_db, port 5432)"],
            ["", "pgAdmin 4", "Administrasi database & pemberian peran admin"],
            ["Tooling", "nodemon", "Auto-restart backend saat pengembangan"],
        ]),
        h2("Struktur kode sumber"),
        table([40, 134], [
            ["Folder", "Isi"],
            ["backend/src/routes", "auth, dashboard, pemeliharaan, pengadaan, kendaraan, ruangRapat, maintenance, users"],
            ["backend/src/middleware", "auth (JWT & peran), maintenance, security (header, rate limit, batas SSE)"],
            ["backend/src", "prisma.js, validate.js, fileStorage.js, fileSignature.js, token.js, mailer.js, logger.js"],
            ["backend/prisma", "schema.prisma dan 30 migration (sumber kebenaran skema)"],
            ["backend/scripts", "db-verify.js (cek kolom & jumlah baris), cleanup-uploads.js (berkas yatim)"],
            ["backend/sql", "production_schema.sql (instalasi database production baru), role_management.sql, arsip pra-Prisma"],
            ["frontend/src", "pages, components, context (AuthContext), live.js + hooks (useLive, SSE), utils"],
        ]),

        PageBreak(),
        h1("3. Lingkungan"),
        table([24, 70, 80], [
            ["Aspek", "Pengembangan (lokal)", "Produksi (disarankan)"],
            ["Frontend", "npm run dev (Vite, http://localhost:5173)",
             "npm run build, berkas dist/ disajikan web server/reverse proxy"],
            ["Backend", "npm run dev (nodemon, http://localhost:4000)",
             "npm start di bawah process manager (mis. PM2/NSSM) agar otomatis restart"],
            ["Database", "PostgreSQL 18 lokal (localhost:5432)",
             "Server PostgreSQL terpisah/terkelola dengan backup terjadwal"],
            ["Skema", "npx prisma migrate deploy", "npx prisma migrate deploy saat rilis"],
            ["Akses", "HTTP", "HTTPS melalui reverse proxy, TRUST_PROXY=true"],
            ["Berkas", "backend/uploads di disk lokal", "Disk persisten + backup, atau object storage (S3-compatible)"],
        ]),
        note("Catatan: platform serverless (mis. Vercel) tidak menyimpan berkas lokal secara permanen, sehingga "
             "backend sebaiknya dijalankan di server/VPS dengan disk persisten."),
        h1("4. Konfigurasi Environment (backend/.env)"),
        table([58, 16, 100], [
            ["Variabel", "Wajib", "Fungsi"],
            ["DATABASE_URL", "Ya", "Koneksi PostgreSQL (postgresql://user:pass@host:5432/biro_umum_db)"],
            ["JWT_SECRET", "Ya", "Kunci tanda tangan token, minimal 32 karakter (server menolak start bila kurang)"],
            ["JWT_EXPIRES_IN", "Tidak", "Masa berlaku token, default 8h"],
            ["JWT_REMEMBER_EXPIRES_IN", "Tidak", "Masa berlaku token bila \"Ingat saya\" dicentang, default 30d"],
            ["APP_TIMEZONE", "Tidak", "Zona waktu kantor untuk tanggal/jam hari ini (booking tamu, dashboard), default Asia/Jakarta"],
            ["FRONTEND_URL", "Ya", "Origin yang diizinkan CORS & dasar link reset kata sandi"],
            ["PORT", "Tidak", "Port backend, default 4000"],
            ["TRUST_PROXY", "Tidak", "true bila di belakang reverse proxy agar IP klien terbaca benar"],
            ["HOST", "Tidak", "Alamat yang didengarkan backend; default 127.0.0.1 bila TRUST_PROXY=true, selain itu 0.0.0.0"],
            ["PRISMA_LOG", "Tidak", "true untuk log peringatan Prisma"],
            ["SMTP_HOST / PORT / USER / PASS, MAIL_FROM", "Tidak",
             "Mengirim email reset kata sandi; bila kosong permintaan masuk ke notifikasi admin"],
            ["GOOGLE_CLIENT_ID / CLIENT_SECRET / CALLBACK_URL", "Tidak",
             "Login Google untuk tamu booking ruang rapat; CALLBACK_URL (…/api/auth/google/callback) harus "
             "terdaftar di Google Cloud Console. Bila kosong tombol login Google menampilkan pesan belum dikonfigurasi"],
            ["VITE_API_URL (frontend)", "Tidak", "Alamat API untuk frontend, default http://localhost:4000/api"],
        ]),

        PageBreak(),
        h1("5. Database"),
        *bullets(
            "DBMS PostgreSQL 18, database `biro_umum_db`, skema `public`; 8 tabel inti + tabel riwayat "
            "migration Prisma (`_prisma_migrations`).",
            "Perubahan struktur **hanya** melalui migration Prisma (0001 s.d. 0030) agar Prisma dan pgAdmin 4 "
            "selalu sinkron. Database production baru bisa dibuat sekali jalan dengan "
            "`backend/sql/production_schema.sql` (setara 0001 s.d. 0030, sudah mengisi `_prisma_migrations`). Cek sinkron: `npx prisma migrate status` dan `npx prisma migrate diff "
            "--from-schema-datasource ... --to-schema-datamodel ...` (read-only).",
            "Integritas dijaga di level database: UNIQUE (email, kode, plate, menu_key, service per tanggal), "
            "CHECK (kategori, status surat, jam & tanggal booking), foreign key dengan SET NULL/CASCADE, trigger "
            "updated_at & tanggal_selesai.",
            "Konkurensi booking ruang rapat memakai *advisory lock* per ruangan di dalam transaksi sehingga dua "
            "booking bersamaan tidak lolos cek bentrok.",
            "**Peringatan:** jangan pernah memakai DATABASE_URL produksi/utama sebagai "
            "`--shadow-database-url`; Prisma mengosongkan shadow database."),
        h1("6. Penyimpanan Berkas"),
        *bullets(
            "Berkas dikirim dari browser sebagai data URL Base64, divalidasi (tipe, ukuran, magic number), lalu "
            "disimpan ke `backend/uploads/<modul>/<tahun>/<bulan>/` dengan nama acak (timestamp + UUID). "
            "Ekstensi ditentukan dari tipe terverifikasi, bukan dari nama berkas.",
            "Isi berkas juga tersimpan di kolom `*_file_data` database untuk kompatibilitas; path disk tidak "
            "pernah dikirim ke klien.",
            "Foto kendaraan dikompres di browser (maks. 1600 px, JPEG kualitas 0.75) sebelum diunggah.",
            "Berkas yang tidak lagi direferensikan dapat dirapikan dengan `npm run uploads:cleanup` (laporan) "
            "atau `-- --apply` (dipindah ke uploads/_orphaned, tidak dihapus)."),
        h1("7. Jaringan & Port"),
        table([40, 60, 74], [
            ["Komponen", "Port / protokol", "Diakses oleh"],
            ["Frontend (dev)", "5173 / HTTP", "Browser pengguna"],
            ["Backend API", "4000 / HTTP(S), JSON + SSE", "Browser (origin FRONTEND_URL)"],
            ["PostgreSQL", "5432 / TCP", "Backend & pgAdmin 4 saja (jangan dibuka ke publik)"],
            ["SMTP", "465 (SSL) atau 587 / keluar", "Backend (opsional)"],
        ]),

        PageBreak(),
        h1("8. Keamanan"),
        Diagram(92.7, 153.7, d_lapisan_keamanan),
        caption("Gambar 2. Lapisan pemeriksaan keamanan pada setiap request"),
        table([32, 142], [
            ["Kontrol", "Implementasi"],
            ["Header keamanan", "API: CSP, X-Frame-Options DENY, X-Content-Type-Options nosniff, Referrer-Policy, "
             "Permissions-Policy, COOP/CORP; header X-Powered-By dimatikan. Halaman web (Nginx, "
             "docs/deploy/security-headers.conf): HSTS 1 tahun, CSP script-src 'self' (tanpa script inline), "
             "Referrer-Policy no-referrer, X-Frame-Options DENY."],
            ["Server web", "Nginx: hanya TLS 1.2/1.3, HTTP dialihkan ke HTTPS, versi Nginx disembunyikan "
             "(server_tokens off), file tersembunyi (.env, .git) ditolak."],
            ["CORS", "Hanya origin FRONTEND_URL; metode GET/POST/PUT/DELETE/OPTIONS."],
            ["Pratinjau dokumen", "DocumentViewer hanya membuat blob URL bertipe PDF/JPG/PNG/WEBP/Word/Excel; tipe lain dipaksa "
             "application/octet-stream supaya file HTML/SVG tidak bisa menjalankan script di domain aplikasi. Token reset sandi "
             "dipakai atomik (sekali pakai walau request bersamaan)."],
            ["Cache & HSTS", "Semua respons /api diberi Cache-Control: no-store (foto ruang publik menimpa dengan cache panjang); "
             "HSTS dikirim backend bila request datang lewat HTTPS (TRUST_PROXY=true)."],
            ["Rate limit", "Global 180 request/menit per akun (per IP bila belum login); login 5/menit per "
             "IP+email, 20 per 15 menit per akun (semua IP) dan 120/menit per IP; batas tabel limiter 50.000 kunci (penuh = 429); daftar 50/jam; lupa sandi 5/jam; reset 20/jam; koneksi SSE maks. "
             "200 per IP & 1000 total. Tamu Google: captcha 10/menit, submit booking 6/10 menit per akun & 20/10 menit per IP."],
            ["Captcha & anti-spam tamu", "Captcha 6 angka berupa gambar PNG yang digambar server (jawaban tidak ada di "
             "kode sumber gambar), disimpan sebagai hash, berlaku 5 menit, satu per akun dan hangus setelah sekali dicek. "
             "Jeda 60 detik, maks. 3 pengajuan/24 jam & 5 booking aktif per akun (dikunci advisory lock per akun)."],
            ["Autentikasi", "JWT HS256 berlaku 8 jam; peran & status aktif dibaca ulang dari database setiap "
             "request; akun yang di-ban langsung ditolak (kode ACCOUNT_BANNED) dan dikeluarkan dari sesi. "
             "Token membawa versi sesi (users.token_version) yang naik saat logout, reset kata sandi, atau "
             "ban, sehingga token lama langsung tidak berlaku walau belum kedaluwarsa. Login dengan email tidak "
             "terdaftar tetap menjalankan bcrypt agar waktu respons sama. Token tamu Google terpisah (audience "
             "guest-booking, berlaku 7 hari, versi sesi guest_accounts.token_version) dan ditolak oleh endpoint pegawai."],
            ["Kata sandi", "bcrypt cost 12; token reset acak 32 byte, disimpan sebagai hash SHA-256, berlaku "
             "1 jam, tidak pernah ditampilkan ke peminta publik; token dikirim di #fragment link sehingga "
             "tidak tercatat di log server."],
            ["Otorisasi", "RBAC per endpoint (requireRole) + aturan kepemilikan data PIC; akun Admin hanya dapat "
             "dikelola Admin (Kabag ditolak 403 saat mengubah role, mem-ban, membuat link reset, atau memverifikasi akun Admin, "
             "sehingga Kabag tidak bisa mengambil alih akun Admin); menu disembunyikan di frontend."],
            ["Validasi input", "Validasi tipe, panjang, tanggal, nominal di backend (validate.js) dan frontend; "
             "body JSON maks. 25 MB hanya untuk request bertoken sah (pegawai/tamu), tanpa token maks. 256 KB "
             "(mencegah banjir body besar tanpa login); ID di URL di luar batas INTEGER ditolak 400."],
            ["SQL injection", "Semua query lewat Prisma (ter-parameter); raw SQL hanya tagged template $executeRaw "
             "untuk advisory lock, tanpa $queryRawUnsafe berisi input pengguna. Query string diparse 'simple' "
             "(?a[b]=1 tidak menjadi objek) dan setiap field login/token/filter dicek bertipe teks, sehingga "
             "operator Prisma (mis. {\"not\": \"\"}) tidak bisa disisipkan ke WHERE. Middleware global "
             "(validateCommonInput) menolak karakter NUL, kunci __proto__/constructor/prototype, dan objek "
             "bersarang lebih dari 8 level."],
            ["Berkas", "Whitelist MIME + pemeriksaan magic number (foto kendaraan & ruangan hanya JPG/PNG/WEBP); "
             "nama berkas disanitasi; folder uploads tidak dipublikasikan; pratinjau lewat Blob URL."],
            ["Export CSV/Excel", "Export Excel (.xlsx) dibuat di browser lewat webix.toExcel (frontend utils/exportExcel.js): "
             "kolom teks ditulis sebagai sel teks, jadi isi dari pengguna/tamu (mis. agenda \"=HYPERLINK(...)\") tidak "
             "pernah dijalankan sebagai rumus dan nomor berawalan 0 tidak berubah. CSV di server (daftar isi ZIP surat) "
             "memberi awalan ' pada sel yang diawali = + - @ (backend/src/csv.js). Webix dimuat dalam mode CSP-aman "
             "(webix_strict, tanpa eval) dan library SheetJS-nya disajikan dari domain sendiri (/webix/extras), "
             "sehingga CSP script-src 'self' tetap berlaku."],
            ["Jaringan backend", "Bila TRUST_PROXY=true, backend hanya mendengarkan 127.0.0.1 (HOST bisa diubah), sehingga "
             "header X-Forwarded-For tidak bisa dipalsukan dari luar untuk lolos dari rate limit login."],
            ["Maintenance", "Menu dapat dikunci (HTTP 503) tanpa mematikan server."],
        ]),
        h1("9. Logging & Pemantauan"),
        *bullets(
            "Setiap request dicatat ke `backend/logs/app.log` dalam format JSON per baris: waktu, request_id, "
            "metode, path, status, durasi, user_id, peran.",
            "Error server dicatat lengkap (pesan, kode Prisma, stack) untuk pelacakan; setiap respons membawa "
            "header `X-Request-ID` untuk mencocokkan laporan pengguna dengan log.",
            "Endpoint `GET /api/health` untuk pemeriksaan hidup (uptime monitor); `npm run db:test` dan "
            "`npm run db:verify` untuk cek koneksi & struktur database.",
            "Disarankan: rotasi app.log (mis. logrotate/harian) agar ukuran berkas tidak terus membesar."),

        PageBreak(),
        h1("10. Backup & Pemulihan"),
        p("Data operasional berada di dua tempat: database PostgreSQL dan folder `backend/uploads/`. Keduanya "
          "harus dibackup bersamaan."),
        table([30, 100, 44], [
            ["Objek", "Cara backup", "Frekuensi disarankan"],
            ["Database", "pg_dump -Fc biro_umum_db > biro_umum_YYYYMMDD.dump (atau pgAdmin 4: Backup...)",
             "Harian + sebelum setiap migration/rilis"],
            ["Folder uploads", "Salin/arsipkan backend/uploads/ ke penyimpanan lain", "Harian"],
            ["Konfigurasi", "Simpan backend/.env di tempat aman (bukan di git)", "Setiap perubahan"],
            ["Kode sumber", "Repository git (commit & push rutin)", "Setiap perubahan"],
        ]),
        p("Pemulihan: buat database kosong, jalankan `pg_restore -d biro_umum_db berkas.dump`, kembalikan "
          "folder uploads, lalu verifikasi dengan `npx prisma migrate status` dan `npm run db:verify`. Simpan "
          "minimal 7 salinan harian dan uji pemulihan secara berkala."),
        h1("11. Prosedur Deployment"),
        *bullets(
            "1) Backup database dan folder uploads.",
            "2) Ambil kode terbaru, jalankan `npm install` di backend/ (otomatis `prisma generate`) dan "
            "frontend/.",
            "3) Terapkan skema: `npx prisma migrate deploy`; cek dengan `npx prisma migrate status`.",
            "4) Build frontend: `npm run build`, sajikan folder dist/ (fallback semua rute ke index.html) "
            "memakai docs/deploy/nginx.conf.example + security-headers.conf.",
            "5) Restart backend (`npm start` via process manager); cek `GET /api/health`.",
            "6) Uji singkat: login, buka tiap menu, buat & batalkan satu booking uji.",
            "Database lama yang dibuat dari script pgAdmin: tandai baseline dengan "
            "`npx prisma migrate resolve --applied 0001_init` sebelum migrate deploy (lihat "
            "backend/docs/PRISMA_PRODUCTION.md)."),
        h1("12. Rekomendasi Pengembangan Infrastruktur"),
        *bullets(
            "Pasang reverse proxy (Nginx/IIS) dengan sertifikat TLS dan aktifkan TRUST_PROXY=true.",
            "Jadwalkan backup otomatis database + uploads dan simpan salinan di lokasi terpisah.",
            "Pindahkan berkas ke object storage bila backend dijalankan di lebih dari satu server; pindahkan "
            "rate limit ke Redis untuk multi-server.",
            "Tambahkan rotasi log dan pemantauan uptime pada /api/health.",
            "Batasi akses port 5432 hanya dari server aplikasi dan komputer admin (firewall)."),
    ]


DOKUMEN = {
    "aplikasi": ("Model_Aplikasi_Biro_Umum.pdf", "Model Aplikasi",
                 "Dokumen ini menjelaskan model aplikasi web internal Biro Umum & Rumah Tangga: tujuan sistem, "
                 "pengguna dan hak aksesnya, modul serta fitur, alur proses bisnis, struktur halaman, antarmuka "
                 "API, model data, dan aturan validasi. Seluruh isi disusun berdasarkan kode sumber aplikasi yang "
                 "berjalan saat ini.", isi_aplikasi),
    "infra": ("Model_Infrastruktur_Biro_Umum.pdf", "Model Infrastruktur",
              "Dokumen ini menjelaskan model infrastruktur aplikasi: topologi dan komponen sistem, teknologi yang "
              "digunakan, lingkungan pengembangan dan produksi, konfigurasi, database, penyimpanan berkas, "
              "jaringan, keamanan, pencatatan log, serta prosedur backup, pemulihan, dan deployment.", isi_infra),
}

if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    out_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "_sumber")
    os.makedirs(out_dir, exist_ok=True)
    for key, (fname, judul, intro, body) in DOKUMEN.items():
        if which in ("all", key):
            path = os.path.join(out_dir, fname)
            build(path, judul, intro, body)
            print("ditulis:", path)
