"""Read the ERH guide in chapter order.  Adapted from GRH via exercises."""
from dataclasses import dataclass
from pathlib import Path
import re


GUIDE = "20261214T000000--erh-workbook__guide.org"
PART = re.compile(r"^\* Part ([IVXLC]+)\.\s*(.*)$")
LINK = re.compile(
    r"^\s*- \[\[file:(?P<id>\d{8}T\d{6})--(?P<slug>[^\]]*?)__workbook\.html\]"
    r"\[(?P<label>[^\]]*)\]\]")
LABEL = re.compile(r"^(?P<num>[A-Z]*\d+)\.\s+(?P<title>.*)$")


@dataclass
class Sheet:
    id: str
    num: str
    title: str
    part: str
    stem: str = ""  # Empty for a Part in preparation.


def read_index():
    """Return sheets by ID and Part titles, including headings still empty."""
    sheets, titles = {}, {}
    part = None
    for line in Path(GUIDE).read_text(encoding="utf-8").splitlines():
        if line.startswith("* "):
            heading = PART.match(line)
            part = None
            if heading:
                part, title = heading.groups()
                titles[part] = title
            elif line.strip() == "* Warm-up":
                part = "Warm-up"
            continue
        match = LINK.match(line)
        if not match or not part:
            continue
        ident = match["id"]
        label = LABEL.match(match["label"])
        if not label:
            raise ValueError(f"{GUIDE}: unnumbered sheet {ident}, run tex-site chapters update")
        title = re.sub(r"\$([^$]*)\$", r"\1", label["title"])
        sheets[ident] = Sheet(ident, label["num"], title, part,
                              f'{ident}--{match["slug"]}__workbook')
    return sheets, titles
