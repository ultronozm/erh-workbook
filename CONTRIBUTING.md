# Standards for the sheets

Each sheet treats one ingredient of the argument, in its simplest setting, in the style of Onishchik–Vinberg's *Lie Groups and Algebraic Groups*: light prose, and quick problems that carry the argument.

**Form.**
- One sheet is one chapter: about 4–6 pages and 15–25 problems.  Split a longer topic rather than compress it.
- A short *Prerequisites* paragraph says what is assumed: earlier chapters by number, and standard textbooks by chapter.  Nothing is used before it is given.
- A problem is one statement, with at most two or three short parts.  A theorem that several problems prove is stated in the text after them.
- A problem states its conclusion; a computation gives the answer or a check value.  No bare "Determine" or "Compute".
- Prove the natural statement when it is no harder, then specialize it in the next problem.
- An earlier result is recalled by its statement, with `\ref`, not by a name alone.  A formula that is given rather than derived gets a problem deriving it or a sentence saying where it comes from.
- Background results are stated in the text with hypotheses and a reference, not set as problems.
- All hints are in one *Hints* section at the end of the file.  A hint names the starting point or the tool; it does not carry out the argument.  Hints carry no citations: a cited result needed for a problem is stated in the text before it, and a related reference goes in the text too.
- Hints are a `description` list with `\item[\ref{pr:label}]`.  Put nothing between `\begin{description}` and the first `\item` (a `\setlength` there makes the HTML drop every problem number from the hints).
- There are no solutions.

**Economy and coherence.**
- Each section opens with the question it answers, and its problems build to one stated result whose use the reader can see.  The question names its objects and asks for something the section actually establishes (a number, a bound, yes or no).  A section that states a definition or a list of conditions opens instead with a plain sentence saying what it defines and what for.
- An object, toy model or normal form is defined in one place.  Other sheets recall it by statement with `\ref`.  Before adding a problem, search the other sheets for it.
- A problem that another problem implies is cut.
- Prose says what a result is for and adds nothing more.  One lead-in sentence introduces a theorem and says where it comes from: the problems that prove it (“Problems … give the following.”) or the source it is quoted from.  No remark afterward restates it, re-derives a case or points ahead.  A capstone states the answer it computes.
- Do not over-cut.  Keep a sentence or a number that sets up a later payoff, such as a size that later cancels or the reason for a method.
- Every number is used and checkable.  None is given at a parameter outside the problem's hypothesis.
- A standard characterization that later problems need is stated in the text where its object is defined.  For example, "L is unimodular if and only if L → Hom(L, O) is bijective, if and only if det G = 1" belongs where unimodular lattices are defined.
- A construction says where it lives.  For example, the Young symmetrizer has integer coefficients, so S_λ(Q^n) is defined.
- No forward references.  A chapter may name the later chapter that proves one of its inputs, but its text must make sense without following the link.
- Mind antecedents.  Every term used with "the" or "its" (the diagram, the target, its columns) must already be defined in the chapter or recalled with a pointer.  When adding a sentence that comments on a definition, put it after the definition, or name and introduce the object first.  Reread each edited sentence as a reader meeting the term for the first time.
- No `@` in math: the site's MathJax treats it as a commutative-diagram command ("Misplaced @").  Write the copy notation with `\at` (`\newcommand{\at}{\mathbin{\text{@}}}`), e.g. `T[f\at u]`.
- Brace arguments.  Write `\hat{\Oc}`, `\mathcal{O}`, `x_{\Oc}` and `x^{\circ}`, never `\hat\Oc`, `\mathcal O` or `x_\Oc`: an unbraced macro argument can break in the HTML.  `scripts/check-braces.py check` enforces this.
- Motivate before asking.  An opening question first says, in one sentence, where its answer is used, so that it does not read as a stray fact.
- No announcements without content ("We count primes with ...", "We shall round ...").  Say literally what a named later step does, with `\ref`, or say nothing.
- Say why the obvious choice is not made, and why a hypothesis is as strong as it is, where a reader would ask (why a balanced generator rather than \(\alpha^j\); why infinitely many digit primes rather than one).
- "Use X" in a problem says for what.  A question in a problem asks for something specific.
- A sentence does not restate the display that follows it.
- Text after a problem appears on the next problem's page in the site's "one at a time" mode.  A comment on a problem goes in the problem or in the text before it.

**Scope and order.**
- The aim is the whole proof, from what a working analytic number theorist knows.  The inputs from the other papers ([Arithmetic], [Euclidean], [Tensor]) get proofs too, extracting only what the proof of ERH uses, not the papers in their entirety.  Classical background (Chebotarev with Lagarias–Odlyzko, Artin–Hasse integrality, \(p\)-adic basics, the prime number theorem, Hecke \(L\)-functions) may stay cited.
- The order is top-down.  Part I deduces ERH from a few exactly stated intermediate results, with every definition needed to state them.  Each later Part proves one of them, again reduced top-down to its own sub-statements.  An intermediate result is stated with all its hypotheses where it is needed, and says in words which Part proves it.
- The problems carry the new ideas: the reader does the key steps.

