#!/usr/bin/env python3
r"""Draw the ERH proof from the guide, the sheets and the planned Parts.

Adapted from Paul D. Nelson's GRH via exercises, scripts/make-flowchart.py
(https://github.com/ultronozm/grh-workbook).  As there, \externaldocument
resolves the references in Prerequisites.  In ERH the later sheets proving
a chapter's inputs are named in the text instead.  Use those references
within a top-down Part, and keep one parent per sheet.

The chapter proving ERH in Part I sits above four columns, one for each
statement it uses.  As in GRH, omit other links between proof columns.
Input Parts occupy the lower band.  A Part heading in the guide supersedes
its entry in flowchart-parts.json, while planned connections between Parts
follow their heads.

Run from the workbook root.  The after hook exports flowchart.org to HTML.
"""
import argparse
from collections import defaultdict, deque
from html import escape
import json
from pathlib import Path
import re

from workbook_index import Sheet, read_index


PLAN = Path("scripts/flowchart-parts.json")
PROOF = (("II", "Warm-up"), ("I",), ("III", "IV"), ("V", "VI"))
INPUTS = ("X", "IX", "VII", "VIII")
EXTDOC = re.compile(
    r"^[ \t]*\\externaldocument\[(?P<pre>[^\]]*)\]\{(?P<id>\d{8}T\d{6})--", re.M)
REF = re.compile(r"\\(?:eq|auto|c|C)?ref\{(?P<pre>[A-Za-z0-9]+-)")
PREREQS = re.compile(r"\\paragraph\{Prerequisites\.?\}(.*?)"
                     r"(?:\n[ \t]*\n|\\section|\\paragraph|\Z)", re.S)


def read_cites(sheets):
    """Prerequisites, plus forward references to inputs within a proof Part."""
    cites, theorems = {}, {}
    pos = {i: k for k, i in enumerate(sheets)}
    for i, s in sheets.items():
        src = Path(s.stem + ".tex").read_text(encoding="utf-8")
        src = re.sub(r"(?<!\\)%.*", "", src)
        pre = {m["pre"]: m["id"] for m in EXTDOC.finditer(src)}

        def refs(text):
            return {pre[p] for p in REF.findall(text) if pre.get(p) in sheets}

        para = PREREQS.search(src)
        cites[i] = refs(para[1]) if para else set()
        if s.part == "I":
            for name in re.findall(r"\\label\{thm:(ERH|S2)\}", src):
                theorems[name] = i
        else:
            cites[i].update(j for j in refs(src)
                            if sheets[j].part == s.part and pos[j] > pos[i])
    return cites, theorems


def reduction(cites, ids):
    """Omit a prerequisite already supplied through another Part I chapter."""
    ancestors = {}
    for i in ids:
        direct = cites[i].intersection(ancestors)
        indirect = set().union(*(ancestors[j] for j in direct))
        ancestors[i] = direct | indirect
        cites[i] -= indirect


def tree(ids, sink, cites, edges):
    """Choose parents breadth first, then print subtrees in index order."""
    root = sink if sink in ids else ids[0]
    children = defaultdict(list)
    placed = {root}
    queue = deque([root])
    while queue:
        v = queue.popleft()
        for u in ids:
            if u in cites[v] and u not in placed:
                placed.add(u)
                children[v].append(u)
                edges[u, v] = "main" if v == sink else "tree"
                queue.append(u)

    def visit(i, depth):
        yield i, depth
        for child in children[i]:
            yield from visit(child, depth + 1)

    if root == sink:
        for i in children[root]:
            yield from visit(i, 0)
    else:
        yield from visit(root, 0)
    # Keep an as-yet uncited sheet visible without inventing an arrow.
    for i in ids:
        if i not in placed:
            yield i, 0


def build_graph(sheets, titles):
    cites, theorems = read_cites(sheets)
    plan = json.loads(PLAN.read_text(encoding="utf-8"))
    for part, info in plan.items():
        if part not in titles:
            sheets[part] = Sheet(part, f"Part {part}", info["title"], part)
            cites[part] = set()

    members = defaultdict(list)
    for i, s in sheets.items():
        members[s.part].append(i)
    heads = {part: ids[0] for part, ids in members.items()}
    sink = theorems["ERH"]
    heads["I"] = theorems["S2"]
    reduction(cites, members["I"])
    # The digit-prime theorem is needed directly even though other sheets
    # also use the chapter proving it.
    cites[sink].add(heads["I"])

    edges, labels = {}, {}
    order = {part: list(tree(ids, sink, cites, edges)) for part, ids in members.items()}

    for n, (part, *_) in enumerate(PROOF, 1):
        if part in heads:
            edge = heads[part], sink
            edges[edge] = "main"
            labels[edge] = f"S{n}"
    for i in members["Warm-up"]:
        if i in cites[heads["II"]]:
            edges[i, heads["II"]] = "tree"
        elif i in cites[sink]:
            edges[i, sink] = "main"

    for part, info in plan.items():
        for dep in info.get("uses", []):
            if part in heads and dep in heads:
                kind = "dep" if part in INPUTS else "inc" if dep in INPUTS else "tree"
                edges[heads[dep], heads[part]] = kind
    return sink, order, edges, labels


