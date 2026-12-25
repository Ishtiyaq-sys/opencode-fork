#!/usr/bin/env python3
"""List error cells (#REF!, #DIV/0!, #NAME? ...) in an .xlsx, per sheet. Read-only; uses only the standard library.
sheet-check.py book.xlsx   exit 0 none, 1 errors found, 2 not a readable workbook."""
import json, re, sys, zipfile

def main():
    try: z = zipfile.ZipFile(sys.argv[1])
    except (IndexError, OSError, zipfile.BadZipFile) as e:
        print(json.dumps({"error": f"not a readable workbook: {e}"})); return 2
    with z:
        try:
            names = dict(re.findall(r'<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"', z.read("xl/workbook.xml").decode("utf8")))
            targets = dict((rid, t) for rid, t in re.findall(r'<Relationship [^>]*?Id="([^"]+)"[^>]*?Target="([^"]+)"', z.read("xl/_rels/workbook.xml.rels").decode("utf8")))
            strings = [re.sub(r"<[^>]+>", "", s) for s in re.findall(r"<si>(.*?)</si>", z.read("xl/sharedStrings.xml").decode("utf8"), re.S)] if "xl/sharedStrings.xml" in z.namelist() else []
        except (KeyError, UnicodeDecodeError) as e:
            print(json.dumps({"error": f"workbook parts missing: {e}"})); return 2
        found = []
        for sheet, rid in names.items():
            part = "xl/" + targets.get(rid, "").lstrip("/").removeprefix("xl/")
            if part not in z.namelist(): continue
            for m in re.finditer(r'<c r="([A-Z]+\d+)"([^>]*)>(.*?)</c>', z.read(part).decode("utf8"), re.S):
                attrs, body = m[2], m[3]; v = re.search(r"<v>(.*?)</v>", body, re.S)
                if 't="e"' in attrs and v: found.append({"sheet": sheet, "cell": m[1], "error": v[1]})
                elif 't="s"' in attrs and v and re.fullmatch(r"#(REF!|DIV/0!|NAME\?|VALUE!|N/A|NUM!|NULL!)", strings[int(v[1])] if int(v[1]) < len(strings) else ""):
                    found.append({"sheet": sheet, "cell": m[1], "error": strings[int(v[1])]})
        print(json.dumps({"errors": found})); return 1 if found else 0

if __name__ == "__main__": sys.exit(main())
