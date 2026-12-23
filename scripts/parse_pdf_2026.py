#!/usr/bin/env python3
"""
Exact parser for the official Algerian MESRS BAC 2026 minimum averages PDF
(350 pages, Crystal/FastReport table cells in FlateDecode content streams).
Uses only Python standard library (zlib, re, json).
"""
import json
import re
import zlib
from collections import Counter, defaultdict
from pathlib import Path

PDF_PATH = Path("/home/antigravity/upload/07c3611f-0065-4259-9009-f053776ac323/معدلات-القبول-لحاملي-بكالوريا-2026.pdf")
OUT_PATH = Path("/home/antigravity/tawjih-app/scripts/bac2026_raw.json")


def parse_tounicode(cmap_text: str) -> dict[int, str]:
    mapping: dict[int, str] = {}
    for block in re.findall(r"beginbfchar(.*?)endbfchar", cmap_text, re.S):
        for src, dst in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
            code = int(src, 16)
            chars = bytes.fromhex(dst).decode("utf-16-be", errors="replace")
            mapping[code] = chars
    for block in re.findall(r"beginbfrange(.*?)endbfrange", cmap_text, re.S):
        for m in re.finditer(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[(.*?)\])", block, re.S):
            start = int(m.group(1), 16)
            end = int(m.group(2), 16)
            if m.group(3):
                dst_start = int(m.group(3), 16)
                for i, c in enumerate(range(start, end + 1)):
                    mapping[c] = chr(dst_start + i)
            elif m.group(4):
                arr = re.findall(r"<([0-9A-Fa-f]+)>", m.group(4))
                for i, h in enumerate(arr):
                    mapping[start + i] = bytes.fromhex(h).decode("utf-16-be", errors="replace")
    return mapping


def decode_pdf_literal(s: str) -> str:
    """Decode PDF literal string with WinAnsiEncoding & octal escapes."""
    out = bytearray()
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch == "\\" and i + 1 < n:
            nxt = s[i + 1]
            if nxt in "01234567":
                oct_str = nxt
                j = i + 2
                while j < n and len(oct_str) < 3 and s[j] in "01234567":
                    oct_str += s[j]
                    j += 1
                out.append(int(oct_str, 8) & 0xFF)
                i = j
                continue
            esc_map = {"n": 10, "r": 13, "t": 9, "b": 8, "f": 12, "(": 40, ")": 41, "\\": 92}
            if nxt in esc_map:
                out.append(esc_map[nxt])
                i += 2
                continue
            if nxt in ("\r", "\n"):
                i += 2
                if nxt == "\r" and i < n and s[i] == "\n":
                    i += 1
                continue
            out.append(ord(nxt) & 0xFF)
            i += 2
        else:
            out.append(ord(ch) & 0xFF)
            i += 1
    return out.decode("cp1252", errors="replace")


def decode_hex_string(hex_str: str, cmap: dict[int, str]) -> str:
    chars = []
    # 2-byte CID codes (4 hex chars each)
    for i in range(0, len(hex_str), 4):
        chunk = hex_str[i : i + 4]
        if len(chunk) < 4:
            continue
        code = int(chunk, 16)
        chars.append(cmap.get(code, ""))
    return "".join(chars)


def extract_text_from_cell(cell_body: str, font_cmaps: dict[str, dict[int, str]]) -> str:
    lines = []
    for bt in re.findall(r"(?:^|\r?\n)BT\s+(.*?)\s+ET(?=\r?\n|$)", cell_body, re.S):
        font_m = re.search(r"/(F\d+)\s+[\d.]+\s+Tf", bt)
        font_name = font_m.group(1) if font_m else ""
        cmap = font_cmaps.get(font_name, {})
        parts = []
        # Match either literal (...) Tj or hex <...> Tj
        for tm in re.finditer(r"(?:\(((?:\\.|[^\\()])*)\)|<([0-9A-Fa-f]+)>)\s*Tj", bt, re.S):
            if tm.group(1) is not None:
                parts.append(decode_pdf_literal(tm.group(1)))
            elif tm.group(2) is not None:
                parts.append(decode_hex_string(tm.group(2), cmap))
        line = "".join(parts)
        if line:
            lines.append(line)
    text = " ".join(l.strip() for l in lines if l.strip())
    text = re.sub(r"\s+", " ", text).strip()
    return text


def col_index_from_x(x: float) -> int | None:
    if 25 <= x < 60:
        return 0  # Code Etb
    if 60 <= x < 290:
        return 1  # Etablissement
    if 290 <= x < 350:
        return 2  # Code Fil
    if 350 <= x < 628:
        return 3  # Filiere
    if 628 <= x < 660:
        return 4  # Min1
    if 660 <= x < 691:
        return 5  # Min2
    if 691 <= x < 740:
        return 6  # Min3
    return None


def parse_float_or_none(val: str) -> float | None:
    val = val.strip().replace(",", ".")
    if not val or val in ("--", "-", "—"):
        return None
    m = re.match(r"^(\d{1,2}(?:\.\d{1,2})?)$", val)
    if m:
        return float(m.group(1))
    return None