# ---------------------------------------------------------------- layout

FS = 13
LH = 16
CHAR = 0.54 * FS
WIDTH = 1200
MARGIN = 30
GAP = 32
PAD = 9
INDENT = 18
LANE = 9


def wrap(text, width_px):
    per = max(8, int(width_px / CHAR))
    words, lines, cur = text.split(), [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > per:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    if cur:
        lines.append(cur)
    return lines


def assign_lanes(intervals):
    """Greedy interval coloring.  intervals: {key: (lo, hi)}."""
    lanes, ends = {}, []
    for key, (lo, hi) in sorted(intervals.items(), key=lambda kv: (kv[1][0], kv[1][1])):
        for i, end in enumerate(ends):
            if end < lo - 2:
                lanes[key] = i
                ends[i] = hi
                break
        else:
            lanes[key] = len(ends)
            ends.append(hi)
    return lanes, len(ends)


def layout(sheets, titles, sink, order, edges, labels):
    """Indent each tree and route arrows through the gaps between columns."""
    bw = (WIDTH - 2 * MARGIN - (len(PROOF) - 1) * GAP) / len(PROOF)
    box, lines, clusters = {}, {}, []
    col = {}

    def left(c):
        return MARGIN + (bw + GAP) * c

    def place(i, x, y, w):
        s = sheets[i]
        lines[i] = wrap(f"{s.num}. {s.title}", w - 2 * PAD)
        if not s.stem:
            lines[i].append("(in preparation)")
        h = len(lines[i]) * LH + 15
        box[i] = x, y, w, h
        return y + h

    def column(part, c, y):
        if not order.get(part):
            return y
        start = y
        heading = part in titles
        if heading:
            title = wrap(f"Part {part}. {titles[part]}", bw - 2 * PAD - 40)
            y += LH * len(title) + 2 * PAD
        for i, depth in order[part]:
            col[i] = c
            indent = PAD + INDENT * depth if heading else 0
            y = place(i, left(c) + indent, y, bw - indent - (PAD if heading else 0))
            y += PAD
        if heading:
            clusters.append((title, left(c), start, bw, y - start, part in INPUTS))
        return y

    def exit_x(i, c):
        # A real Part reserves the right end of its heading for the arrow.
        return left(c) + (bw - PAD - 13 if sheets[i].stem else bw / 2)

    end = place(sink, WIDTH * .30, MARGIN, WIDTH * .40)
    top = end + 76
    bottom = top
    for c, parts in enumerate(PROOF):
        y = top
        for part in parts:
            if y > top:
                y += 24 if part == "Warm-up" else 68
            y = column(part, c, y)
        bottom = max(bottom, y)

    # Each input rises from its column to the nearer side of the Part
    # using it.  Arrows from the same input share a vertical trunk.
    routes = {}
    intervals = {}
    for e, kind in edges.items():
        if kind != "inc":
            continue
        u, v = e
        a = exit_x(u, INPUTS.index(sheets[u].part))
        b = left(col[v]) - GAP / 2 if a < left(col[v]) else left(col[v]) + bw + GAP / 2
        routes[e] = a, b
        lo, hi = intervals.get(u, (a, a))
        intervals[u] = min(lo, b), max(hi, b)
    lanes, count = assign_lanes(intervals)
    low = bottom + 36 + count * LANE
    height = max(column(p, c, low) for c, p in enumerate(INPUTS)) + MARGIN

    paths, captions = {}, {}
    main = sorted((e for e in edges if e[1] == sink),
                  key=lambda e: (col[e[0]], e not in labels))
    for e, kind in edges.items():
        u, v = e
        ux, uy, uw, uh = box[u]
        vx, vy, vw, vh = box[v]
        if kind == "main":
            # Nested elbows, the outside arrows travelling highest.
            k = main.index(e)
            ex = vx + vw * (k + 1) / (len(main) + 1)
            level = end + 34 + 11 * min(k, len(main) - 1 - k)
            if e in labels:
                x = exit_x(u, col[u])
                start = [(x, uy)]
                captions[e] = ex + 9, end + 21
            else:
                x = left(col[u]) + bw + GAP / 4
                start = [(ux + uw, uy + uh / 2), (x, uy + uh / 2)]
                if abs(x - ex) < LANE:
                    paths[e] = start + [(x, end)]
                    continue
            paths[e] = start + [(x, level), (ex, level), (ex, end)]
        elif kind == "tree":
            if sheets[u].part == sheets[v].part:
                tx = vx + 7
                cy = uy + uh / 2
                paths[e] = [(ux, cy), (tx, cy), (tx, vy + vh)]
            elif not sheets[v].stem:
                x = exit_x(u, col[u])
                paths[e] = [(x, uy), (x, vy + vh)]
            else:
                # A supporting Part hangs below the whole tree it serves.
                x = left(col[v]) - GAP / 4
                y = vy + (vh - 7 if sheets[u].part != "Warm-up" else vh / 2)
                paths[e] = [(ux, uy + uh / 2), (x, uy + uh / 2), (x, y), (vx, y)]
        elif kind == "inc":
            a, b = routes[e]
            y = bottom + 20 + lanes[u] * LANE
            paths[e] = [(a, uy), (a, y), (b, y), (b, vy + vh / 2),
                        (vx if b < vx else vx + vw, vy + vh / 2)]
        elif kind == "dep":
            x = (ux + uw + vx) / 2
            paths[e] = [(ux + uw, uy + uh / 2), (x, uy + uh / 2),
                        (x, vy + vh / 2), (vx, vy + vh / 2)]
    return box, lines, clusters, paths, captions, bottom + 8, height


# ---------------------------------------------------------------- SVG

SCRIPT = """
(function () {
  var svg = document.currentScript && document.currentScript.closest
    ? document.currentScript.closest('svg') : null;
  svg = svg || document.querySelector('svg.fc');
  if (!svg) return;
  var figure = svg.closest('figure');
  if (figure) figure.scrollLeft = (figure.scrollWidth - figure.clientWidth) / 2;
  function set(id, on) {
    svg.classList.toggle('hl', on);
    svg.querySelectorAll('[data-u]').forEach(function (e) {
      var hit = on && (e.getAttribute('data-u') === id || e.getAttribute('data-v') === id);
      e.classList.toggle('on', hit);
    });
  }
  svg.querySelectorAll('a.n').forEach(function (a) {
    var id = a.getAttribute('data-id');
    a.addEventListener('mouseenter', function () { set(id, true); });
    a.addEventListener('mouseleave', function () { set(id, false); });
    a.addEventListener('focus', function () { set(id, true); });
    a.addEventListener('blur', function () { set(id, false); });
  });
})();
"""


def svg_path(pts, r=4):
    """Polyline with rounded corners."""
    if len(pts) == 2:
        (x0, y0), (x1, y1) = pts
        return f"M{x0:.1f},{y0:.1f} L{x1:.1f},{y1:.1f}"
    d = [f"M{pts[0][0]:.1f},{pts[0][1]:.1f}"]
    for (xa, ya), (xb, yb), (xc, yc) in zip(pts, pts[1:], pts[2:]):
        def towards(x0, y0, x1, y1, dist):
            L = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
            if L == 0:
                return x0, y0
            t = min(dist, L / 2) / L
            return x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
        p1 = towards(xb, yb, xa, ya, r)
        p2 = towards(xb, yb, xc, yc, r)
        d.append(f"L{p1[0]:.1f},{p1[1]:.1f} Q{xb:.1f},{yb:.1f} {p2[0]:.1f},{p2[1]:.1f}")
    d.append(f"L{pts[-1][0]:.1f},{pts[-1][1]:.1f}")
    return " ".join(d)


STYLE = """
.fc text { font: 13px system-ui, sans-serif; fill: var(--ink, #1f2933); }
.fc .band { fill: var(--band, #fdfaf3); stroke: var(--border, #e8d9b8); }
.fc .cl rect { fill: var(--group, #fbf3e2); stroke: var(--border, #e2cfa6); }
.fc .cl text { font-weight: 600; paint-order: stroke; stroke: var(--group, #fbf3e2); stroke-width: 5px; }
.fc .n rect { fill: var(--paper, #fffbf3); stroke: var(--gold, #b7791f); }
.fc .head rect { fill: var(--head, #fff1d6); stroke-width: 1.4; }
.fc .input rect { fill: var(--input, #f5f6f8); stroke: var(--grey, #667585); }
.fc .pending rect { stroke-dasharray: 5 3; }
.fc .pending .note { font-style: italic; fill: var(--muted, #52606d); }
.fc .sink rect { fill: var(--sink, #fde2dc); stroke: var(--red, #b4432f); stroke-width: 1.8; }
.fc .sink text { font-size: 15px; }
.fc .num, .fc .label { font-weight: 700; }
.fc .label, .fc #ah-main { fill: var(--red, #b4432f); }
.fc #ah-tree { fill: var(--gold, #b7791f); }
.fc #ah-inc, .fc #ah-dep { fill: var(--grey, #667585); }
.fc a.n:hover rect, .fc a.n:focus rect { stroke: var(--focus, #1d4ed8); stroke-width: 2.2; }
.fc .e { fill: none; stroke-linejoin: round; stroke: var(--grey, #667585); stroke-width: 1.3; }
.fc .inc { stroke-dasharray: 5 3; }
.fc .tree { stroke: var(--gold, #b7791f); }
.fc .main { stroke: var(--red, #b4432f); stroke-width: 1.8; }
.fc.hl .e { opacity: 0.12; }
.fc.hl .e.on { opacity: 1; stroke-width: 2.2; }
"""


def render_svg(sheets, titles, sink, order, edges, labels):
    box, lines, clusters, paths, captions, split, height = layout(
        sheets, titles, sink, order, edges, labels)
    out = [f'<svg class="fc" xmlns="http://www.w3.org/2000/svg" '
           f'viewBox="0 0 {WIDTH} {height}" width="{WIDTH}" height="{height}" '
           'aria-label="How the chapters depend on each other">',
           '<title>How the chapters depend on each other</title>', '<defs>']
    for k in ("tree", "inc", "dep", "main"):
        out.append(f'<marker id="ah-{k}" viewBox="0 0 10 10" refX="9" refY="5" '
                   'markerWidth="7" markerHeight="7" orient="auto">'
                   '<path d="M0,1 L10,5 L0,9 z"/></marker>')
    out.append(f'</defs><style>{STYLE}</style>')
    out.append(f'<rect class="band" x="1" y="1" width="{WIDTH - 2}" height="{split}" rx="10"/>')
    headings = []
    for title, x, y, w, h, lower in clusters:
        cls = "cl input" if lower else "cl"
        out.append(f'<g class="{cls}"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8"/></g>')
        for j, t in enumerate(title):
            headings.append(f'<g class="{cls}"><text x="{x + PAD}" y="{y + 21 + j * LH}">'
                            f'{escape(t)}</text></g>')

    for (u, v), k in edges.items():
        out.append(f'<path class="e {k}" data-u="{u}" data-v="{v}" '
                   f'd="{svg_path(paths[u, v])}" marker-end="url(#ah-{k})">'
                   f'<title>{sheets[u].num} → {sheets[v].num}</title></path>')
    for e, (x, y) in captions.items():
        out.append(f'<text class="label" x="{x:.1f}" y="{y}">{labels[e]}</text>')
    out += headings
    heads = {u for u, v in labels}
    for i, s in sheets.items():
        x, y, w, h = box[i]
        cls = ("n sink" if i == sink else "n input" if s.part in INPUTS
               else "n head" if i in heads else "n")
        tag = "a" if s.stem else "g"
        link = f' href="{escape(s.stem)}.html"' if s.stem else ""
        if not s.stem:
            cls += " pending"
        out.append(f'<{tag} class="{cls}" data-id="{i}"{link}>'
                   f'<title>{s.num}. {escape(s.title)}</title>'
                   f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="5"/>')
        tx = x + w / 2 if i == sink else x + PAD
        anchor = ' text-anchor="middle"' if i == sink else ""
        for j, text in enumerate(lines[i]):
            body = escape(text)
            if j == 0:
                body = f'<tspan class="num">{s.num}.</tspan>{body[len(s.num) + 1:]}'
            elif not s.stem and j == len(lines[i]) - 1:
                body = f'<tspan class="note">{body}</tspan>'
            out.append(f'<text x="{tx}" y="{y + 20 + j * LH}"{anchor}>{body}</text>')
        out.append(f'</{tag}>')
    out.append(f'<script>//<![CDATA[{SCRIPT}//]]></script>')
    out.append('</svg>')
    return "\n".join(out)


def render_page(svg):
    return f"""# Generated by scripts/make-flowchart.py
#+TITLE: How the chapters fit together
#+OPTIONS: toc:nil num:nil author:nil date:nil title:nil
#+BEGIN_EXPORT html
<figure class="fc-fig" tabindex="0">
{svg}
<figcaption>Arrows point from an input to its use.  Dashed boxes mark Parts in preparation.</figcaption>
</figure>
#+END_EXPORT
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--outdir", type=Path, default=Path("."))
    args = parser.parse_args()
    sheets, titles = read_index()
    graph = build_graph(sheets, titles)
    svg = render_svg(sheets, titles, *graph)
    (args.outdir / "flowchart.svg").write_text(svg + "\n", encoding="utf-8")
    (args.outdir / "flowchart.org").write_text(render_page(svg), encoding="utf-8")


if __name__ == "__main__":
    main()
