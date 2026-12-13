#!/usr/bin/env python3
"""Check or fix unbraced LaTeX macro arguments and control-sequence scripts.

Usage: python3 scripts/check-braces.py {check,fix} [FILE ...]
By default, scan the workbook sheets and the math fragments in root Org files.
Both modes report arguments that need manual review.
"""

import argparse
from bisect import bisect_right
from collections import Counter
from pathlib import Path
import re
from typing import NamedTuple, Optional


BRACE_COMMANDS = set(r"""
\hat \widehat \tilde \widetilde \bar \overline \underline \vec \check
\dot \ddot \breve \acute \grave \mathcal \mathbb \mathfrak \mathrm \mathbf
\mathsf \mathscr \mathit \operatorname \boldsymbol \sqrt
""".split())
DEFINITIONS = {r"\newcommand", r"\renewcommand", r"\DeclareMathOperator"}
SCRIPT_NAMES = {"_": "subscript", "^": "superscript"}
PROTECTED_ARGS = {
    r"\url": 1, r"\href": 1, r"\leansrc": 2, r"\leanfile": 2,
    r"\nolinkurl": 1, r"\texttt": 1,
}
VERBATIM = {"verbatim", "verbatim*", "Verbatim", "BVerbatim", "LVerbatim",
            "SaveVerbatim", "lstlisting", "minted"}

# Common symbols can be followed by a group or brackets belonging to the
# surrounding formula.  An unfamiliar command in that position is ambiguous.
SYMBOLS = set(r"""
\alpha \beta \gamma \delta \epsilon \varepsilon \zeta \eta \theta \vartheta
\iota \kappa \lambda \mu \nu \xi \pi \varpi \rho \varrho \sigma \varsigma
\tau \upsilon \phi \varphi \chi \psi \omega \Gamma \Delta \Theta \Lambda
\Xi \Pi \Sigma \Upsilon \Phi \Psi \Omega \ell \imath \jmath \infty
\times \circ \flat \sharp \natural \pm \mp \perp \vee \wedge \dagger
\ddagger \prime \top \bot \star \ast \square \triangle \varnothing
\emptyset \lvert \rvert \lVert \rVert
""".split())
NON_ATOMS = set(r"""
\begin \end \( \) \[ \] \\ \left \right \middle \limits \nolimits
\relax \allowbreak \noexpand \expandafter \csname \endcsname \protect
\displaystyle \textstyle \scriptstyle \scriptscriptstyle \, \! \; \:
\quad \qquad \par
""".split()) | DEFINITIONS | {r"\ ", r"\verb"}

TOKEN = re.compile(r"\\(?:[A-Za-z]+|[^\r\n])|#[1-9#]|\S")
PARAGRAPH_BREAK = re.compile(r"\n[ \t\r]*\n")
ORG_FRAGMENT = re.compile(
    r"^[ \t]*\#\+begin_(?P<block>src|example|comment|export)\b[^\n]*\n.*?"
    r"^[ \t]*\#\+end_(?P=block)\b[^\n]*"
    r"|^[ \t]*\#(?:[ \t+]|$)[^\n]*"
    r"|(?<!\w)(?P<code>[=~])\S(?:(?!(?P=code))[^\n])*?(?P=code)(?!\w)"
    r"|(?P<math>"
    r"\$\$(?:\\.|[^\\$]|\$(?!\$))*?\$\$"
    r"|\$(?![\s$])(?:\\[^\n]|[^\\$\n])+?(?<!\s)\$"
    r"|\\\((?:\\(?!\)).|[^\\])*\\\)"
    r"|\\\[(?:\\(?!\]).|[^\\])*\\\]"
    r"|\\begin\{(?P<env>(?:equation|align|alignat|gather|multline|flalign)\*?)\}"
    r".*?\\end\{(?P=env)\})"
    r"|\\.",
    re.I | re.M | re.S,
)


class Token(NamedTuple):
    value: str
    start: int
    end: int


class Signature(NamedTuple):
    required: int
    optional: bool = False


BUILTINS = dict.fromkeys(
    BRACE_COMMANDS | {r"\text", r"\texttt", r"\mbox", r"\url", r"\nolinkurl", r"\^"},
    Signature(1),
)
BUILTINS.update(dict.fromkeys(r"\frac \dfrac \tfrac \binom \dbinom \tbinom".split(),
                             Signature(2)))
BUILTINS[r"\sqrt"] = Signature(1, True)
BUILTINS[r"\href"] = Signature(2, True)


class Finding(NamedTuple):
    start: int
    end: int
    pattern: str
    # The span of the argument, excluding separator whitespace.
    argument: Optional[tuple]


def next_token(text, pos, *, literal_percent=False):
    while match := TOKEN.search(text, pos):
        if match[0] != "%" or literal_percent:
            return Token(match[0], match.start(), match.end())
        newline = text.find("\n", match.end())
        if newline < 0:
            break
        pos = newline + 1
    return Token("", len(text), len(text))


