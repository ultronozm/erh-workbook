#!/usr/bin/env python3
"""Check workbook links to the pinned Lean source and flag unlinked names."""

import os
from pathlib import Path
import re
import subprocess
import sys
from collections import Counter
from functools import lru_cache

REVISION = "0a7d702"
ROOT = Path(__file__).resolve().parents[1]
MATHLIB_DOCS = "https://leanprover-community.github.io/mathlib4_docs/"
# Modules verified in the Mathlib revision in lean/lake-manifest.json.
MATHLIB_MODULES = {
    "Matrix.det_vandermonde_ne_zero_iff": "Mathlib/LinearAlgebra/Vandermonde",
}
IDENT = r"(?:[^\W\d][\w'!?₀-₉]*|«[^»\n]+»)"
NAME = rf"{IDENT}(?:\.{IDENT})*"
REMARK = re.compile(r"\\begin\{leanremark\}(.*?)\\end\{leanremark\}", re.S)
TEX_COMMAND = re.compile(r"\\([A-Za-z]+|[^\n])")
LEAN_TOKEN = re.compile(r'/\-|-\/|--[^\n]*|"(?:(?:\\.)|[^"\\])*"')
MODIFIERS = (r"(?:@\[[^\n]*?\][ \t]*|(?:public|private|protected|noncomputable|"
             r"unsafe|partial|local|scoped|meta|nonrec)[ \t]+)*")
LEAN_COMMAND = re.compile(
    rf"^([ \t]*){MODIFIERS}(?:(namespace|section|end)\b(?:[ \t]+({NAME}))?|"
    rf"(theorem|lemma|def|abbrev|structure|"
    rf"class|inductive|instance|opaque|axiom)\b[ \t\n]+"
    rf"(?:\(priority[ \t]*:=[^\n]*?\)[ \t\n]+)?({NAME})(?=[ \t\n(:{{\[⦃]|$))", re.M
)
MEMBER = re.compile(rf"^([ \t]+){MODIFIERS}(\|[ \t]*)?(?:\[[ \t]*)?"
                    rf"({IDENT})(?=[ \t]*(?:[:({{\[]|$))", re.M)
TOP_LEVEL = re.compile(r"^[^\s]", re.M)
BRACE_TOKEN = re.compile(r"\\(?:[A-Za-z]+|.)|[{}]")
LINK_DEFINITION = re.compile(
    r"\\(?:newcommand|renewcommand|providecommand)\*?\s*\{\\(?:leansrc|leanfile)\}"
)


def blank(text):
    return re.sub(r"[^\n]", " ", text)


def lean_code(text):
    """Blank comments and string contents without changing line positions."""
    pieces = []
    pos = depth = 0
    while match := LEAN_TOKEN.search(text, pos):
        between = text[pos:match.start()]
        pieces.append(blank(between) if depth else between)
        token = match[0]
        if token.startswith(("/-", "-/")):
            depth = max(0, depth + (1 if token == "/-" else -1))
        elif depth and token.startswith(("--", '"')):
            # Comment text need not follow Lean's string or line-comment syntax.
            pos = match.start() + 1
            pieces.append(" ")
            continue
        pieces.append(blank(token))
        pos = match.end()
    pieces.append(blank(text[pos:]) if depth else text[pos:])
    return "".join(pieces)


def declarations(source):
    """Yield qualified names and their keyword, field or constructor lines."""
    code = lean_code(source)
    scopes = []
    for match in LEAN_COMMAND.finditer(code):
        indentation, scope, label, kind, name = match.groups()
        if scope:
            if scope == "end":
                if scopes:
                    scopes.pop()
            else:
                # Sections nest like namespaces but don't qualify names.
                scopes.append(label if scope == "namespace" else None)
            continue
        if kind == "instance" and name == "where":
            continue
        if name.startswith("_root_."):
            name = name.removeprefix("_root_.")
        else:
            name = ".".join(filter(None, [*scopes, name]))
        yield name, code.count("\n", 0, match.start(4)) + 1
        if kind not in {"structure", "class", "inductive"}:
            continue
        next_command = TOP_LEVEL.search(code, match.end())
        end = next_command.start() if next_command else len(code)
        header = re.search(r"\bwhere\b", code[match.end():end])
        if header is None and kind != "inductive":
            continue
        start = match.end() + (header.end() if header else 0)
        members = [member for member in MEMBER.finditer(code, start, end)
                   if len(member[1]) > len(indentation)]
        if members:
            margin = min(len(member[1]) for member in members)
            for member in members:
                if len(member[1]) == margin and (kind != "inductive" or member[2]):
                    yield f"{name}.{member[3]}", code.count("\n", 0, member.start(3)) + 1
        constructor = re.search(rf"\s*({IDENT})\s*::", code[start:end])
        if constructor:
            yield f"{name}.{constructor[1]}", code.count("\n", 0, start + constructor.start(1)) + 1


def without_comments(text):
    return re.sub(r"\\[%\\]|%[^\n]*", lambda m: blank(m[0]) if m[0][0] == "%" else m[0], text)


