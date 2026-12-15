(() => {
  "use strict";

  const config = JSON.parse(document.getElementById("tex-site-config").textContent);
  const options = config.modules.exercises;
  const {id: siteId} = config.site;
  const siteTitle = config.site.title || siteId;
  const namespace = siteId + ":";
  const source = document.querySelector('meta[name="tex-site:source"]');
  const isSheet = Boolean(source);
  const shared = isSheet && options.shared;
  const query = options.shared && new URLSearchParams(location.search);
  const returningProblem = query && query.get("giscus") && query.get("tex-site-solution");
  if (query && query.get("giscus") && !config.modules.comments) {
    // Handle a return even if the original exercise is no longer on this page.
    import("../comments/comments.js").catch(() => {
      const clean = new URL(location.href);
      clean.searchParams.delete("giscus");
      history.replaceState(history.state, "", clean);
    });
  }
  const environments = options.environments ?? ["problem", "exercise"];
  const reviewName = options.reviewName ?? "review problems";
  const problemSelector = "div:is(" + environments.map(kind => "." + CSS.escape(kind)).join(", ") + ")";


(() => {
  const prefix = namespace + "done:";
  const solutionPrefix = namespace + "solution:";
  const snapshotPrefix = namespace + "statement:";
  const feedbackPrefix = namespace + "feedback:";
  const sharedPrefix = namespace + "shared:";
  let refreshFeedback;
  const requireSolutionKey = namespace + "require-solution";
  const endpoint = options.sync?.endpoint;
  const stampPrefix = namespace + "sync-timestamp:";
  const syncBackupKey = namespace + "sync-backup:replaced";
  let scheduleSync;
  let storage;
  try {
    storage = window.localStorage;
  } catch {
    // Public threads remain readable even when the editor cannot store progress.
    if (shared) {
      for (const problem of document.querySelectorAll(`${problemSelector}[data-progress-ids]`)) {
        const area = make("div", "problem-solution");
        problem.append(area);
        const heading = problem.querySelector(":scope > p:first-of-type > strong:first-child");
        addSharedSolutions(area, problem, JSON.parse(problem.dataset.progressIds),
          heading?.textContent.trim() || problem.id, () => "");
      }
    }
    return;
  }

  function isProgressKey(key) {
    return key === requireSolutionKey || key.startsWith(prefix) || key.startsWith(solutionPrefix) ||
      key.startsWith(snapshotPrefix) || key.startsWith(feedbackPrefix) || key.startsWith(sharedPrefix);
  }

  function writeProgress(key, value) {
    if (value !== null && storage.getItem(key) === value) return;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);

    try {
      const stampKey = stampPrefix + key;
      const stamp = Math.max(Date.now(), Number(storage.getItem(stampKey)) + 1);
      storage.setItem(stampKey, String(stamp));
    } catch {
      // Keep the local change even if there is no space for its timestamp.
    }
    scheduleSync?.();
  }

  function readDone() {
    const done = new Set();
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) done.add(key.slice(prefix.length));
    }
    return done;
  }

  function readSolutions() {
    const solutions = new Map();
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(solutionPrefix)) continue;
      const text = storage.getItem(key);
      if (text?.trim()) solutions.set(key.slice(solutionPrefix.length), text);
    }
    return solutions;
  }

  function solutionId(ids) {
    for (const id of ids) {
      if (storage.getItem(solutionPrefix + id)?.trim()) return id;
    }
  }

  function readSolution(ids) {
    const id = solutionId(ids);
    return id === undefined ? "" : storage.getItem(solutionPrefix + id);
  }

  const statementLimit = 4096;
  const encoder = new TextEncoder();
  const normalizeStatement = text => text.replace(/\s+/g, " ").trim();

  function statementHash(text) {
    // Compare the entire statement even when only its beginning is saved.
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    }
    return hash >>> 0;
  }

  function validSnapshot(record) {
    return record && typeof record.title === "string" && typeof record.number === "string" &&
      typeof record.tag === "string" && typeof record.statement === "string" &&
      encoder.encode(record.statement).length <= statementLimit &&
      (record.overflowHash === undefined || record.overflowHash === (record.overflowHash >>> 0));
  }

  function readSnapshot(id) {
    try {
      const record = JSON.parse(storage.getItem(snapshotPrefix + id));
      if (validSnapshot(record)) return record;
    } catch {
      // A malformed snapshot does not hide its solution.
    }
    return null;
  }

  function saveSolution([id, ...aliases], text, snapshot) {
    const value = text.trim() ? text : null;
    writeProgress(solutionPrefix + id, value);
    if (value !== null && snapshot) writeProgress(snapshotPrefix + id, JSON.stringify(snapshot));
    else if (storage.getItem(snapshotPrefix + id) !== null) writeProgress(snapshotPrefix + id, null);
    for (const alias of aliases) {
      const key = solutionPrefix + alias;
      if (value === null || storage.getItem(key) !== null) writeProgress(key, null);
      if (storage.getItem(snapshotPrefix + alias) !== null) writeProgress(snapshotPrefix + alias, null);
    }
  }

  function validFeedback(record) {
    return record && typeof record.text === "string" && record.text.trim() &&
      typeof record.hash === "string" && /^[0-9a-f]{64}$/.test(record.hash) &&
      typeof record.model === "string" && record.model.trim() &&
      typeof record.date === "string" && Number.isFinite(Date.parse(record.date));
  }

  function validShare(record) {
    return record && typeof record.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.date) &&
      record.hash === (record.hash >>> 0);
  }

  function readRecord(ids, prefix, valid) {
    for (const id of ids) {
      try {
        const record = JSON.parse(storage.getItem(prefix + id));
        if (valid(record)) return record;
      } catch {
        // An invalid record does not hide a record under an older ID.
      }
    }
    return null;
  }

  function readFeedback(ids) {
    return readRecord(ids, feedbackPrefix, validFeedback);
  }

  function saveFeedback(ids, {text, hash, model, date}) {
    saveRecord(ids, feedbackPrefix, {text, hash, model, date});
  }

  function saveRecord([id, ...aliases], prefix, record) {
    writeProgress(prefix + id, JSON.stringify(record));
    for (const alias of aliases) {
      const key = prefix + alias;
      if (storage.getItem(key) !== null) writeProgress(key, null);
    }
  }

  function readRecords(prefix, valid) {
    const records = new Map();
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      const record = readRecord([id], prefix, valid);
      if (record) records.set(id, record);
    }
    return records;
  }

  function make(tag, className, text = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }

  function solutionLink(text) {
    const button = make("button", "solution-link", text);
    button.type = "button";
    return button;
  }

  let mathSources;
  function sourceText(node, heading) {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent.replace(/\s+/g, " ");
    if (node.nodeType !== Node.ELEMENT_NODE || node === heading ||
        node.matches(".stable-tag, .item-tools, .item-links-popover, .problem-hint, .used-in, .leanremark, .problem-solution, .reading-toggle, .reading-position, .progress-count")) return "";
    if (node.matches("mjx-container")) {
      if (!mathSources) {
        mathSources = new WeakMap();
        for (const item of window.MathJax?.startup?.document?.math ?? []) {
          if (item.typesetRoot) mathSources.set(item.typesetRoot, item);
        }
      }
      const item = mathSources.get(node);
      if (item) return item.display ? `\\[${item.math}\\]` : `\\(${item.math}\\)`;
    }
    if (node.matches(".math") && !node.firstElementChild) return node.textContent;
    if (node.matches("br")) return "\n";
    const text = Array.from(node.childNodes, child => sourceText(child, heading)).join("");
    return node.matches("p, li, blockquote, div") ? text + "\n\n" : text;
  }

  function showStatement(container, {statement, overflowHash}) {
    const math = [];
    let end = 0;
    for (const match of statement.matchAll(/\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/g)) {
      container.append(statement.slice(end, match.index));
      const formula = make("span", "solution-math", match[0]);
      math.push([formula, match[1] ?? match[2], match[2] !== undefined]);
      container.append(formula);
      end = match.index + match[0].length;
    }
    container.append(statement.slice(end) + (overflowHash === undefined ? "" : "\n…"));
    if (math.length) typesetSolution(math, () => container.isConnected).catch(() => {});
  }

  function referenceNumber(label) {
    let target = document.getElementById(label);
    if (!target) return;
    // Extra labels in a numbered heading refer to the same statement.
    if (target.matches("span[data-label]")) target = target.closest("div[data-tex-kind]") ?? target;
    if (target.dataset.texNumber) return target.dataset.texNumber;
    const heading = target.querySelector(":scope > p:first-of-type > strong:first-child");
    if (heading) return heading.textContent.match(/\d+(?:\.\d+)*/)?.[0];
    if (target.matches("h1,h2,h3,h4,h5,h6")) return target.textContent.match(/^§([\w.]+?)\.\s/)?.[1];

    // A display's extra anchors precede its math span.  Read the original
    // TeX even after MathJax has replaced the visible equation.
    let display = target;
    while (display?.matches("span[id]:empty")) display = display.nextElementSibling;
    if (display?.matches(".math.display")) {
      for (const row of sourceText(display).split(/\\\\/)) {
        if (!row.includes(`\\label{${label}}`)) continue;
        const tag = row.match(/\\tag\*?\{([^{}]+)\}/)?.[1];
        if (tag && tag !== "??") return tag;
      }
    }
  }

  function reference(label, command) {
    const number = referenceNumber(label);
    if (!number) return make("code", "", command);
    const link = make("a", "", number);
    link.href = "#" + label;
    return link;
  }

  // Protect code and math before interpreting Markdown punctuation.  The
  // clipboard and the preview must agree on where a formula starts and ends.
  function replaceLiterals(source, replace) {
    return source.replace(
      /`([^`\n]+)`|(\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])|(\\\(([\s\S]+?)\\\)|\$((?:\\.|[^$\\\n])+)\$)|(\\\$)|\\(?:eq)?ref\{([^{}\s]+)\}/g,
      replace);
  }

  function githubMarkdown(source) {
    const resolve = (_, label) => referenceNumber(label) ?? `\`${label}\``;
    const references = text => text.replace(/\\(?:eq)?ref\{([^{}\s]+)\}/g, resolve);
    // Fenced code can contain arbitrary TeX examples, including delimiters.
    return source.split(/(^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[^\n]*$|(?![\s\S])))/m)
      .map((part, index) => index % 2 ? part : replaceLiterals(part,
        (token, code, display, doubled, brackets, formula, parens, dollars, dollar, ref, offset) => {
          if (ref) return resolve(token, ref);
          if (parens) return `$${references(parens.trim())}$`;
          if (brackets) {
            const before = offset && part[offset - 1] !== "\n" ? "\n" : "";
            const after = part[offset + token.length];
            return `${before}$$\n${references(brackets.trim())}\n$$${after && after !== "\n" ? "\n" : ""}`;
          }
          return display || formula ? references(token) : token;
        })).join("");
  }

  function inlineMarkdown(parent, source, math) {
    const literals = [];
    // Reader and model text only enter the DOM as text nodes.
    const text = replaceLiterals(source.replace(/\0/g, "�"),
      (token, code, display, doubled, brackets, formula, parens, dollars, dollar, ref) => {
        if (display) {
          const span = make("span", "solution-math solution-display", display);
          math.push([span, doubled ?? brackets, true]);
          literals.push(span);
        } else if (formula) {
          const span = make("span", "solution-math", formula);
          math.push([span, parens ?? dollars]);
          literals.push(span);
        } else if (ref) {
          literals.push(reference(ref, token));
        } else {
          literals.push(code ? make("code", "", code) : document.createTextNode("$"));
        }
        return `\0${literals.length - 1}\0`;
      });

    function append(node, input) {
      const tokens = /\0(\d+)\0|\*\*(.+?)\*\*|__(.+?)__|\*([^*]+)\*|(?<!\w)_([^_]+)_(?!\w)/g;
      let end = 0;
      for (const match of input.matchAll(tokens)) {
        node.append(input.slice(end, match.index));
        const [, literal, boldStar, boldUnderscore, italicStar, italicUnderscore] = match;
        if (literal !== undefined) node.append(literals[Number(literal)]);
        else {
          const strong = boldStar ?? boldUnderscore;
          const emphasis = document.createElement(strong ? "strong" : "em");
          append(emphasis, strong ?? italicStar ?? italicUnderscore);
          node.append(emphasis);
        }
        end = match.index + match[0].length;
      }
      node.append(input.slice(end));
    }
    append(parent, text);
  }

  function renderMarkdown(source) {
    const fragment = document.createDocumentFragment();
    const math = [];
    let paragraph = [];
    let list;
    let code;
    let definitions;
    const macros = [];
    const definition = /^\s*\\(?:def|newcommand|renewcommand|providecommand|DeclareMathOperator)\b/;

    function flushParagraph() {
      if (!paragraph.length) return;
      const node = document.createElement("p");
      inlineMarkdown(node, paragraph.join(" "), math);
      fragment.append(node);
      paragraph = [];
    }

    // True while the paragraph so far ends inside \[ … \] or $$ … $$.
    function inDisplay() {
      return /\\\[|\$\$/.test(paragraph.join(" ")
        .replace(/`[^`\n]+`|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, ""));
    }

    for (const line of source.split("\n")) {
      if (inDisplay()) {
        // Lines of a displayed formula are TeX, not Markdown.
        if (line.trim()) paragraph.push(line.trim());
        continue;
      }
      if (definitions && !definition.test(line)) definitions = null;
      if (/^\s*```/.test(line)) {
        flushParagraph();
        list = null;
        if (code) code = null;
        else {
          code = document.createElement("code");
          const pre = document.createElement("pre");
          pre.append(code);
          fragment.append(pre);
        }
      } else if (code) {
        code.append(line + "\n");
      } else if (definition.test(line)) {
        // A line of TeX definitions applies to the formulas of this text.
        flushParagraph();
        list = null;
        if (!definitions) {
          definitions = document.createElement("code");
          const pre = make("pre", "solution-macros", "");
          pre.append(definitions);
          fragment.append(pre);
        }
        definitions.append(line.trim() + "\n");
        macros.push(line.trim());
        continue;
      } else if (!line.trim()) {
        flushParagraph();
        list = null;
      } else {
        const item = /^\s*(?:[-*+]|(\d+)\.)\s+(.+)$/.exec(line);
        if (!item) {
          list = null;
          paragraph.push(line.trim());
          continue;
        }
        flushParagraph();
        const kind = item[1] ? "ol" : "ul";
        if (list?.localName !== kind) {
          list = document.createElement(kind);
          if (item[1] && item[1] !== "1") list.start = Number(item[1]);
          fragment.append(list);
        }
        const li = document.createElement("li");
        inlineMarkdown(li, item[2], math);
        list.append(li);
      }
    }
    flushParagraph();
    if (macros.length && math.length) math.unshift([document.createElement("span"), macros.join("\n")]);
    return {fragment, math};
  }

  let mathDocument;
  const loadedMacros = new Set();
  async function typesetSolution(math, current, macros = "") {
    const mj = window.MathJax;
    await mj?.startup?.promise;
    if (!mj?.startup?.document || !current()) return;
    const main = mj.startup.document;
    const engine = mj._.mathjax.mathjax;
    // Keep draft macros and labels out of the sheet's TeX state. Use the
    // math packages without the HTML and dynamic package-loading commands.
    mathDocument ??= engine.document(document, {
      InputJax: new main.inputJax[0].constructor({
        macros: {eps: "\\varepsilon", O: "\\operatorname{O}", transpose: "{\\raise{0.2em}{\\intercal}}", ...(mj.config.tex?.macros ?? {})},
        packages: ["base", "ams", "newcommand", "configmacros", "noundefined"],
      }),
      OutputJax: main.outputJax,
    });
    if (macros && !loadedMacros.has(macros)) {
      loadedMacros.add(macros);
      try {
        await engine.handleRetriesFor(() => mathDocument.convert(macros, {display: false}));
      } catch {
        // Formulas that use an undefined macro keep their source visible.
      }
    }
    for (const [span, tex, display = false] of math) {
      if (!current()) return;
      try {
        const result = await engine.handleRetriesFor(() => mathDocument.convert(tex, {display}));
        if (!current()) return;
        result.removeAttribute("id");
        result.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
        span.replaceChildren(result);
      } catch {
        // Leave the source visible if a formula cannot be rendered.
      }
    }
    // Characters not yet used on the page (e.g. an upright Delta or a
    // blackboard E) need their font rules added to the shared stylesheet.
    try {
      const sheet = main.outputJax.styleSheet(mathDocument);
      if (sheet && !sheet.isConnected) document.head.append(sheet);
    } catch {
      // The formulas stay in place even if the stylesheet cannot be refreshed.
    }
  }

  // Each numbered box carries a small control that copies its \ref{label},
  // the form a solution uses to cite it (see reference above).
  const NS = "http://www.w3.org/2000/svg";
  function glyph(...paths) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    for (const d of paths) {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = make("textarea", "", text);
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      const previous = document.activeElement;
      try {
        area.select();
        return document.execCommand("copy");
      } catch {
        return false;
      } finally {
        area.remove();
        previous?.focus({preventScroll: true});
      }
    }
  }

  function itemLinkData(node) {
    try {
      const data = JSON.parse(node.dataset.itemLinks);
      if (typeof data?.label === "string" && data.label.trim() && Array.isArray(data.links)) return data;
    } catch {
      // Malformed link data should leave the other item tools available.
    }
  }

  function itemAnchor(className, text, href) {
    if (typeof text !== "string" || !text.trim() ||
        typeof href !== "string" || !href.trim()) return;
    const link = make("a", className, text);
    link.href = href;
    if (link.protocol !== "javascript:") return link;
  }

  const renderers = [];
  function addItemLinks(tools, item, heading) {
    // The converter puts additional labels for this heading on inline anchors.
    const anchors = heading.parentElement.querySelectorAll(":scope > span[id][data-label][data-item-links]");
    const data = [item, ...anchors].filter(node => node.hasAttribute("data-item-links"))
      .map(itemLinkData).filter(Boolean);
    if (!data.length) return;

    const label = data[0].label;
    const afterDone = data.some(entry => entry.afterDone === true);
    if (afterDone && !item.matches(`${problemSelector}[data-progress-ids]`)) return;

    const rows = [];
    for (const entry of data.flatMap(entry => entry.links)) {
      const link = itemAnchor("item-link", entry?.text, entry?.href);
      if (!link) continue;
      // Let long qualified names wrap after a dot or an underscore.
      link.replaceChildren(...entry.text.split(/(?<=[._])/).flatMap(
        (part, i) => i ? [document.createElement("wbr"), part] : [part]));
      link.target = "_blank";
      link.rel = "noopener";
      const mark = typeof entry.markLabel === "string" && entry.markLabel.trim()
        ? itemAnchor("item-link-mark", entry.mark, entry.markHref) : undefined;
      if (mark) mark.setAttribute("aria-label", entry.markLabel);
      rows.push({link, mark});
    }
    if (!rows.length) return;

    const control = make("span", "item-link-control");
    tools.append(control);
    if (afterDone) {
      const ids = JSON.parse(item.dataset.progressIds);
      control.hidden = true;
      renderers.push(isDone => { control.hidden = !isDone(ids); });
    }

    if (rows.length === 1) {
      const [{link, mark}] = rows;
      link.title = `${label}: ${link.textContent}`;
      link.setAttribute("aria-label", link.title);
      link.textContent = label;
      link.className = "item-tool item-links-label";
      control.append(link);
      if (mark) {
        mark.classList.add("item-tool");
        control.append(mark);
      }
      return;
    }

    const popover = make("span", "item-links-popover");
    popover.id = `item-links-${item.id}`;
    popover.hidden = true;
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", `${label} declarations for ${heading.textContent.trim()}`);
    for (const {link, mark} of rows) {
      const row = make("span", "item-link-row");
      row.append(link);
      if (mark) row.append(" ", mark);
      popover.append(row);
    }
    const button = make("button", "item-tool item-links-label item-links-button", label);
    button.type = "button";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", popover.id);

    function fitPopover() {
      popover.style.translate = "";
      const {left, right} = popover.getBoundingClientRect();
      const inset = 12;
      const width = document.documentElement.clientWidth;
      const shift = Math.max(0, inset - left) - Math.max(0, right + inset - width);
      if (shift) popover.style.translate = `${shift}px`;
    }
    function close(restoreFocus = true) {
      popover.hidden = true;
      button.setAttribute("aria-expanded", "false");
      document.removeEventListener("click", closeOutside, true);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", fitPopover);
      if (restoreFocus) button.focus({preventScroll: true});
    }
    function closeOutside(event) {
      if (!control.contains(event.target)) close();
    }
    function closeOnEscape(event) {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        close();
      }
    }
    button.addEventListener("click", () => {
      popover.hidden = false;
      button.setAttribute("aria-expanded", "true");
      document.addEventListener("click", closeOutside, true);
      document.addEventListener("keydown", closeOnEscape);
      window.addEventListener("resize", fitPopover);
      fitPopover();
      rows[0].link.focus({preventScroll: true});
    });
    popover.addEventListener("click", event => {
      if (event.target.closest(".item-link-mark")) close();
    });
    if (afterDone) {
      renderers.push(() => {
        if (control.hidden && !popover.hidden) close(false);
      });
    }
    control.append(button, popover);
  }

  for (const item of document.querySelectorAll(
    `${problemSelector}[id], div:is(.theorem, .lemma, .proposition, .corollary, .definition, .remark)[id]`)) {
    const heading = item.querySelector(":scope > p:first-of-type > strong:first-child");
    if (!/\d/.test(heading?.textContent ?? "")) continue;
    const ref = `\\ref{${item.id}}`;
    const tools = make("span", "item-tools");
    const note = make("span", "item-note");
    note.setAttribute("role", "status");
    const copy = make("button", "item-tool item-ref");
    copy.type = "button";
    copy.title = `Copy ${ref}`;
    copy.setAttribute("aria-label", `Copy ${ref}, to cite ${heading.textContent.trim()} in a solution`);
    // A label tag: this copies the label, not the statement.
    copy.append(glyph("M2.5 2.5h5l6 6-5 5-6-6z", "M5.2 5.2h.01"));
    let timer;
    copy.addEventListener("click", async () => {
      note.textContent = await copyText(ref) ? `Copied ${ref}` : "Could not copy the reference.";
      tools.classList.add("item-tools-active");
      clearTimeout(timer);
      timer = setTimeout(() => {
        note.textContent = "";
        tools.classList.remove("item-tools-active");
      }, 1600);
    });
    tools.append(note);
    addItemLinks(tools, item, heading);
    tools.append(copy);
    item.classList.add("has-item-tools");
    item.append(tools);
  }

  function solutionTerm(problem, ids) {
    const prefix = shared.termPrefix ?? siteId;
    // The first appended alias is the original identity, even if a move
    // assigned a new tag.  Preset progress IDs need not be tags or aliases.
    const alias = ids[problem.dataset.progressBaseCount];
    const badge = problem.querySelector(":scope > .stable-tag");
    const original = alias ?? badge?.textContent.trim().replace(/^Tag\s+/, "");
    if (original && !original.includes("#")) return `${prefix}/tag/${original}`;
    const [file, label] = original ? original.split("#") : [source.content, problem.id];
    const stem = file.replace(/\.tex$/, "");
    const sheet = stem.match(/^\d{8}T\d{6}/)?.[0] ?? stem;
    return `${prefix}/${sheet}/${label}`;
  }

  function addSharedSolutions(area, problem, ids, heading, currentSolution) {
    const label = problem.id;
    const toggle = solutionLink("Shared solutions");
    const thread = make("div", "shared-solutions");
    thread.id = `shared-solutions-${label}`;
    thread.hidden = true;
    toggle.setAttribute("aria-label", `Shared solutions for ${heading}`);
    toggle.setAttribute("aria-controls", thread.id);
    toggle.setAttribute("aria-expanded", "false");
    area.append(toggle, thread);

    const contents = document.createDocumentFragment();
    let controls;
    function setOpen(open) {
      thread.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (!open) {
        // Remove all text from find-in-page, but leave the iframe connected
        // so an unfinished post survives closing and reopening the panel.
        contents.append(...thread.querySelectorAll(":scope > :not(iframe)"));
        return;
      }
      thread.prepend(contents);
      if (!controls) controls = sharingControls(thread, label, ids, heading, currentSolution);
      else controls.refresh(true);
      loadThread();
    }
    toggle.addEventListener("click", () => setOpen(thread.hidden));
    if (returningProblem === label) {
      // Run after the comments module's document listener has initialized.
      window.addEventListener("DOMContentLoaded", () => setOpen(true), {once: true});
    }

    async function loadThread() {
      const {status} = controls;
      try {
        if (!config.modules.comments) await import("../comments/comments.js");
        if (thread.hidden || thread.querySelector("iframe")) return;
        thread.dispatchEvent(new CustomEvent("tex-site:solution-thread", {
          bubbles: true, detail: {term: solutionTerm(problem, ids), heading, label},
        }));
        if (thread.querySelector("iframe")) return;
      } catch {
        // The local comments script may be unavailable offline.
      }
      status.textContent = "Could not load shared solutions.  Close and reopen to try again.";
    }
    return () => controls?.refresh();
  }

  function sharingControls(thread, label, ids, heading, currentSolution) {
    const group = make("div", "solution-sharing");
    const button = solutionLink("Share my solution");
    button.setAttribute("aria-label", `Share my solution for ${heading}`);
    const status = make("span", "solution-status");
    status.setAttribute("role", "status");
    const change = make("div", "solution-note solution-share-change", "Changed since you last shared it.");
    const dismiss = solutionLink("Dismiss");
    dismiss.setAttribute("aria-label", `Dismiss sharing reminder for ${heading}`);
    change.append(" ", dismiss);
    group.append(button, " ", status, change);
    thread.append(group);

    let previous, manual;
    function refresh(reopened = false) {
      const text = currentSolution();
      if (reopened || text !== previous) {
        status.textContent = "";
        manual?.remove();
        manual = null;
      }
      previous = text;
      const record = text.trim() && readRecord(ids, sharedPrefix, validShare);
      change.hidden = !record || statementHash(text) === record.hash;
    }
    refresh();

    dismiss.addEventListener("click", () => {
      try {
        for (const id of ids) {
          if (storage.getItem(sharedPrefix + id) !== null) writeProgress(sharedPrefix + id, null);
        }
        refresh();
        button.focus();
      } catch {
        status.textContent = "Could not dismiss.  Try again.";
      }
    });

    button.addEventListener("click", async () => {
      const text = currentSolution();
      if (!text.trim()) {
        status.textContent = "Write a solution first.";
        return;
      }
      const title = document.querySelector("h1.title");
      const sheet = (title ? sourceText(title) : document.title).replace(/\s+/g, " ").trim();
      const now = new Date();
      const date = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const header = `${sheet} · ${heading} (${label}) · ${date}`;
      const post = `${header}\n\n${githubMarkdown(text)}\n\nShared under CC BY 4.0.`;
      manual?.remove();
      if (!await copyText(post)) {
        status.textContent = "Copy this text, paste it in the discussion below and post it.";
        manual = make("textarea", "solution-copy", post);
        manual.readOnly = true;
        manual.setAttribute("aria-label", `Copy this solution for ${heading}`);
        status.after(manual);
        manual.focus();
        manual.select();
        return;
      }
      status.textContent = "Copied; paste it in the discussion below and post it.";
      try {
        saveRecord(ids, sharedPrefix, {date, hash: statementHash(text)});
        refresh();
      } catch {
        // The post is still on the clipboard even if we cannot track edits.
      }
      if (!thread.hidden) thread.querySelector("iframe")?.focus();
    });
    return {status, refresh};
  }

  const solutionEditors = [];
  const feedbackProblems = [];
  function addSolutionEditor(problem, ids, heading) {
    const label = heading.textContent.trim();
    const tag = problem.querySelector(":scope > .stable-tag") ? ids[0] : "";
    const sheetTitle = document.querySelector("h1.title");
    const statement = () => sourceText(problem, heading).replace(/^\s*\.\s*/, "").trim();
    function captureStatement() {
      const text = statement();
      const bytes = encoder.encode(text);
      const snapshot = {
        title: sheetTitle ? sourceText(sheetTitle).trim() : document.title,
        number: problem.classList.contains("problem") ? label.replace(/^Problem\s+/, "") :
          problem.dataset.texNumber ?? label.replace(/^\S+\s+/, ""),
        tag,
        statement: text,
      };
      if (bytes.length > statementLimit) {
        // Ignore an incomplete UTF-8 character at the end of the slice.
        snapshot.statement = new TextDecoder().decode(bytes.subarray(0, statementLimit), {stream: true}).trimEnd();
        snapshot.overflowHash = statementHash(normalizeStatement(text));
      }
      return snapshot;
    }

    const area = make("div", "problem-solution");
    const view = solutionLink("View solution");
    const toggle = solutionLink("Write solution");
    const viewer = make("div", "solution-preview solution-viewer mathjax_ignore");
    viewer.hidden = true;
    // While the editor is open, Done and the save status take the place
    // of the links in this row.
    const actions = make("span", "solution-actions");
    actions.hidden = true;
    const done = solutionLink("Done");
    const status = make("span", "solution-status");
    status.setAttribute("role", "status");
    actions.append(done, status);
    area.append(view, toggle, actions);
    problem.append(area);
    let editor, input, note, preview, timer, revision = 0, viewRevision = 0;
    let saved = "";
    let dirty = false;
    const refreshShare = shared ? addSharedSolutions(area, problem, ids, label,
      () => editor && !editor.hidden ? input.value : saved) : null;
    area.append(viewer);
    const change = make("div", "solution-statement-change");
    change.hidden = true;
    const earlier = make("details", "");
    const earlierText = make("div", "solution-statement mathjax_ignore");
    // Dismiss records the current statement as the one the solution answers.
    const dismiss = solutionLink("Dismiss");
    earlier.append(make("summary", "", "Show earlier statement"), earlierText);
    change.append(make("span", "", "The problem has changed since you wrote this."), " ", dismiss, earlier);
    let shownSnapshot;

    function updateStatementNotice(container) {
      const id = solutionId(ids);
      const snapshot = id === undefined ? null : readSnapshot(id);
      const current = snapshot && normalizeStatement(statement());
      const changed = snapshot && (snapshot.overflowHash === undefined
        ? current !== normalizeStatement(snapshot.statement)
        : statementHash(current) !== snapshot.overflowHash);
      change.hidden = !changed;
      if (!changed) {
        earlier.open = false;
        return;
      }
      if (shownSnapshot?.statement !== snapshot.statement || shownSnapshot?.overflowHash !== snapshot.overflowHash) {
        earlierText.replaceChildren();
        shownSnapshot = snapshot;
      }
      container.after(change);
      if (earlier.open && !earlierText.hasChildNodes()) showStatement(earlierText, snapshot);
    }
    earlier.addEventListener("toggle", () => {
      if (earlier.open && !earlierText.hasChildNodes()) showStatement(earlierText, shownSnapshot);
    });
    dismiss.addEventListener("click", () => {
      const id = solutionId(ids);
      const editing = editor && !editor.hidden;
      try {
        if (id !== undefined) writeProgress(snapshotPrefix + id, JSON.stringify(captureStatement()));
      } catch {
        dismiss.textContent = "Could not dismiss. Try again.";
        return;
      }
      dismiss.textContent = "Dismiss";
      updateStatementNotice(editing ? preview : viewer);
      (editing ? input : view).focus();
    });

    function refreshLink() {
      saved = readSolution(ids);
      toggle.textContent = saved ? "Edit solution" : "Write solution";
      toggle.classList.toggle("solution-written", Boolean(saved));
      view.hidden = !saved || (editor && !editor.hidden);
      if (!saved) hideViewer();
    }

    function hideViewer() {
      viewRevision++;
      viewer.hidden = true;
      viewer.replaceChildren();
      change.hidden = true;
      view.textContent = "View solution";
    }

    function showViewer() {
      const version = ++viewRevision;
      const {fragment, math} = renderMarkdown(saved);
      viewer.replaceChildren(fragment);
      viewer.hidden = false;
      view.textContent = "Hide solution";
      updateStatementNotice(viewer);
      if (math.length) typesetSolution(math, () => viewRevision === version).catch(() => {});
    }

    function grow() {
      if (CSS.supports("field-sizing", "content")) return;
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
    }

    function updatePreview() {
      const version = ++revision;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const {fragment, math} = renderMarkdown(input.value);
        preview.replaceChildren(fragment);
        if (math.length) {
          typesetSolution(math, () => revision === version).catch(() => {});
        }
      }, 250);
    }

    function showNote(required) {
      note.hidden = !required;
      if (required) input.setAttribute("aria-describedby", note.id);
      else input.removeAttribute("aria-describedby");
    }

    function save() {
      try {
        saveSolution(ids, input.value, input.value.trim() ? captureStatement() : null);
        dirty = false;
        status.textContent = input.value.trim() ? "Saved" : "";
        if (input.value.trim()) showNote(false);
        refreshLink();
        updateStatementNotice(preview);
        refreshFeedback?.();
      } catch {
        dirty = true;
        status.textContent = "Could not save in this browser.";
      }
      refreshShare?.();
    }

    function close() {
      if (dirty) {
        save();
        if (dirty) return;
      }
      clearTimeout(timer);
      revision++;
      editor.hidden = true;
      actions.hidden = true;
      status.textContent = "";
      preview.replaceChildren();
      change.hidden = true;
      toggle.hidden = false;
      refreshLink();
      toggle.focus();
    }

    function open(required = false) {
      if (!editor) {
        editor = make("div", "solution-editor");
        editor.hidden = true;
        note = make("p", "solution-note", "Write a solution before marking this problem done.");
        note.id = `solution-note-${problem.id}`;
        input = document.createElement("textarea");
        input.rows = 3;
        input.setAttribute("aria-label", `Solution for ${label} (Markdown and TeX)`);
        input.placeholder = "Markdown and TeX";
        preview = make("div", "solution-preview mathjax_ignore");
        editor.append(note, input, preview);
        if (shared) viewer.after(editor);
        else area.append(editor);
        input.addEventListener("input", () => {
          grow();
          save();
          updatePreview();
        });
        done.addEventListener("click", close);
        editor.addEventListener("keydown", event => {
          if (event.key !== "Escape" || event.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          close();
        });
      }
      if (editor.hidden) {
        refreshLink();
        input.value = saved;
        status.textContent = saved ? "Saved" : "";
        hideViewer();
        editor.hidden = false;
        actions.hidden = false;
        toggle.hidden = true;
        view.hidden = true;
        grow();
        updatePreview();
        updateStatementNotice(preview);
      }
      showNote(required);
      input.focus();
    }

    toggle.addEventListener("click", () => open());
    view.addEventListener("click", () => (viewer.hidden ? showViewer() : hideViewer()));
    refreshLink();
    refreshShare?.();
    solutionEditors.push(() => {
      const previous = saved;
      refreshLink();
      if (!viewer.hidden) {
        if (previous !== saved) showViewer();
        else updateStatementNotice(viewer);
      }
      if (!dirty && editor && !editor.hidden && previous !== saved) {
        input.value = saved;
        status.textContent = saved ? "Saved" : "";
        if (saved) showNote(false);
        grow();
        updatePreview();
      }
      if (editor && !editor.hidden) updateStatementNotice(preview);
      refreshShare?.();
    });
    feedbackProblems.push({
      problem, ids, area, viewer,
      revealSolution() {
        if (saved && viewer.hidden && (!editor || editor.hidden)) showViewer();
      },
    });
    return open;
  }

  function render() {
    const done = readDone();
    const isDone = ids => ids.some(id => done.has(id));
    renderers.forEach(update => update(isDone));
  }

  function addCount(container, problems, reviews, onIndex) {
    const count = document.createElement("span");
    count.className = "progress-count";
    count.setAttribute("role", "img");
    count.hidden = true;
    if (onIndex) container.after(count);
    else container.append(count);

    return isDone => {
      const total = problems.length;
      const done = problems.filter(isDone).length;
      const ordinaryComplete = done > 0 && done === total;
      const reviewsDone = reviews.filter(isDone).length;
      const reviewsPending = reviewsDone < reviews.length;
      const reviewStatus = reviews.length && (ordinaryComplete || reviewsDone > 0)
        ? `${reviewName} ${reviewsDone} of ${reviews.length}` : "";
      count.hidden = done === 0 && (onIndex || reviewsDone === 0);
      count.textContent = onIndex ? `${done}/${total}`
        : `${done} of ${total} done${reviewStatus ? " · " + reviewStatus : ""}`;
      const problemName = total === 1 ? "problem" : "problems";
      count.setAttribute("aria-label", `${done} of ${total} ${problemName} done${reviewStatus ? "; " + reviewStatus : ""}`);
      count.classList.toggle("progress-review-pending", onIndex && ordinaryComplete && reviewsPending);
      count.classList.toggle("progress-complete", onIndex && ordinaryComplete && !reviewsPending);
    };
  }

  const indexReviews = JSON.parse(document.querySelector('meta[name="tex-site:review-problems"]')?.content ?? "[]");
  const reviewLabels = new Set(indexReviews.map(([label]) => label));
  const reviewIds = new Set(indexReviews.flatMap(([, ids]) => ids));
  const problems = [];
  const reviews = [];
  for (const problem of document.querySelectorAll(`${problemSelector}[data-progress-ids]`)) {
    const ids = JSON.parse(problem.dataset.progressIds);
    const heading = problem.querySelector(":scope > p:first-of-type > strong:first-child");
    if (!heading) continue;
    if (problem.hasAttribute("data-progress-review")) {
      reviews.push(ids);
      ids.forEach(id => reviewIds.add(id));
    } else {
      problems.push(ids);
    }
    const editSolution = addSolutionEditor(problem, ids, heading);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "progress-toggle";
    // Keep the accessible name steady when aria-pressed changes.
    button.setAttribute("aria-label", `Mark ${heading.textContent} as done`);
    heading.classList.add("progress-heading");
    heading.prepend(button);

    renderers.push(isDone => {
      const pressed = isDone(ids);
      button.setAttribute("aria-pressed", pressed);
      button.title = pressed ? "Mark as not done" : "Mark as done";
    });

    // The heading ("Problem 1.1.1") is a larger target for the same toggle,
    // which matters on phones.  Selecting text in it does not toggle.
    heading.addEventListener("click", event => {
      if (event.target.closest("button, a")) return;
      if (String(window.getSelection?.() || "")) return;
      button.click();
    });

    button.addEventListener("click", () => {
      try {
        if (ids.some(id => storage.getItem(prefix + id) !== null)) {
          ids.forEach(id => writeProgress(prefix + id, null));
        } else {
          if (storage.getItem(requireSolutionKey) === "1" && !readSolution(ids)) {
            editSolution(true);
            return;
          }
          writeProgress(prefix + ids[0], "1");
        }
      } catch {
        // Leave the button showing the saved state if storage is full.
      }
      render();
    });
  }

  const headerLine = document.querySelector("#title-block-header .date") || document.querySelector("h1.title");
  if (headerLine && (problems.length || reviews.length)) {
    renderers.push(addCount(headerLine, problems, reviews, false));
  }

  const sheetSelector = "a[data-sheet-progress]";
  const sheetCounts = new WeakMap();
  renderers.push(isDone => {
    for (const link of document.querySelectorAll(sheetSelector)) {
      if (!sheetCounts.has(link)) {
        const destinations = reviewLabels.size ? JSON.parse(link.dataset.sheetProblems ?? "[]") : [];
        const ordinary = [];
        const review = [];
        JSON.parse(link.dataset.sheetProgress).forEach((ids, i) => {
          const group = reviewLabels.has(destinations[i]?.[0]) ? review : ordinary;
          group.push(ids);
        });
        sheetCounts.set(link, addCount(link, ordinary, review, true));
      }
      sheetCounts.get(link)(isDone);
    }
  });
  const table = !isSheet && document.querySelector("#myTable");
  if (table) {
    // The default index paginates links after fetching listing.json.
    new MutationObserver(changes => {
      if (changes.some(change => [...change.addedNodes].some(node =>
        node.matches?.(sheetSelector) || node.querySelector?.(sheetSelector)))) render();
    }).observe(table, {childList: true, subtree: true});
  }
  // Prefer sheet links that introduce a list item or paragraph over inline references.
  function sheetLinkRank(link) {
    if (link.hash) return 0;
    if (!link.parentElement?.matches("li, p")) return 1;
    for (let node = link.previousSibling; node; node = node.previousSibling) {
      if (node.nodeType === Node.ELEMENT_NODE ||
          (node.nodeType === Node.TEXT_NODE && node.textContent.trim())) return 1;
    }
    return 2;
  }

  function collectionLinks(links) {
    const sheets = new Map();
    for (const link of links) {
      const previous = sheets.get(link.pathname);
      if (!previous || sheetLinkRank(link) > sheetLinkRank(previous)) sheets.set(link.pathname, link);
    }
    return links.filter(link => sheets.get(link.pathname) === link);
  }

  let sheetLinks = collectionLinks([...document.querySelectorAll(sheetSelector)]);
  document.addEventListener("tex-site-index-links", ({detail}) => { sheetLinks = collectionLinks(detail); });

  for (const node of document.querySelectorAll("[data-flowchart-progress]")) {
    const review = new Set(JSON.parse(node.dataset.flowchartReview ?? "[]"));
    const problems = JSON.parse(node.dataset.flowchartProgress)
      .filter((ids, i) => !review.has(i) && !ids.some(id => reviewIds.has(id)));
    const title = node.querySelector("title");
    const label = title.textContent;
    renderers.push(isDone => {
      const done = problems.filter(isDone).length;
      const total = problems.length;
      if (done) node.dataset.completion = done === total ? "done" : "partial";
      else delete node.dataset.completion;
      title.textContent = done ? `${label} (${done} of ${total} done)` : label;
    });
  }

  const template = !isSheet && options.indexPanel !== false && document.createElement("template");
  if (template) template.innerHTML = `
  <details class="progress-panel">
    <summary>Your progress…</summary>
    <p>Progress and solutions are saved in this browser.</p>
    <p><label><input type="checkbox" data-require-solution> Require a written solution before marking a problem done</label></p>
    <button type="button" data-export>Export progress</button>
    <button type="button" data-import>Import progress</button>
    <button type="button" data-export-solutions>Export solutions</button>
    <button type="button" data-clear>Clear</button>
    <input type="file" accept=".json,application/json" hidden>
    <p role="status"></p>
    <details id="ai-feedback" class="feedback-settings" hidden>
      <summary>AI feedback</summary>
      <div class="feedback-fields">
        <label>Provider
          <select data-feedback-provider></select>
        </label>
        <label>API key
          <input data-feedback-key type="password" autocomplete="off" spellcheck="false">
        </label>
        <label>Model
          <input data-feedback-model type="text" autocomplete="off" autocapitalize="none" spellcheck="false">
        </label>
      </div>
      <p><label><input type="checkbox" data-feedback-remember> Remember on this device</label></p>
      <button type="button" data-feedback-remove>Remove key</button>
      <span data-feedback-key-status role="status"></span>
      <p>Create a separate key for this site and set a low monthly spending limit with the provider.<br>
        Your key is sent only to the provider. Feedback requests also send your solution.</p>
    </details>
    <details class="progress-sync" hidden>
      <summary>Sync across devices</summary>
      <div data-sync-setup>
        <button type="button" data-sync-create>Create a sync code</button>
        <form data-sync-form>
          <label for="workbook-sync-code">Enter a code</label>
          <div>
            <input id="workbook-sync-code" name="code" type="text" maxlength="64"
                   autocomplete="off" autocapitalize="none" spellcheck="false" required>
            <button type="submit" name="submitCode">Connect</button>
          </div>
        </form>
      </div>
      <div data-sync-connected hidden>
        <div data-sync-code hidden>
          <p><code></code> <button type="button" data-sync-copy>Copy</button></p>
          <p>Enter the same code on your other devices. Anyone with the code can read and change your progress.</p>
        </div>
        <p>
          <button type="button" data-sync-reveal>Show sync code</button>
          <button type="button" data-sync-stop>Stop syncing on this device</button>
          <button type="button" data-sync-delete>Delete synced data</button>
        </p>
      </div>
      <p data-sync-status role="status"></p>
      <p><a href="#privacy">Privacy</a></p>
    </details>
  </details>`;
  const lastVisitKey = namespace + "last-visit";
  if (template) {
    const continuation = document.createElement("p");
    continuation.className = "reading-continue";
    continuation.hidden = true;
    const link = document.createElement("a");
    continuation.append("Continue: ", link);
    const title = document.querySelector("#content > h1.title, #title-block-header .title");
    if (title) title.after(continuation);
    else document.body.prepend(continuation);

    const update = () => {
      let visit;
      try {
        visit = JSON.parse(storage.getItem(lastVisitKey));
      } catch {
        visit = null;
      }
      const sheet = sheetLinks.find(chapter => chapter.pathname === visit?.path);
      continuation.hidden = !sheet;
      if (!sheet) return;
      link.href = sheet.href;
      link.hash = "";
      const chapter = sheet.textContent.trim().replace(/^(S?\d+)\.\s*/, "Chapter $1, ");
      link.textContent = chapter;
      if (visit.id && visit.label) {
        link.hash = encodeURIComponent(visit.id);
        link.textContent = `${chapter.split(",")[0]}, ${visit.label}`;
      }
    };
    update();
    document.addEventListener("tex-site-index-links", update);
    window.addEventListener("pageshow", update);
    window.addEventListener("storage", event => {
      if (event.storageArea === storage && (!event.key || event.key === lastVisitKey)) update();
    });
  }
  const panel = template ? template.content.firstElementChild.cloneNode(true) : null;
  if (!document.getElementById("privacy")) panel?.querySelector('a[href="#privacy"]').parentNode.remove();
  const required = panel?.querySelector("[data-require-solution]");
  function updateSetting() {
    if (required) required.checked = storage.getItem(requireSolutionKey) === "1";
  }

  if (panel) {
    const file = panel.querySelector('input[type="file"]');
    const status = panel.querySelector('[role="status"]');
    document.body.append(panel);

    let destinations, knownIds;
    function updateDestinations() {
      destinations = [];
      for (const sheet of sheetLinks) {
        if (!sheet.hasAttribute("data-sheet-problems")) continue;
        const ids = JSON.parse(sheet.dataset.sheetProgress);
        const title = sheet.textContent.trim();
        const number = title.match(/^S?\d+/)?.[0];
        const chapter = number ? 'Chapter ' + number : title;
        JSON.parse(sheet.dataset.sheetProblems).forEach(([anchor, label], i) => {
          const url = new URL(sheet.href);
          url.hash = encodeURIComponent(anchor);
          destinations.push({ids: ids[i], heading: `${chapter}, ${label}`, url: url.href});
        });
      }
      knownIds = new Set(destinations.flatMap(({ids}) => ids));
    }
    updateDestinations();
    document.addEventListener("tex-site-index-links", () => {
      updateDestinations();
      renderOrphans();
    });

    function download(name, type, contents) {
      const url = URL.createObjectURL(new Blob([contents + "\n"], {type}));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    updateSetting();
    window.addEventListener("pageshow", updateSetting);
    window.addEventListener("storage", event => {
      if (event.storageArea === storage && (!event.key || event.key === requireSolutionKey)) updateSetting();
    });
    required.addEventListener("change", () => {
      try {
        writeProgress(requireSolutionKey, required.checked ? "1" : null);
        status.textContent = "";
      } catch {
        updateSetting();
        status.textContent = "Could not save the setting in this browser.";
      }
    });

    panel.querySelector("[data-export]").addEventListener("click", () => {
      const solutions = [...readSolutions()].sort(([a], [b]) => a.localeCompare(b));
      const backup = {
        version: 1,
        done: [...readDone()].sort(),
        solutions: Object.fromEntries(solutions),
      };
      const snapshots = solutions.map(([id]) => [id, readSnapshot(id)]).filter(([, record]) => record);
      if (snapshots.length) backup.snapshots = Object.fromEntries(snapshots);
      const feedback = readRecords(feedbackPrefix, validFeedback);
      if (feedback.size) backup.feedback = Object.fromEntries(feedback);
      const shares = readRecords(sharedPrefix, validShare);
      if (shares.size) backup.shared = Object.fromEntries(shares);
      try {
        const replaced = JSON.parse(storage.getItem(syncBackupKey));
        if (Array.isArray(replaced) && replaced.length) backup.replacedEntries = replaced;
      } catch {
        // Still export active progress if the local history is malformed.
      }
      download(`${siteId}-progress.json`, "application/json", JSON.stringify(backup, null, 2));
    });

    function exportedFeedback(ids) {
      const record = readFeedback(ids);
      return record ? `\n\n**Feedback from ${record.model}, ${record.date.slice(0, 10)}**\n\n${record.text}` : "";
    }

    function exportedSolution(id, text, snapshot, feedbackIds = [id]) {
      const statement = snapshot && snapshot.statement + (snapshot.overflowHash === undefined ? "" : "\n…");
      const quote = statement ? statement.split("\n").map(line => "> " + line).join("\n") + "\n\n" : "";
      return quote + text + exportedFeedback(feedbackIds);
    }

    function savedHeading(id, snapshot) {
      if (!snapshot) return id;
      return [snapshot.title, snapshot.number && "Problem " + snapshot.number,
        snapshot.tag && "Tag " + snapshot.tag].filter(Boolean).join(" · ") || id;
    }

    const orphans = make("details", "progress-orphans");
    const orphanSummary = make("summary", "");
    const orphanList = make("div", "");
    orphans.hidden = true;
    orphans.append(orphanSummary, orphanList);
    status.before(orphans);

    function renderOrphans() {
      const other = [...readSolutions()].filter(([id]) => !knownIds.has(id));
      orphans.hidden = !other.length;
      if (!other.length) orphans.open = false;
      orphanSummary.textContent = other.length === 1
        ? "1 solution for a problem no longer in the collection"
        : `${other.length} solutions for problems no longer in the collection`;
      orphanList.replaceChildren();
      if (!orphans.open) return;
      for (const [id, text] of other) {
        const snapshot = readSnapshot(id);
        const heading = savedHeading(id, snapshot);
        const item = make("article", "progress-orphan");
        item.append(make("h3", "", heading));
        if (snapshot?.statement) {
          const statement = make("div", "solution-statement mathjax_ignore");
          item.append(statement);
          showStatement(statement, snapshot);
        }
        const solution = make("div", "solution-preview mathjax_ignore");
        const {fragment, math} = renderMarkdown(text);
        solution.append(fragment);
        item.append(solution);
        if (math.length) typesetSolution(math, () => solution.isConnected).catch(() => {});
        const actions = make("div", "");
        const exportButton = solutionLink("Export");
        exportButton.addEventListener("click", () => {
          const body = exportedSolution(id, text, snapshot);
          download(`${siteId}-solution.md`, "text/markdown", `## ${heading}\n\n${body}`);
        });
        const deleteButton = solutionLink("Delete");
        deleteButton.addEventListener("click", () => {
          if (!window.confirm("Delete this saved solution and its statement snapshot and feedback?")) return;
          saveSolution([id], "");
          if (storage.getItem(feedbackPrefix + id) !== null) writeProgress(feedbackPrefix + id, null);
          if (storage.getItem(sharedPrefix + id) !== null) writeProgress(sharedPrefix + id, null);
          renderOrphans();
          (orphans.hidden ? panel.querySelector("summary") : orphanSummary).focus();
        });
        actions.append(exportButton, deleteButton);
        item.append(actions);
        orphanList.append(item);
      }
    }
    orphans.addEventListener("toggle", renderOrphans);
    renderers.push(renderOrphans);

    panel.querySelector("[data-export-solutions]").addEventListener("click", () => {
      const sections = [];
      for (const {ids, heading, url} of destinations) {
        const id = solutionId(ids);
        if (id === undefined) continue;
        const snapshot = readSnapshot(id);
        const context = snapshot ? savedHeading(id, snapshot) + "\n\n" : "";
        const body = exportedSolution(id, readSolution([id]), snapshot, ids);
        sections.push(`## [${heading}](<${url}>)\n\n${context}${body}`);
      }
      const other = [...readSolutions()].filter(([id]) => !knownIds.has(id));
      if (other.length) {
        sections.push("## Other saved solutions",
          ...other.map(([id, text]) => {
            const snapshot = readSnapshot(id);
            return `### ${savedHeading(id, snapshot)}\n\n${exportedSolution(id, text, snapshot)}`;
          }));
      }
      if (sections.length) {
        status.textContent = "";
        download(`${siteId}-solutions.md`, "text/markdown", sections.join("\n\n"));
      } else {
        status.textContent = "No saved solutions.";
      }
    });

    panel.querySelector("[data-import]").addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
      const selected = file.files[0];
      if (!selected) return;
      file.value = "";
      let backup;
      try {
        backup = JSON.parse(await selected.text());
        const validMap = (map, valid) => map === undefined || (map && typeof map === "object" &&
          !Array.isArray(map) && Object.entries(map).every(([id, value]) => id && valid(value)));
        if (backup?.version !== 1 || !Array.isArray(backup.done) ||
            !backup.done.every(id => typeof id === "string" && id.length > 0) ||
            !validMap(backup.solutions, text => typeof text === "string" && text.trim()) ||
            !validMap(backup.snapshots, validSnapshot) || !validMap(backup.feedback, validFeedback) ||
            !validMap(backup.shared, validShare)) {
          throw new Error("Invalid progress backup");
        }
      } catch {
        status.textContent = "Could not read this progress file.";
        return;
      }
      try {
        backup.done.forEach(id => writeProgress(prefix + id, "1"));
        const solutions = new Map(Object.entries(backup.solutions ?? {}));
        const snapshots = new Map(Object.entries(backup.snapshots ?? {}));
        for (const {ids} of destinations) {
          const id = ids.find(id => solutions.has(id));
          if (id) saveSolution(ids, solutions.get(id), snapshots.get(id));
        }
        for (const [id, text] of solutions) {
          if (!knownIds.has(id)) saveSolution([id], text, snapshots.get(id));
        }
        function restoreRecords(map, save) {
          if (!map) return;
          const records = new Map(Object.entries(map));
          for (const {ids} of destinations) {
            const id = ids.find(id => records.has(id));
            if (id) save(ids, records.get(id));
          }
          for (const [id, record] of records) {
            if (!knownIds.has(id)) save([id], record);
          }
        }
        restoreRecords(backup.feedback, saveFeedback);
        restoreRecords(backup.shared, (ids, {date, hash}) => saveRecord(ids, sharedPrefix, {date, hash}));
        let imported = "Progress imported.";
        if (Array.isArray(backup.replacedEntries) && backup.replacedEntries.length) {
          try {
            const {importReplaced} = await import("./sync.js");
            importReplaced(storage, syncBackupKey, isProgressKey, backup.replacedEntries);
          } catch {
            imported = "Progress imported, but replacement history could not be saved.";
          }
        }
        status.textContent = imported;
      } catch {
        status.textContent = "Browser storage is full. Some progress or solutions may not have been imported.";
      }
      render();
    });

    panel.querySelector("[data-clear]").addEventListener("click", () => {
      if (!window.confirm(`Clear all saved progress for ${siteTitle}?`)) return;
      const solutions = readSolutions();
      const feedback = readRecords(feedbackPrefix, validFeedback);
      const shares = readRecords(sharedPrefix, validShare);
      const clearSolutions = (solutions.size || feedback.size || shares.size) && window.confirm(shares.size
        ? "Also clear all saved solutions, feedback and sharing dates?  Public posts will remain on GitHub."
        : "Also clear all saved solutions and feedback?");
      readDone().forEach(id => writeProgress(prefix + id, null));
      if (clearSolutions) {
        for (const id of solutions.keys()) saveSolution([id], "");
        for (const id of feedback.keys()) writeProgress(feedbackPrefix + id, null);
        for (const id of shares.keys()) writeProgress(sharedPrefix + id, null);
      }
      status.textContent = clearSolutions ? "Progress and solutions cleared." : "Progress cleared.";
      render();
    });
  }

  window.addEventListener("storage", event => {
    if (event.storageArea !== storage) return;
    const solutionChanged = !event.key || event.key.startsWith(solutionPrefix) || event.key.startsWith(snapshotPrefix);
    if (solutionChanged || event.key.startsWith(prefix)) render();
    if (solutionChanged || event.key.startsWith(sharedPrefix)) solutionEditors.forEach(update => update());
    refreshFeedback?.();
  });
  window.addEventListener("pageshow", render);
  window.addEventListener("pageshow", () => {
    solutionEditors.forEach(update => update());
    refreshFeedback?.();
  });
  render();

  if (options.feedback?.providers?.length &&
      (panel || (feedbackProblems.length && document.querySelector('link[rel="alternate"][type="text/plain"]')))) {
    import("./feedback.js").then(({startFeedback}) => {
      refreshFeedback = startFeedback({
        namespace, siteTitle, options: options.feedback, panel, problems: feedbackProblems,
        make, solutionLink, renderMarkdown, typesetSolution,
        readSolution, readFeedback, saveFeedback,
      });
    }).catch(() => {});
  }

  if (endpoint && globalThis.crypto?.subtle) {
    import("./sync.js").then(({startSync}) => {
      scheduleSync = startSync({
        namespace, endpoint, storage, isProgressKey, stampPrefix, backupKey: syncBackupKey,
        optionalPrefixes: {feedback: feedbackPrefix, snapshots: snapshotPrefix, shared: sharedPrefix}, panel,
        refresh() {
          render();
          updateSetting();
          solutionEditors.forEach(update => update());
          refreshFeedback?.();
        },
      });
    }).catch(() => {});
  }
})();