**Precision.**
- Define everything that is used, in the sheet or by a `\ref` to the sheet that defines it.  No undefined jargon: words such as tag, read, share, pressure, copy, signal or momentum are defined by a display before their first use, or not used.
- This applies to motivating questions and opening paragraphs too: a section's opening question uses only terms already defined (or names its objects explicitly, e.g. a displayed tensor), never informal stand-ins such as "available", "knows" or "information at a point".
- A definition of an object with several components (data together with conditions) first lists the data, then says "such that the following conditions hold" and lists the conditions, with every constant quantified ("there are constants ..., independent of \(X\), such that ...").  Explanatory remarks go after the definition.
- A term defined in prose is set in `\emph` where it is defined, by a sentence of the form "A *component* of a band is ...", not in a passing clause.  A central notion (used in a theorem statement, an opening question or a later chapter) gets a `definition` environment.
- An illustration of a definition by a concrete case goes in an `example` environment (labels `eg:`), right after the definition.  If it asks the reader to verify something nontrivial, it can be a problem instead.
- Mind hidden claims: "the \(d\) maps" both presupposes a set and asserts its size.  Name the set first; state the count as something shown.  Refer precisely ("in Example~\ref{...} take \(p=5\)", not "the transposition row"), and write standard quantities by formula (\([K_v:\Q_p]\)) rather than by ad hoc names ("local degree").
- Build step by step: each problem uses only what is defined before it, and each definition is followed by a small example with numbers before it is used in general.
- A tensor-calculus input that the sheet does not prove is stated as a displayed statement with all hypotheses and a pinpoint in [ERH], [Tensor], [Euclidean] or [Arithmetic].  It is never used by name alone.
- "Fact" is only for classical results with a textbook citation.  Anything from [ERH] or the input papers is a Definition (complete, listing every condition) or a Theorem, Lemma or Proposition with every hypothesis, proved somewhere in the workbook; if it is proved in a later Part, say which.

**Notation.**
- Conventions (side of actions, matrix entries, normalizations) are fixed once for the whole workbook in the Notation section of the Overview; a sheet that departs from one says so in its Prerequisites.
- Write the cardinality of a finite set \(S\) as \(\lvert S\rvert\), the residue ring modulo \(q\) as \(\mathbb{Z}/q\), and its unit group as \((\mathbb{Z}/q)^\times\).
- Letters that run through a Part (such as \(H\), \(J\), \(e(T)\), \(m\), \(q\)) keep one meaning throughout it, and standard letters keep their standard meanings.  Local notation may overlap with other local notation, especially in unrelated Parts, when the meaning is clear from context: use common sense.  Avoid letters that are easily confused with each other or with standard symbols (\(l\) beside \(\ell\); \(o\) beside little-\(o\)).  Drop subscripts that are constant throughout a sheet, and say so once.
- Rings are commutative with \(1\) and ring maps preserve \(1\) (the index page states this); do not write "unital".  Do not state conventions that every mathematical reader assumes (natural logarithms; the meaning of `:=`).  An equation that defines a symbol is written with `:=`, inline or displayed; an equation that is a claim is not.
- Compare tensors (and other objects with extra data) by \(\cong\); use \(=\) for elements of one module and for numbers.  A canonical isomorphism of modules is named in words, with an arrow, where it is used; it is not written \(\cong\) and not used silently.
- Introduce notation with "denote" or "write": "We denote by \(\Lambda\) the von Mangoldt function", "write \(u_+\) for \(\max(u,0)\)".  Reserve "let … be" for choices and hypotheses.
- A sheet that uses asymptotic notation says in its Prerequisites what is *fixed*.  \(A \ll B\) means \(\lvert A\rvert \le c\lvert B\rvert\) with \(c\) fixed, and \(x \ggg 1\) means that \(x\) is large in terms of the fixed quantities.  State \(x \ggg 1\) once per setting (a definition, a section, a theorem), not in every problem.  Once these conventions are set, words like "uniformly" are not needed.  Since *fixed* has this meaning, do not use it in other senses ("when \(s\) is fixed" becomes "when \(s\) is clear from context").