def opaque_group(text, opening, *, literal_percent=False):
    """Return one opaque token for a protected {...} or [...] argument."""
    closing = "}" if opening.value == "{" else "]"
    depth = 0
    pos = opening.end
    while (token := next_token(text, pos, literal_percent=literal_percent)).value:
        if token.value == closing and depth == 0:
            return Token("group" if closing == "}" else "option", opening.start, token.end)
        if token.value == "{":
            depth += 1
        elif token.value == "}":
            depth -= 1
        pos = token.end
    return Token("opaque", opening.start, len(text))


def protected_arguments(text, command):
    pos = command.end
    for index in range(PROTECTED_ARGS[command.value]):
        token = next_token(text, pos)
        if index == 0 and command.value == r"\href" and token.value == "[":
            option = opaque_group(text, token)
            yield option
            token = next_token(text, option.end)
        if token.value in {"", "}", "]"}:
            break
        if token.value == "{":
            token = opaque_group(text, token, literal_percent=command.value in
                                 {r"\url", r"\nolinkurl", r"\href"})
        elif command.value in {r"\url", r"\nolinkurl"}:
            # The url package also permits delimiter syntax such as \url|...|.
            newline = text.find("\n", token.end)
            end = text.find(token.value, token.end, newline if newline >= 0 else len(text))
            token = Token("group", token.start, end + len(token.value)) if end >= 0 else (
                Token("opaque", token.start, newline if newline >= 0 else len(text)))
        else:
            token = Token("group", token.start, token.end)
        yield token
        pos = token.end


def tokenize(text):
    pos = 0
    while (token := next_token(text, pos)).value:
        pos = token.end
        yield token
        if token.value in DEFINITIONS:
            # A declaration's name is literal, even if it names a command
            # that ordinarily starts a protected region.
            name = next_token(text, pos)
            for prefix in ("*", "{"):
                if name.value == prefix:
                    yield name
                    name = next_token(text, name.end)
            if name.value:
                yield name
                pos = name.end
        elif token.value in PROTECTED_ARGS:
            for argument in protected_arguments(text, token):
                yield argument
                pos = argument.end
        elif token.value == r"\verb":
            delimiter = pos + (text[pos:pos + 1] == "*")
            newline = text.find("\n", delimiter)
            line_end = len(text) if newline < 0 else newline
            end = text.find(text[delimiter:delimiter + 1], delimiter + 1, line_end)
            pos = end + 1 if end >= 0 else line_end
        elif token.value == r"\begin":
            opening = next_token(text, pos)
            if opening.value != "{":
                continue
            end = text.find("}", opening.end)
            name = text[opening.end:end]
            if name in VERBATIM:
                closing = re.compile(r"\\end\s*\{" + re.escape(name) + r"\}")
                match = closing.search(text, end + 1)
                pos = match.end() if match else len(text)
    yield token


def group_ends(tokens):
    """Map each balanced opening brace to the index after its closing brace."""
    ends = {}
    stack = []
    for index, token in enumerate(tokens):
        if token.value == "{":
            stack.append(index)
        elif token.value == "}" and stack:
            ends[stack.pop()] = index + 1
    return ends


def option_end(tokens, groups, index):
    if tokens[index].value == "option":
        return index + 1
    index += 1
    while tokens[index].value not in {"", "]", "}"}:
        if tokens[index].value == "{" and index not in groups:
            return None
        index = groups.get(index, index + 1)
    return index + 1 if tokens[index].value == "]" else None


def declarations(tokens, groups):
    """Collect file-local signatures and the indices of declared names."""
    signatures = {}
    names = set()
    for index, token in enumerate(tokens):
        if token.value not in DEFINITIONS:
            continue
        name = index + 1
        name += tokens[name].value == "*"
        braced = tokens[name].value == "{"
        name += braced
        command = tokens[name].value
        if not command.startswith("\\"):
            continue
        body = name + 1
        if braced:
            if tokens[body].value != "}":
                continue
            body += 1
        names.add(name)
        required = 0
        optional = False
        if token.value != r"\DeclareMathOperator" and tokens[body].value == "[":
            end = option_end(tokens, groups, body)
            if end != body + 3 or tokens[body + 1].value not in "0123456789":
                signatures.setdefault(command, set()).add(None)
                continue
            required = int(tokens[body + 1].value)
            body = end
            if tokens[body].value == "[":
                optional = True
                required -= 1
                body = option_end(tokens, groups, body)
        signature = None
        if body is not None and body in groups and required >= 0:
            signature = Signature(required, optional)
        signatures.setdefault(command, set()).add(signature)
    return signatures, names


