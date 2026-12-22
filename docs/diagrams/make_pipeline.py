"""Write the pipeline diagram as draw.io sources, wide (README, desktop page) and tall (phones).

python docs/diagrams/make_pipeline.py && see README.md here for the export commands
"""

from pathlib import Path
from xml.sax.saxutils import quoteattr

HERE = Path(__file__).parent
TEAL, ORANGE, INK = "#0C6B63", "#B5400D", "#17191C"
FONT = f"fontFamily=Helvetica;fontColor={INK};"
BOX = (
    "rounded=1;arcSize=8;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor=#17191C;"
    + FONT
    + "fontSize=16;spacing=8;"
)
ARROW = "edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;endFill=1;strokeWidth=1.6;fontFamily=Helvetica;fontSize=14;labelBackgroundColor=#FFFFFF;"
MODELS = [
    ("Seasonal baselines", "same day last week, weekday quantiles"),
    ("LightGBM", "one model per quantile, CPU"),
    ("Chronos-3, Chronos-2", "pretrained, with covariates, T4 GPU"),
    ("TimesFM 2.5", "pretrained, T4 GPU"),
]


def diagram(tall: bool) -> str:
    cells = []

    def v(id, val, style, x, y, w, h, parent="1"):
        cells.append(
            f'<mxCell id="{id}" value={quoteattr(val)} style="{style}" vertex="1" parent="{parent}">'
            f'<mxGeometry x="{x}" y="{y}" width="{w}" height="{h}" as="geometry"/></mxCell>'
        )

    def e(id, s, t, style, label="", pts=None):
        arr = "".join(f'<mxPoint x="{a}" y="{b}"/>' for a, b in pts or [])
        geo = (
            f'<mxGeometry relative="1" as="geometry">{f'<Array as="points">{arr}</Array>' if arr else ""}</mxGeometry>'
        )
        cells.append(
            f'<mxCell id="{id}" value={quoteattr(label)} style="{style}" edge="1" parent="1" source="{s}" target="{t}">{geo}</mxCell>'
        )

    small = "<span style='font-size:14px'>"
    data = f"<b>FreshRetailNet-LT</b><br>{small}hourly sales and stock status,<br>discounts, holidays, weather</span>"
    rec = (
        f"<b>Demand recovery</b><br>{small}hourly profile per series, pulled<br>to its category; a stockout day is"
        "<br>scaled by the share it was in stock</span>"
    )
    bt = f"<b>Rolling backtest</b><br>{small}9 weekly origins,<br>1,000 series,<br>only data up to each origin</span>"
    page = f"<b>Scores and the page</b><br>{small}WQL, WAPE, bias, coverage;<br>paired bootstrap intervals</span>"
    cyl = (
        f"shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;size=14;fillColor=#F6F5F1;strokeColor={INK};"
        + FONT
        + "fontSize=16;"
    )
    recs = BOX + f"strokeColor={ORANGE};strokeWidth=2;fillColor=#FBEFE7;"
    lane = (
        f"swimlane;startSize=30;rounded=1;arcSize=4;html=1;fillColor={TEAL};fontColor=#FFFFFF;strokeColor={TEAL};"
        "swimlaneFillColor=#FFFFFF;fontFamily=Helvetica;fontSize=16;fontStyle=1;"
    )
    note = (
        f"shape=note;size=16;whiteSpace=wrap;html=1;fillColor=#FFFFFF;strokeColor={TEAL};strokeWidth=2;"
        + FONT
        + "fontSize=16;spacing=8;"
    )
    title = "Forecasters: 7 days, 9 quantiles"
    if not tall:
        v("data", data, cyl, 10, 30, 250, 140)
        v("rec", rec, recs, 10, 240, 250, 140)
        v("grp", title, lane, 360, 10, 330, 370)
        lw = 298
        v("bt", bt, BOX, 760, 30, 230, 140)
        v("page", page, note, 760, 240, 230, 140)
        e("e1", "data", "rec", ARROW + f"strokeColor={INK};exitX=0.5;exitY=1;exitDy=-14;entryX=0.5;entryY=0;")
        e(
            "e2",
            "data",
            "grp",
            ARROW + f"strokeColor={INK};exitX=1;exitY=0.5;entryX=0;entryY={(100 - 10) / 370};",
            "raw sales",
        )
        e(
            "e3",
            "rec",
            "grp",
            ARROW + f"strokeColor={ORANGE};exitX=1;exitY=0.5;entryX=0;entryY={(310 - 10) / 370};fontColor={ORANGE};",
            "sales +<br>¼ of lost",
        )
        e("e4", "grp", "bt", ARROW + f"strokeColor={TEAL};exitX=1;exitY={(100 - 10) / 370};entryX=0;entryY=0.5;")
        e("e5", "bt", "page", ARROW + f"strokeColor={TEAL};exitX=0.5;exitY=1;entryX=0.5;entryY=0;")
        size = (1000, 390)
    else:
        v("data", data, cyl, 110, 10, 260, 130)
        v("rec", rec, recs, 110, 190, 260, 130)
        v("grp", title, lane, 30, 390, 420, 370)
        lw = 388
        v("bt", bt, BOX, 110, 810, 260, 130)
        v("page", page, note, 110, 990, 260, 120)
        e("e1", "data", "rec", ARROW + f"strokeColor={INK};exitX=0.5;exitY=1;exitDy=0;entryX=0.5;entryY=0;")
        e(
            "e2",
            "data",
            "grp",
            ARROW + f"strokeColor={INK};exitX=0;exitY=0.5;entryX=0.1;entryY=0;",
            "raw sales",
            [(72, 75)],
        )
        e(
            "e3",
            "rec",
            "grp",
            ARROW + f"strokeColor={ORANGE};exitX=0.5;exitY=1;entryX=0.5;entryY=0;fontColor={ORANGE};",
            "sales + ¼ of the lost",
        )
        e("e4", "grp", "bt", ARROW + f"strokeColor={TEAL};exitX=0.5;exitY=1;entryX=0.5;entryY=0;")
        e("e5", "bt", "page", ARROW + f"strokeColor={TEAL};exitX=0.5;exitY=1;entryX=0.5;entryY=0;")
        size = (480, 1120)
    for i, (a, b) in enumerate(MODELS):
        v(
            f"m{i}",
            f"<b>{a}</b><br><span style='font-size:14px;color:#464B53'>{b}</span>",
            BOX + "align=left;",
            16,
            44 + i * 80,
            lw,
            66,
            "grp",
        )
    return (
        f'<mxfile host="drawio"><diagram id="pipe" name="Pipeline"><mxGraphModel dx="{size[0]}" dy="{size[1]}" grid="0" '
        f'gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="{size[0]}" '
        f'pageHeight="{size[1]}" background="#FFFFFF" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
        f"{''.join(cells)}</root></mxGraphModel></diagram></mxfile>"
    )


if __name__ == "__main__":
    (HERE / "pipeline.drawio").write_text(diagram(False))
    (HERE / "pipeline-vertical.drawio").write_text(diagram(True))