// The converter emits problems and section headings as siblings of the title.
(() => {
  "use strict";

  const header = document.querySelector("#title-block-header");
  if (!header || !isSheet) return;

  const modeKey = namespace + "reading-mode";
  const cardKey = namespace + "reading-card:" + location.pathname;
  const positionKey = namespace + "reading-position:" + location.pathname;
  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // The reading mode also works without browser storage.
    }
  }

  function recordVisit(problem) {
    const heading = problem?.querySelector(":scope > p:first-of-type > strong:first-child");
    save(namespace + "last-visit", JSON.stringify({
      path: location.pathname, id: problem?.id, label: heading?.textContent,
    }));
  }

  const hintsEnabled = options.hints !== false &&
    !document.querySelector('meta[name="tex-site:exercises-no-hints"]');
  if (hintsEnabled) {
    for (const [problem, entries] of collectHints(hintElements())) addHintTool(problem, entries);
  }

  if (options.readingCards === false ||
      document.querySelector('meta[name="tex-site:exercises-no-reading-cards"]')) {
    const recordPageVisit = () => recordVisit(targetFor(location.hash)?.closest(problemSelector));
    recordPageVisit();
    window.addEventListener("pageshow", recordPageVisit);
    window.addEventListener("hashchange", recordPageVisit);
    return;
  }
  if (!document.querySelector(`body > ${problemSelector}`)) {
    recordVisit();
    window.addEventListener("pageshow", () => recordVisit());
    return;
  }

  function make(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function button(className, text, label) {
    const control = make("button", className, text);
    control.type = "button";
    if (label) control.setAttribute("aria-label", label);
    return control;
  }

  const toggle = button("reading-toggle", "One at a time");
  const position = make("span", "reading-position");
  position.hidden = true;
  const previous = button("reading-step", "‹", "Previous card");
  const next = button("reading-step", "›", "Next card");
  const counter = button("reading-counter");
  counter.setAttribute("aria-expanded", "false");
  const back = button("reading-back");
  back.hidden = true;
  const list = make("ul", "reading-card-list");
  list.id = "reading-card-list";
  list.hidden = true;
  list.setAttribute("aria-label", "Choose a card");
  counter.setAttribute("aria-controls", list.id);
  position.append(previous, counter, next, back);
  (header.querySelector(".date") || header.querySelector(".title")).append(toggle, position);
  header.append(list);

  let deck, cards, hiddenHints, restoreNodes, restoreHints;
  let current = -1;
  let pageTop = 0;
  let savedCard = read(cardKey);
  let returnLabel = null;
  let entryId;
  let entrySequence = 0;
  let saveTimer;
  const positions = new Map();

  function setReturn(label) {
    returnLabel = label;
    back.hidden = !label;
    back.textContent = label ? `← ${label}` : "";
  }

  function closeList(restoreFocus = false) {
    if (list.hidden) return;
    list.hidden = true;
    counter.setAttribute("aria-expanded", "false");
    if (restoreFocus) counter.focus({preventScroll: true});
  }

  function snapshot() {
    const {key, slide} = cards[current];
    return {
      id: entryId, key, top: slide.scrollTop, back: returnLabel,
      open: [...slide.querySelectorAll("details")].map(details => details.open),
    };
  }

  function newEntry() {
    entryId = `${performance.timeOrigin}:${++entrySequence}`;
  }

  function remember(url = location.href, push = false) {
    clearTimeout(saveTimer);
    const state = snapshot();
    positions.set(entryId, state);
    if (push) history.pushState({readingCard: state}, "", url);
    else if (location.href !== new URL(url, location.href).href ||
             JSON.stringify(history.state?.readingCard) !== JSON.stringify(state)) {
      history.replaceState({...history.state, readingCard: state}, "", url);
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => remember(), 350);
  }

  function targetFor(hash) {
    if (!hash) return null;
    try {
      return document.getElementById(decodeURIComponent(hash.slice(1)));
    } catch {
      return null;
    }
  }

  function disclosure(label) {
    const details = make("details", "reading-disclosure");
    details.append(make("summary", "reading-summary", label));
    return details;
  }

  function collectHints(elements) {
    const hints = new Map();
    for (const element of elements) {
      if (element.matches("dl")) {
        for (const term of element.querySelectorAll(":scope > dt")) {
          const problem = targetFor(term.querySelector('a[href^="#"]')?.hash);
          if (!problem?.matches(problemSelector)) continue;
          for (let entry = term.nextElementSibling; entry?.matches("dd"); entry = entry.nextElementSibling) {
            if (!hints.has(problem)) hints.set(problem, []);
            hints.get(problem).push(entry);
          }
        }
      }
    }
    return hints;
  }

  // A problem's hint opens inside its box, in either view.  The text is
  // copied from the Hints section when first shown, so that section stays
  // whole for print and for links to it.
  function hintElements() {
    const elements = [];
    let inHints = false;
    for (let node = header.nextSibling; node && !node.matches?.("script"); node = node.nextSibling) {
      if (node.id === "hints") inHints = true;
      else if (node.matches?.("h1, .footnotes, [role='doc-endnotes']")) inHints = false;
      if (inHints && node.nodeType === Node.ELEMENT_NODE) elements.push(node);
    }
    return elements;
  }

  function addHintTool(problem, entries) {
    const area = problem.querySelector(":scope > .problem-solution");
    if (!area) return;
    const panel = make("details", "problem-hint");
    panel.id = `hint-${problem.id}`;
    panel.append(make("summary", "", "Hint"));
    const body = make("div", "problem-hint-body");
    panel.append(body);
    const control = button("solution-link problem-hint-link");
    control.setAttribute("aria-controls", panel.id);
    area.prepend(control);
    // Below the row of links, above the editor or solution that follows.
    const place = () => {
      const next = [...area.children].find(node => node !== panel && !node.matches("button, span"));
      if (next) next.before(panel);
      else area.append(panel);
    };
    place();
    // The feedback links may be added or moved after the panel.
    new MutationObserver(() => {
      if (panel.open && panel.nextElementSibling?.matches("button, span")) place();
    }).observe(area, {childList: true});
    const sync = () => {
      control.textContent = panel.open ? "Hide hint" : "Hint";
      control.setAttribute("aria-expanded", String(panel.open));
    };
    const fill = () => {
      if (body.hasChildNodes()) return;
      for (const entry of entries) {
        const part = document.createElement("div");
        part.append(...(entry.matches("dd") ? [...entry.childNodes] : [entry]).map(node => node.cloneNode(true)));
        body.append(part);
      }
      body.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
      if (/\\[(\[]/.test(body.textContent)) window.MathJax?.typesetPromise?.([body]).catch(() => {});
    };
    panel.addEventListener("toggle", () => {
      if (panel.open) {
        place();
        fill();
      }
      sync();
    });
    control.addEventListener("click", () => { panel.open = !panel.open; });
    sync();
  }

  function activate(index) {
    if (index === current) return;
    const oldSlide = cards[current]?.slide;
    const focused = oldSlide?.contains(document.activeElement);
    if (oldSlide) oldSlide.inert = true;
    current = index;
    const {slide, key, problem} = cards[current];
    slide.inert = false;
    if (focused) slide.focus({preventScroll: true});
    counter.textContent = `${current + 1} / ${cards.length}`;
    counter.setAttribute("aria-label", `Card ${current + 1} of ${cards.length}. Choose a card`);
    previous.disabled = current === 0;
    next.disabled = current === cards.length - 1;
    savedCard = key;
    save(cardKey, key);
    recordVisit(problem);
  }

  function show(index, target, focus = false) {
    const {slide} = cards[index];
    deck.scrollLeft = index * deck.clientWidth;
    activate(index);
    if (target) {
      for (let node = target; node && node !== slide; node = node.parentElement) {
        if (node.matches("details")) node.open = true;
      }
      slide.scrollTop += target.getBoundingClientRect().top - slide.getBoundingClientRect().top - 16;
    }
    if (focus) slide.focus({preventScroll: true});
  }

  function cardFor(target) {
    return cards.findIndex(({slide}) => slide.contains(target));
  }

  function restorePosition(state, revealHash = true) {
    const index = cards.findIndex(({key}) => key === state?.key);
    setReturn(state?.back ?? null);
    if (index >= 0) {
      entryId = state.id;
      show(index);
      const {slide} = cards[index];
      slide.querySelectorAll("details").forEach((details, i) => { details.open = !!state.open[i]; });
      slide.scrollTop = state.top;
      return;
    }
    newEntry();
    const target = revealHash && (returningProblem ? document.getElementById(returningProblem) : targetFor(location.hash));
    const linked = target ? cardFor(target) : -1;
    const remembered = cards.findIndex(({key}) => key === savedCard);
    show(linked >= 0 ? linked : Math.max(0, remembered), linked >= 0 ? target : null);
  }

  function pageTo(index, moveDeck = true) {
    if (!cards[index] || index === current) return;
    closeList();
    setReturn(null);
    if (moveDeck) show(index);
    else activate(index);
    // The current card replaces any fragment left by a link.
    remember(location.pathname + location.search);
  }

  counter.addEventListener("click", () => {
    if (!list.hidden) {
      closeList(true);
      return;
    }
    let lastSection;
    const items = cards.map(({problem, label, section}, index) => {
      const item = document.createElement("li");
      if (section && section !== lastSection) item.append(make("div", "reading-list-section", section));
      lastSection = section;
      const row = button("reading-list-card", label);
      if (problem?.querySelector('.progress-toggle[aria-pressed="true"]')) {
        const check = make("span", "reading-list-done", "✓");
        check.setAttribute("aria-hidden", "true");
        row.append(check);
        row.setAttribute("aria-label", `${label}, done`);
      }
      if (index === current) row.setAttribute("aria-current", "true");
      row.addEventListener("click", () => {
        closeList(true);
        pageTo(index);
      });
      item.append(row);
      return item;
    });
    list.replaceChildren(...items);
    list.hidden = false;
    counter.setAttribute("aria-expanded", "true");
    const active = list.querySelector('[aria-current="true"]');
    active.focus({preventScroll: true});
    active.scrollIntoView({block: "nearest"});
  });

  previous.addEventListener("click", () => pageTo(current - 1));
  next.addEventListener("click", () => pageTo(current + 1));
  back.addEventListener("click", () => {
    remember();
    history.back();
  });
  document.addEventListener("pointerdown", event => {
    if (!position.contains(event.target) && !list.contains(event.target)) closeList();
  });

  // Moving an iframe with insertBefore reloads it and loses an unposted
  // draft.  Atomic moves require both parents to be connected.
  function moveNode(parent, node, before = null) {
    if (shared && parent.moveBefore && node.querySelector?.(".shared-solutions iframe")) {
      parent.moveBefore(node, before);
    } else {
      parent.insertBefore(node, before);
    }
  }

  function wouldReloadThreads() {
    return shared && !document.body.moveBefore && document.querySelector(".shared-solutions iframe");
  }

  function confirmModeChange() {
    return !wouldReloadThreads() ||
      window.confirm("Switching reading modes will reload shared solutions and discard unposted drafts.  Continue?");
  }

  function enter(state, revealHash = true) {
    const groups = [];
    const hintNodes = [];
    const nodes = [];
    let group = [], inHints = false;
    // Keep the original sibling order, including whitespace, for the full page.
    for (let node = header.nextSibling; node && !node.matches?.("script"); node = node.nextSibling) {
      if (node.classList?.contains("feedback-batch")) continue;
      nodes.push(node);
      if (hintsEnabled && node.id === "hints") inHints = true;
      else if (node.matches?.("h1, .footnotes, [role='doc-endnotes']")) inHints = false;

      if (inHints) {
        hintNodes.push(node);
        continue;
      }
      group.push(node);
      if (node.matches?.(problemSelector)) {
        groups.push({nodes: group, problem: node});
        group = [];
      }
    }
    if (group.some(node => node.nodeType === Node.ELEMENT_NODE ||
                          (node.nodeType === Node.TEXT_NODE && node.textContent.trim()))) {
      groups.push({nodes: group});
    }

    const hints = collectHints(hintNodes.filter(node => node.nodeType === Node.ELEMENT_NODE));
    restoreNodes = nodes;
    restoreHints = [];
    pageTop = window.scrollY;
    deck = make("main", "reading-deck");
    deck.setAttribute("aria-label", "Sheet cards");
    hiddenHints = document.createElement("div");
    hiddenHints.hidden = true;
    nodes[0].before(deck, hiddenHints);
    hiddenHints.append(...hintNodes);

    let section = "";
    cards = groups.map(({nodes, problem}, index) => {
      const slide = make("div", "reading-card");
      slide.setAttribute("role", "group");
      slide.setAttribute("aria-label", `Card ${index + 1} of ${groups.length}`);
      slide.tabIndex = 0;
      slide.inert = true;
      const content = make("div", "reading-card-content");
      slide.append(content);
      deck.append(slide);
      for (const node of nodes) {
        if (node.matches?.("h1, h2, h3, h4, h5, h6")) {
          const heading = node.cloneNode(true);
          heading.querySelector(".stable-tag")?.remove();
          section = heading.textContent.replace(/\\[()]/g, "").trim();
        }
        if (node.id === "TOC") {
          const contents = disclosure("Contents");
          contents.append(node);
          content.append(contents);
        } else {
          moveNode(content, node);
        }
      }
      const label = problem?.querySelector(":scope > p:first-of-type > strong:first-child")?.textContent.trim();
      return {slide, problem, key: problem ? problem.id || String(index) : "trailing",
        label: label || "End of sheet", section};
    });

    document.body.setAttribute("data-reading-cards", "");
    toggle.textContent = "Full page";
    position.hidden = false;
    deck.addEventListener("scroll", ({currentTarget}) => {
      if (currentTarget !== deck) return;
      const index = Math.round(deck.scrollLeft / deck.clientWidth);
      pageTo(index, false);
    }, {passive: true});
    deck.addEventListener("scroll", event => {
      if (event.currentTarget === deck && event.target === cards[current]?.slide) scheduleSave();
    }, {capture: true, passive: true});
    deck.addEventListener("toggle", event => {
      if (event.currentTarget === deck && cards[current]?.slide.contains(event.target)) scheduleSave();
    }, true);
    restorePosition(state, revealHash);
    labelFocus();
  }

  function leave() {
    clearTimeout(saveTimer);
    closeList();
    restoreHints.forEach(restore => restore());
    for (const node of restoreNodes) moveNode(deck.parentNode, node, deck);
    deck.remove();
    hiddenHints.remove();
    deck = cards = hiddenHints = restoreNodes = restoreHints = null;
    current = -1;
    document.body.removeAttribute("data-reading-cards");
    toggle.textContent = "One at a time";
    position.hidden = true;
  }

  // A problem's corner control opens it alone; in a card, the same
  // control returns to the full page with the problem where it was.
  const focusLabels = [["Show this problem alone", "One at a time, from here"],
                       ["Show the full page from this problem", "Full page, from here"]];
  function glyph(d, className) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", className);
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  }
  function labelFocus() {
    const [label, title] = focusLabels[deck ? 1 : 0];
    for (const control of document.querySelectorAll(".item-focus")) {
      control.setAttribute("aria-label", label);
      control.title = title;
    }
  }

  function exitCards(anchor) {
    // Keep the problem where it was on screen, or near the top if it
    // was scrolled out of view.
    let top;
    if (anchor) {
      const rect = anchor.getBoundingClientRect();
      top = rect.bottom > 40 && rect.top < innerHeight - 40 ? rect.top : 16;
    }
    setReturn(null);
    remember();
    leave();
    history.scrollRestoration = "auto";
    save(modeKey, "page");
    recordCurrentVisit();
    const target = targetFor(location.hash);
    if (anchor) {
      // Some browsers settle the restored layout a frame later.
      // Absolute, so that repeating it is harmless.
      const place = () => window.scrollTo(0, window.scrollY + anchor.getBoundingClientRect().top - top);
      place();
      requestAnimationFrame(() => {
        place();
        requestAnimationFrame(place);
      });
      setTimeout(place, 150);
    }
    else if (target) target.scrollIntoView();
    else window.scrollTo(0, pageTop);
    labelFocus();
  }

  for (const problem of document.querySelectorAll(`body > ${problemSelector}`)) {
    const tools = problem.querySelector(":scope > .item-tools");
    if (!tools) continue;
    const focus = button("item-tool item-focus");
    focus.append(
      glyph("M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10", "item-focus-in"),
      glyph("M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5", "item-focus-out"));
    focus.addEventListener("click", () => {
      if (!confirmModeChange()) return;
      if (deck) {
        exitCards(problem);
        return;
      }
      save(modeKey, "cards");
      startCards(null);
      const index = cardFor(problem);
      if (index < 0) return;
      show(index, problem);
      remember(location.pathname + location.search);
    });
    tools.append(focus);
  }
  labelFocus();

  toggle.addEventListener("click", () => {
    if (!confirmModeChange()) return;
    if (deck) {
      exitCards();
    } else {
      save(modeKey, "cards");
      startCards();
    }
  });

  document.addEventListener("click", event => {
    if (!deck || event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target.closest?.("a[href]");
    if (!link?.hash || (link.target && link.target !== "_self") || link.hasAttribute("download") ||
        link.origin !== location.origin || link.pathname !== location.pathname || link.search !== location.search) return;
    const target = targetFor(link.hash);
    const index = target ? cardFor(target) : -1;
    if (index < 0) return;
    event.preventDefault();
    remember();
    closeList();
    setReturn(cards[current].problem ? `Back to ${cards[current].label}` : "Back");
    newEntry();
    show(index, target, true);
    remember(link.hash, true);
  });
  window.addEventListener("popstate", event => {
    if (!deck) return;
    // The outgoing card is still visible here, even if scrolling had not settled.
    positions.set(entryId, snapshot());
    const state = event.state?.readingCard;
    restorePosition(positions.get(state?.id) ?? state);
    history.scrollRestoration = "manual";
    remember();
  });
  window.addEventListener("hashchange", () => {
    if (!deck) recordCurrentVisit();
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      closeList(true);
      return;
    }
    if (!deck || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.target.matches?.("input, textarea, select") || event.target.isContentEditable) return;
    const index = {ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: cards.length - 1}[event.key];
    if (index === undefined) return;
    event.preventDefault();
    pageTo(index);
    if (cards[index]) cards[index].slide.focus({preventScroll: true});
  });

  let printState;
  window.addEventListener("beforeprint", () => {
    if (!deck) return;
    // Without atomic moves, print the cards and original hints in place.
    if (wouldReloadThreads()) {
      hiddenHints.hidden = false;
      return;
    }
    printState = {
      position: snapshot(),
      open: [...deck.querySelectorAll("details")].map(details => details.open),
    };
    leave();
  });
  window.addEventListener("afterprint", () => {
    if (!printState) {
      if (hiddenHints) hiddenHints.hidden = true;
      return;
    }
    enter(printState.position, false);
    deck.querySelectorAll("details").forEach((details, index) => { details.open = printState.open[index]; });
    cards[current].slide.scrollTop = printState.position.top;
    printState = null;
  });

  function recordCurrentVisit() {
    const problem = deck ? cards[current]?.problem : targetFor(location.hash)?.closest(problemSelector);
    recordVisit(problem);
  }

  function startCards(state = history.state?.readingCard) {
    history.scrollRestoration = "manual";
    enter(state);
    remember();
  }

  if (read(modeKey) === "cards") {
    const state = history.state?.readingCard;
    let lastPosition;
    try {
      lastPosition = JSON.parse(sessionStorage.getItem(positionKey));
      sessionStorage.removeItem(positionKey);
    } catch {
      // History still holds the last saved position.
    }
    startCards(lastPosition?.id && lastPosition.id === state?.id ? lastPosition : state);
  }
  window.addEventListener("pagehide", () => {
    if (!deck) return;
    // A reload can copy history.state before pagehide runs.
    try {
      sessionStorage.setItem(positionKey, JSON.stringify(snapshot()));
    } catch {
      // History still holds the last saved position.
    }
    remember();
  });
  recordCurrentVisit();
  window.addEventListener("pageshow", recordCurrentVisit);
})();
})();