def main():
    raw = PDF_PATH.read_bytes()
    objs = {}
    for m in re.finditer(rb"(\d+)\s+0\s+obj\b(.*?)endobj", raw, re.S):
        objs[int(m.group(1))] = m.group(2)

    # Parse ToUnicode maps for all Type0 fonts
    obj_cmaps: dict[int, dict[int, str]] = {}
    for oid, body in objs.items():
        tum = re.search(rb"/ToUnicode\s+(\d+)\s+0\s+R", body)
        if tum:
            tu_oid = int(tum.group(1))
            sm = re.search(rb"stream\r?\n(.*?)\r?\nendstream", objs[tu_oid], re.S)
            if sm:
                cmap_txt = zlib.decompress(sm.group(1)).decode("latin1", errors="replace")
                obj_cmaps[oid] = parse_tounicode(cmap_txt)

    # Extract ordered pages via /Kids in /Type /Pages
    pages_order = []
    for oid, body in objs.items():
        if re.search(rb"/Type\s*/Pages\b", body) and b"/Kids" in body:
            km = re.search(rb"/Kids\s*\[(.*?)\]", body, re.S)
            if km:
                kids = [int(x) for x in re.findall(rb"(\d+)\s+0\s+R", km.group(1))]
                # Only collect leaf pages
                for k in kids:
                    if re.search(rb"/Type\s*/Page\b(?!s)", objs.get(k, b"")):
                        pages_order.append(k)
    # Fallback if nested Pages tree
    if len(pages_order) < 350:
        pages_order = sorted(
            oid for oid, body in objs.items() if re.search(rb"/Type\s*/Page\b(?!s)", body)
        )

    print(f"Found {len(pages_order)} pages, {len(obj_cmaps)} ToUnicode font maps.")

    cell_re = re.compile(
        r"(?:^|\r?\n)q\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+re\s+W\s+n\r?\n((?:BT\s+.*?\s+ET\r?\n)*)Q(?=\r?\n|$)",
        re.S,
    )

    all_rows = []
    pages_with_rows = 0

    for page_num, p_oid in enumerate(pages_order, start=1):
        p_body = objs[p_oid]
        # Map /Fxx -> cmap for this page
        font_cmaps: dict[str, dict[int, str]] = {}
        for fm in re.finditer(rb"/(F\d+)\s+(\d+)\s+0\s+R", p_body):
            fname = fm.group(1).decode("ascii")
            foid = int(fm.group(2))
            if foid in obj_cmaps:
                font_cmaps[fname] = obj_cmaps[foid]

        cm = re.search(rb"/Contents\s+(\d+)\s+0\s+R", p_body)
        if not cm:
            continue
        c_body = objs[int(cm.group(1))]
        sm = re.search(rb"stream\r?\n(.*?)\r?\nendstream", c_body, re.S)
        if not sm:
            continue
        stream_txt = zlib.decompress(sm.group(1)).decode("latin1", errors="replace")

        # Group cells by y coordinate (rounded to 0.5pt)
        rows_by_y: dict[float, dict[int, str]] = defaultdict(dict)
        for m in cell_re.finditer(stream_txt):
            x = float(m.group(1))
            y = float(m.group(2))
            w = float(m.group(3))
            h = float(m.group(4))
            # Skip page header/footer/wrapper clip boxes
            if y > 455 or y < 78 or w > 400:
                continue
            col = col_index_from_x(x)
            if col is None:
                continue
            txt = extract_text_from_cell(m.group(5), font_cmaps)
            y_key = round(y, 1)
            if col in rows_by_y[y_key] and txt:
                rows_by_y[y_key][col] = (rows_by_y[y_key][col] + " " + txt).strip()
            else:
                rows_by_y[y_key][col] = txt

        # Sort rows top-to-bottom (descending y)
        page_row_count = 0
        for y_key in sorted(rows_by_y.keys(), reverse=True):
            cols = rows_by_y[y_key]
            code_etb = cols.get(0, "").strip()
            etab = cols.get(1, "").strip()
            code_fil = cols.get(2, "").strip()
            filiere = cols.get(3, "").strip()
            min1_raw = cols.get(4, "").strip()
            min2_raw = cols.get(5, "").strip()
            min3_raw = cols.get(6, "").strip()

            # Skip header row or empty rows
            if not code_fil or code_fil.lower() == "code fil" or code_etb.lower().startswith("code"):
                continue

            all_rows.append(
                {
                    "page": page_num,
                    "code_etb": code_etb,
                    "etab": etab,
                    "code_fil": code_fil,
                    "filiere": filiere,
                    "min1": parse_float_or_none(min1_raw),
                    "min2": parse_float_or_none(min2_raw),
                    "min3": parse_float_or_none(min3_raw),
                }
            )
            page_row_count += 1

        if page_row_count > 0:
            pages_with_rows += 1

    OUT_PATH.write_text(json.dumps(all_rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Extracted {len(all_rows)} rows across {pages_with_rows}/{len(pages_order)} pages -> {OUT_PATH}")

    # Verification spot checks
    print("\n--- First 6 rows (Page 1) ---")
    for r in all_rows[:6]:
        print(r)
    print("\n--- Last 5 rows (Page 350) ---")
    for r in all_rows[-5:]:
        print(r)

    # Stats
    uniq_etb = {r["code_etb"] for r in all_rows}
    uniq_fil_exact = {r["filiere"] for r in all_rows}
    uniq_code_fil = {r["code_fil"] for r in all_rows}
    print(f"\nUnique Code Etb: {len(uniq_etb)}")
    print(f"Unique Code Fil: {len(uniq_code_fil)}")
    print(f"Unique exact Filiere strings: {len(uniq_fil_exact)}")

    # Check key schools
    for kw in ["INTELLIGENCE ARTIFICIELLE", "INFORMATIQUE D ALGER", "NANOSCIENCES", "CYBERSECURITE", "AUTONOMES", "MEDECINE", "SAGE FEMME", "FORMATION CONTINUE"]:
        matches = [r for r in all_rows if kw in r["filiere"].upper() or kw in r["etab"].upper()]
        sample = matches[0] if matches else None
        print(f"  KW '{kw}': {len(matches)} rows | sample: {sample}")


if __name__ == "__main__":
    main()