def arguments(text, start, count):
    """Read consecutive braced TeX arguments, including nested commands."""
    values = []
    for _ in range(count):
        while start < len(text) and text[start].isspace():
            start += 1
        if start == len(text) or text[start] != "{":
            raise ValueError("missing braced argument")
        depth = 1
        inner = start + 1
        for token in BRACE_TOKEN.finditer(text, inner):
            depth += (token[0] == "{") - (token[0] == "}")
            if depth == 0:
                start = token.end()
                values.append(text[inner:start - 1])
                break
        else:
            raise ValueError("unclosed braced argument")
    return values, start


def literal(text):
    """Read a displayed path or declaration name, without TeX formatting."""
    text = re.sub(r"\\allowbreak(?:\{\})?\s*", "", text.strip())
    text = re.sub(r"\\(?:nolinkurl|texttt|path)\{([^{}]*)\}", r"\1", text)
    return text.replace(r"\_", "_").strip()


def check_sheet(path, read_source):
    source = without_comments(path.read_text(encoding="utf-8"))
    source = LINK_DEFINITION.sub(lambda match: blank(match[0]), source)
    errors = []

    def diagnostic(offset, message):
        line = source.count("\n", 0, offset) + 1
        return f"{path.name}:{line}: {message}"

    link_spans = []
    counts = Counter()
    for match in TEX_COMMAND.finditer(source):
        command = match[1]
        if command not in {"leansrc", "leanfile", "href"}:
            continue
        if command == "href" and not source[match.end():].lstrip().startswith("{"):
            continue
        try:
            args, end = arguments(source, match.end(), 3 if command == "leansrc" else 2)
        except ValueError as exc:
            errors.append(diagnostic(match.start(), f"\\{command}: {exc}"))
            continue
        target = args[0]
        shown = literal(args[-1]).removeprefix(".")
        if command == "href" and not target.startswith(MATHLIB_DOCS):
            continue
        link_spans.append((match.start(), end))
        if command == "href":
            module = MATHLIB_MODULES.get(shown)
            if not module or target != rf"{MATHLIB_DOCS}{module}.html\#{shown}":
                errors.append(diagnostic(match.start(), f"invalid Mathlib link for {shown}"))
            counts["mathlib"] += 1
            continue
        try:
            lines, names = read_source(target)
        except ValueError as exc:
            errors.append(diagnostic(match.start(), str(exc)))
            continue
        counts[command] += 1
        if command == "leanfile":
            continue
        line = int(args[1]) if re.fullmatch(r"[1-9][0-9]*", args[1]) else 0
        if not 1 <= line <= lines:
            errors.append(diagnostic(match.start(), f"{target}:{args[1]}: invalid line number"))
        elif not re.fullmatch(NAME, shown) or not any(
                name == shown or name.endswith("." + shown) for name in names.get(line, ())):
            errors.append(diagnostic(match.start(), f"{target}:{line} does not declare {shown}"))

    for remark in REMARK.finditer(source):
        for match in TEX_COMMAND.finditer(source, remark.start(1), remark.end(1)):
            if match[1] not in {"texttt", "nolinkurl", "path"}:
                continue
            if any(start <= match.start() < end for start, end in link_spans):
                continue
            try:
                args, _ = arguments(source, match.end(), 1)
            except ValueError as exc:
                errors.append(diagnostic(match.start(), f"\\{match[1]}: {exc}"))
                continue
            shown = literal(args[0])
            if shown.endswith(".lean") or re.fullmatch(NAME, shown.removeprefix(".")):
                errors.append(diagnostic(match.start(), f"unlinked Lean reference {shown}"))
    return counts, errors


def main():
    clone = Path(os.environ.get("ERH_LEAN", "~/work/repos/openai/math")).expanduser()
    if not clone.is_dir() or not (clone / ".git").exists():
        print(f"check-lean-links: warning: Lean clone missing at {clone}", file=sys.stderr)
        return 0

    @lru_cache(maxsize=None)
    def read_source(path):
        if not re.fullmatch(r"(?:[\w'-]+/)*[\w'-]+\.lean", path):
            raise ValueError(f"invalid Lean source path {path!r}")
        result = subprocess.run(
            ["git", "-C", str(clone), "show", f"{REVISION}:lean/{path}"],
            capture_output=True, text=True, encoding="utf-8",
        )
        if result.returncode:
            raise ValueError(f"cannot read {REVISION}:lean/{path} from {clone}")
        names = {}
        for name, line in declarations(result.stdout):
            names.setdefault(line, set()).add(name)
        return len(result.stdout.splitlines()), names

    totals = Counter()
    errors = []
    sheets = sorted(ROOT.glob("*__workbook.tex"))
    for path in sheets:
        counts, problems = check_sheet(path, read_source)
        totals.update(counts)
        errors.extend(problems)
    for problem in errors:
        print(problem, file=sys.stderr)
    mathlib = totals["mathlib"]
    print(f"check-lean-links: {totals['leansrc']} declaration links, "
          f"{totals['leanfile']} file links and {mathlib} Mathlib link{'s' if mathlib != 1 else ''} "
          f"in {len(sheets)} sheets; {len(errors)} error(s)")
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
