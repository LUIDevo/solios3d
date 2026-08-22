"""Inline the generated maps into the artboards and fix low-contrast greys."""
import pathlib, re, sys

FIX = [("color: #747674", "color: #6C6E6C"), ("color: #A3A5A3", "color: #6C6E6C")]

def apply(path):
    p = pathlib.Path(path)
    s = p.read_text()
    if "<!--MAP-->" in s:
        art = "map-matrix.svg" if "Matrix" in p.name else "map-satellite.svg"
        s = s.replace("<!--MAP-->", pathlib.Path(art).read_text())
    for a, b in FIX:
        s = s.replace(a, b)
    p.write_text(s)
    print(f"{p.name}: {len(s)/1024:.0f} KB")

for f in sys.argv[1:]:
    apply(f)