**Source formatting.**
- American spelling (fiber, neighbor, labeled).
- Indentation is what AUCTeX's `indent-region` produces with default settings, so that reindenting in Emacs changes nothing: run `emacs --batch -l scripts/auctex-indent.el FILE.tex` after editing.
- In the `.tex` and `.md` sources, end each sentence with two spaces before the next one (as in Emacs's `sentence-end-double-space`).  A single space follows an abbreviation that does not end a sentence, such as "Thm." or "Ch.".

**Sources.**
- The proof is OpenAI, *The extended Riemann hypothesis for Dedekind zeta functions* (11 December 2026), cited as `[ERH]` with the same `\bibitem` text in every sheet: repository `openai/math`, commit `0a7d702`.  Cite it by its printed numbers (Theorem 4.2, Section 14), never by its `\label` names.  The input papers *Arithmetic tensor geometry*, *Euclidean geometry in the asymptotic spectrum of tensors* and *Adelic comparison for tensors and Hodge filtrations* are cited the same way as `[Tensor]`, `[Euclidean]` and `[Arithmetic]`.
- Write in our own words by default: do not copy passages from the papers.  Quoting an exact statement with a citation is fine.  There is no separate check or audit for this, and it never holds up a revision or release.  The index says once that the exercises were developed with the help of the papers.
- The paper is the primary source; the Lean formalization in the same repository is the check.  Each sheet has one remark "In the Lean formalization" that names declarations at commit `0a7d702`; only there may the text say "the Lean proof".
- In running text the proof is "the proof" or "the argument".  OpenAI is credited once, on the first page of the index.
- Prefer published sources for background.  Every citation is checked to exist, and every numerical claim is checked by computation.
- `STATUS.md` records what changed, newest first.
- Never draw on unpublished material.

**Acceptance.**
A sheet is added only after an independent solver, given just the sheet, its hints, its prerequisites, the earlier sheets and the cited books, has worked every problem.  Problems found false, unclear, missing a step or needing an unstated result are fixed first.  A separate read then checks the points under *Economy and coherence* against the neighboring sheets, and compares the sheet with the written expositions of the same proof listed in the index.

**Numbering.**
The index `20261214T000000--erh-workbook__guide.org` is the only record of the chapter order; the main chapters are numbered 1, 2, 3, … in that order.  The optional Overview precedes Part I and has its own section and problem numbers.  Never type a chapter, section, problem or theorem number.  Give every numbered statement (problem, theorem, definition, …) a `\label`, so that the web page shows the number LaTeX gives it.
- To insert a chapter, add one line for it to the index at its place, e.g. `- [[file:ID--slug__workbook.html][Title]] \\`, and rebuild with `./preview-site.sh`.  The label's number is filled in, and later chapters are renumbered, by `tex-site chapters update` (which `./preview-site.sh` runs), which also writes `chapters.tex`.  Commit both; CI warns if they are out of date.  Side-series entries keep the names in their labels (`S3. Title`).
- A sheet takes its number from the table: after `\newcounter{chap}`, write `\input{chapters}\chapnumber{ID}`, with `ID` the timestamp at the start of its file name.
- Never rename or delete a `pr:` label in a posted sheet; readers' solutions are keyed to them.  If a problem must go, keep its label on the replacement or note the change in the commit message.
- One `pr:` label per problem.  The solution editor looks up a problem by its first label, so a second label on a merged problem makes readers' saved solutions under it unreachable.  Do not merge posted problems.
- In prose, refer to other sheets by `\ref{xx-chap}`, `\ref{xx-pr:label}` and so on, with `\externaldocument[xx-]{…}` in the preamble; in the index, link to the sheet by title.
- `scripts/check-numbers.py`, run by `./preview-site.sh` and CI, fails on typed numbers outside `\cite[…]` and the bibliography.  A number that refers to another work (e.g. a chapter of Davenport outside a `\cite`) is allowed by a comment on its line: `% check-numbers: ok (Davenport): Ch.~12; Ch.~17`.

Build a sheet with `latexmk -pdf FILE.tex`; cross-sheet references use `xr`, so build earlier sheets first.  `./preview-site.sh` builds the whole site locally.

**Tags.**
Stable tags start when a Part settles; until then no sheet has tags.

## Looking back

Put `\section{Looking back}\label{sec:back}` last among the numbered sections, after the chapter text and any Lean remark, directly before `\section*{Hints}`.  Reserve `sec:back` and `pr:back-*` for this section.  Use distinct words after `pr:back-`, preferably across the workbook as well as within each sheet.  List the chapter's main theorems, propositions or definitions by reference and follow with “Attempt these problems without consulting the chapter.”

Start each problem with one of these tags.

- `\emph{Reconstruct.}` Ask for a proof of a compact result or an outline of a longer proof or construction.  An outline explains what the inputs supply, the order of the steps and where the main term comes from.  Name at most three theorem-level or imported inputs, described in words with the reference in parentheses.  Leave the intermediate problems for the reader to reconstruct and ask for the scale of a bound when its exact constant would require recall.  If exact definitions are needed, say “You may look up the definitions of …”.
- `\emph{Why this way?}` Ask where the proof uses a choice or hypothesis.
- `\emph{Vary it.}` Change a hypothesis and end with a question about the proof.  Use `\emph{Extreme case.}` when an endpoint case makes the argument clearer.

Put the hints under `\subsection*{\S\ref{sec:back}}`.  Give each hint as two to four clauses in words that suggest the order of moves.  Omit bare reference lists and references already in the problem.  A toolbox chapter of independent results with no capstone can have one Why or Vary problem and omits Reconstruct.

## Site infrastructure

The site is built by [tex-site](https://github.com/ultronozm/tex-site), with the module settings of *GRH via exercises*.  Converter fixes and browser features that another site could use belong in tex-site.
