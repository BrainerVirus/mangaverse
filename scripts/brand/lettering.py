# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0", "uharfbuzz==0.51.6"]
# ///
"""Draws the README pictures' lettering as SVG paths, because GitHub does not load our fonts.

Usage (only when a text below changes): uv run scripts/brand/lettering.py
Writes scripts/brand/lettering.json: {key: {"d": path data, "width": advance}}, baseline at y=0.
"""
import io, json, pathlib
import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

here = pathlib.Path(__file__).parent
fonts = here.parent.parent / "packages/design-system/node_modules"
DELA = "@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2"
INTER = "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"
TEXTS = {
    "wordmark": (DELA, None, 84, -0.02, "MangaVerse"),
    "tagline": (INTER, 500, 25, 0, "Manga, comics and webtoons, kept on your own device."),
    "sources": (INTER, 700, 18, 0, "Sources you add"),
    "app": (INTER, 700, 18, 0, "MangaVerse"),
    "device": (INTER, 700, 18, 0, "Your device"),
}


def number(value):
    return f"{value:.1f}".rstrip("0").rstrip(".")


def draw(file, weight, size, tracking, text):
    source = TTFont(fonts / file)
    source.flavor = None
    data = io.BytesIO()
    source.save(data)
    face = hb.Face(data.getvalue())
    font = hb.Font(face)
    if weight:
        font.set_variations({"wght": weight})
    buffer = hb.Buffer()
    buffer.add_str(text)
    buffer.guess_segment_properties()
    hb.shape(font, buffer)
    scale, x = size / face.upem, 0
    pen = SVGPathPen(None, ntos=number)
    for info, pos in zip(buffer.glyph_infos, buffer.glyph_positions):
        place = (scale, 0, 0, -scale, x + pos.x_offset * scale, -pos.y_offset * scale)
        font.draw_glyph_with_pen(info.codepoint, TransformPen(pen, place))
        x += pos.x_advance * scale + tracking * size
    return {"d": pen.getCommands(), "width": round(x, 1)}


out = {key: draw(*spec) for key, spec in TEXTS.items()}
(here / "lettering.json").write_text(json.dumps(out, indent=2) + "\n")