def script_end(text, tokens, groups, signatures, index, signature):
    command = tokens[index].value
    end = index + 1
    if signature is None:
        if tokens[end].value in {"{", "[", "group", "option", "opaque"} and command not in SYMBOLS:
            return None
        return end
    if command == r"\operatorname" and tokens[end].value == "*":
        end += 1
    if signature.optional and tokens[end].value in {"[", "option"}:
        end = option_end(tokens, groups, end)
        if end is None:
            return None
    for _ in range(signature.required):
        value = tokens[end].value
        if PARAGRAPH_BREAK.search(text, tokens[end - 1].end, tokens[end].start):
            return None
        if value == "{":
            end = groups.get(end)
            if end is None:
                return None
        elif value not in {"", "}", "_", "^", "$", "opaque", "\\"} and value not in NON_ATOMS:
            arities = signatures.get(value, {BUILTINS.get(value)})
            if arities - {None, Signature(0)} or (value in signatures and None in arities):
                return None
            end += 1
        else:
            return None
    return end


def findings(text):
    tokens = list(tokenize(text))
    groups = group_ends(tokens)
    signatures, names = declarations(tokens, groups)
    for index, token in enumerate(tokens[:-1]):
        command = token.value
        script = command in SCRIPT_NAMES
        if index in names or (not script and command not in BRACE_COMMANDS):
            continue
        arg = index + 1
        if command == r"\operatorname" and tokens[arg].value == "*":
            arg += 1
        first = tokens[arg]
        if first.value == "{" and arg in groups:
            continue
        if command == r"\sqrt" and first.value == "[":
            continue
        control = first.value.startswith("\\")
        letter = len(first.value) == 1 and first.value.isalpha()
        if script and not control and first.value not in {"", "{", "}", "$"}:
            continue
        if not script and first.value.isdigit():
            continue

        pattern = SCRIPT_NAMES.get(command, command)
        signature = BUILTINS.get(first.value)
        local = signatures.get(first.value)
        end = None
        if local and None not in local and len(local) == 1:
            signature = next(iter(local))
        if ((control or letter) and first.value not in NON_ATOMS and first.value != "\\"
                and (local is None or (None not in local and len(local) == 1))
                and not PARAGRAPH_BREAK.search(text, tokens[arg - 1].end, first.start)):
            if script:
                end = script_end(text, tokens, groups, signatures, arg, signature)
            elif signature in {None, Signature(0)}:
                end = arg + 1
        if end is None:
            context = arg + 1 if control else arg
            last = tokens[groups.get(context, context + 1) - 1]
            yield Finding(token.start, last.end, pattern, None)
        else:
            last = tokens[end - 1]
            yield Finding(token.start, last.end, pattern, (first.start, last.end))


def scan(text, org):
    if not org:
        yield from findings(text)
        return
    for match in ORG_FRAGMENT.finditer(text):
        start, end = match.span("math")
        if start < 0:
            continue
        for finding in findings(text[start:end]):
            argument = finding.argument
            yield Finding(start + finding.start, start + finding.end, finding.pattern,
                          tuple(start + offset for offset in argument) if argument else None)


def rewrite(text, problems):
    # Openings can replace separator spaces.  Multiple nested arguments can
    # end at the same offset, so collect every closing brace at that offset.
    edits = {}
    for problem in problems:
        first, last = problem.argument
        start = first
        while start > problem.start and text[start - 1] in " \t":
            start -= 1
        edits[start] = (first, edits.get(start, (start, ""))[1] + "{")
        end, insert = edits.get(last, (last, ""))
        edits[last] = (end, "}" + insert)
    parts = []
    pos = 0
    for start, (end, insert) in sorted(edits.items()):
        parts.extend((text[pos:start], insert))
        pos = end
    parts.append(text[pos:])
    return "".join(parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("check", "fix"))
    parser.add_argument("files", nargs="*", type=Path)
    args = parser.parse_args()
    paths = args.files or sorted(Path(".").glob("*__workbook.tex")) + sorted(Path(".").glob("*.org"))
    failed = False
    for path in dict.fromkeys(paths):
        if path.name.startswith("_"):
            continue
        text = path.read_bytes().decode("utf-8")
        problems = list(scan(text, path.suffix == ".org"))
        line_breaks = [match.start() for match in re.finditer("\n", text)]
        fixes = []
        for problem in problems:
            if args.mode == "fix" and problem.argument is not None:
                fixes.append(problem)
                continue
            failed = True
            line = bisect_right(line_breaks, problem.start) + 1
            snippet = " ".join(text[problem.start:problem.end].split())
            reason = "cannot parse argument" if problem.argument is None else "unbraced argument"
            print(f"{path}:{line}: {reason}: {snippet}")
        if fixes:
            path.write_bytes(rewrite(text, fixes).encode("utf-8"))
            counts = Counter(problem.pattern for problem in fixes)
            summary = ", ".join(f"{pattern}={count}" for pattern, count in sorted(counts.items()))
            print(f"{path}: fixed {len(fixes)} ({summary})")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
