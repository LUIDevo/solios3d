"""Render a .dc.html artboard as plain HTML so it can be screenshotted."""
import pathlib, re, sys
src = pathlib.Path(sys.argv[1]).read_text()
body = src.split("<x-dc>", 1)[1].rsplit("</x-dc>", 1)[0]
helmet = re.search(r"<helmet>(.*?)</helmet>", body, re.S)
head = helmet.group(1) if helmet else ""
body = re.sub(r"<helmet>.*?</helmet>", "", body, flags=re.S)
pathlib.Path(sys.argv[2]).write_text(
    f"<!doctype html><html><head><meta charset='utf-8'>{head}</head><body>{body}</body></html>")
