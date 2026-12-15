const providers = {
  anthropic: {model: "claude-sonnet-5-5", url: "https://api.anthropic.com/v1/messages"},
  openai: {model: "gpt-6.2-sol", url: "https://api.openai.com/v1/chat/completions"},
};
const inlineMath = " Delimit it with $...$.";
const chatMath = " Use the delimiters that this chat renders, such as \\( ... \\) and \\[ ... \\].";
const chatRecall = " The pasted text does not render in this chat, so begin with two short typeset sections, without comment: the statement of the exercise, then the reader's solution as written. Then give the review; the word limit applies to the review only.";
const settingsAnchor = "ai-feedback";
const defaultInstruction = "Review the reader's solution. Say whether it is correct, identify the first substantive error or gap, and give a brief hint if helpful. Use standard LaTeX for mathematics.";

function readSettings(settingsPrefix, options) {
  const savedProvider = localStorage.getItem(settingsPrefix + "provider");
  const provider = options.providers.includes(savedProvider) ? savedProvider : options.providers[0];
  const keyName = settingsPrefix + "key:" + provider;
  const modelName = settingsPrefix + "model:" + provider;
  const remembered = localStorage.getItem(keyName);
  return {
    provider, keyName, modelName, remember: remembered !== null,
    key: sessionStorage.getItem(keyName) || remembered || "",
    model: localStorage.getItem(modelName) || options.models?.[provider] || providers[provider].model,
  };
}

function setupSettings(panel, settingsPrefix, providers, settings) {
  const section = panel.querySelector("#" + settingsAnchor);
  const field = name => section.querySelector("[data-feedback-" + name + "]");
  section.hidden = false;
  const provider = field("provider");
  for (const name of providers) {
    provider.add(new Option(name === "openai" ? "OpenAI" : "Anthropic", name));
  }
  const key = field("key");
  const model = field("model");
  const remember = field("remember");
  const remove = field("remove");
  const status = field("key-status");

  function refresh() {
    const config = settings();
    provider.value = config.provider;
    key.value = config.key;
    model.value = config.model;
    remember.checked = config.remember;
    remove.disabled = !config.key;
  }

  function apply(action) {
    try {
      action();
      status.textContent = "";
    } catch {
      status.textContent = "Could not save settings in this browser.";
    }
  }

  function saveKey() {
    const {keyName} = settings();
    const value = key.value.trim();
    const target = remember.checked ? localStorage : sessionStorage;
    const other = remember.checked ? sessionStorage : localStorage;
    if (value) target.setItem(keyName, value);
    else target.removeItem(keyName);
    other.removeItem(keyName);
    remove.disabled = !value;
  }

  provider.addEventListener("change", () => apply(() => {
    localStorage.setItem(settingsPrefix + "provider", provider.value);
    refresh();
  }));
  key.addEventListener("input", () => apply(saveKey));
  remember.addEventListener("change", () => apply(saveKey));
  remove.addEventListener("click", () => apply(() => {
    key.value = "";
    remember.checked = false;
    saveKey();
    key.focus();
  }));
  model.addEventListener("input", () => apply(() => {
    const {modelName} = settings();
    if (model.value.trim()) localStorage.setItem(modelName, model.value.trim());
    else localStorage.removeItem(modelName);
  }));
  model.addEventListener("blur", () => { model.value = settings().model; });

  function reveal() {
    if (location.hash !== "#" + settingsAnchor) return;
    panel.open = section.open = true;
    section.scrollIntoView({block: "start"});
    key.focus({preventScroll: true});
  }
  window.addEventListener("hashchange", reveal);
  window.addEventListener("pageshow", refresh);
  window.addEventListener("storage", event => {
    if (!event.key || event.key.startsWith(settingsPrefix)) refresh();
  });
  refresh();
  reveal();
}

function referenceText(namespace) {
  const blocks = "div:is([data-tex-kind],.definition,.theorem,.proposition,.lemma,.problem,.remark)";
  const headings = "h1,h2,h3,h4,h5,h6";
  const entries = ".thebibliography > .bib-entry, .thebibliography > p, .csl-entry, [role='doc-biblioentry']";
  const footnotes = ".footnotes > ol > li, [role='doc-endnote'], [role='doc-footnote']";
  const pages = new Map();
  function destination(link, chapterLinks = false) {
    if (!link || link.closest(".reference-preview") ||
        (!link.hash && !chapterLinks && !link.closest(".used-in")) ||
        link.origin !== location.origin || link.hasAttribute("download")) return null;
    const page = new URL(link.href);
    const local = page.pathname === location.pathname && page.search === location.search;
    if (!local && (!/^https?:$/.test(page.protocol) || !/\.html$/i.test(page.pathname))) return null;
    let id;
    try {
      id = decodeURIComponent(page.hash.slice(1));
    } catch {
      return null;
    }
    page.hash = "";
    return {page: page.href, id, local};
  }

  function fetchPage(url) {
    if (!pages.has(url)) {
      pages.set(url, (async () => {
        const key = namespace + "reference-page:" + url;
        let html;
        try {
          html = sessionStorage.getItem(key);
        } catch {
          // The in-memory cache also works when storage is unavailable.
        }
        if (html == null) {
          const response = await fetch(url, {mode: "same-origin"});
          if (!response.ok) return null;
          html = await response.text();
          try {
            sessionStorage.setItem(key, html);
          } catch {
            // Keep the parsed page in memory if the tab's storage is full.
          }
        }
        return new DOMParser().parseFromString(html, "text/html");
      })().catch(() => null));
    }
    const pending = pages.get(url);
    pending.then(result => {
      if (!result && pages.get(url) === pending) pages.delete(url);
    });
    return pending;
  }

  function stripIds(root) {
    root.removeAttribute("id");
    root.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
  }

  function copyTarget(source, ref) {
    const chapter = source.querySelector('meta[name$="-chapter"]')?.content ??
      source.querySelector("#chap")?.getAttribute("data-tex-number");
    const chapterLink = (!ref.id || ref.id === "chap") && chapter != null;
    let target = chapterLink ? source.querySelector("#title-block-header") : source.getElementById(ref.id);
    const entry = target?.closest(entries + ", " + footnotes);
    if (entry) target = entry;
    // A display with several labels has empty anchors immediately before it.
    while (target?.matches("span[id]:empty:not([data-label])")) {
      target = target.nextElementSibling;
    }
    if (!target) return null;
    const section = target.matches(headings) && /^§\s*\w/.test(target.textContent);
    const block = target.matches(blocks);
    const equation = target.matches(".math.display");
    if (!chapterLink && !section && !block && !equation && !entry) return null;

    const content = document.createElement("div");
    content.className = "reference-preview-content";
    if (equation) content.classList.add("reference-preview-equation");
    if (!chapterLink) {
      const copy = target.cloneNode(true);
      if (block) copy.classList.add("reference-preview-block");
      if (section) copy.classList.add("reference-preview-heading");
      if (entry) {
        copy.classList.add("reference-preview-entry");
        copy.querySelectorAll(".footnote-back, [role='doc-backlink']").forEach(node => node.remove());
      }
      content.append(copy);
    }
    if (section || chapterLink) {
      for (let node = target.nextElementSibling; node && !node.matches(headings);
           node = node.nextElementSibling) {
        if (node.matches("p")) {
          content.append(node.cloneNode(true));
          break;
        }
      }
    }
    stripIds(content);
    content.querySelectorAll(".progress-toggle, .problem-solution, .problem-hint, .item-tools, .stable-tag, .used-in")
      .forEach(node => node.remove());
    content.querySelectorAll("a[href]").forEach(link => {
      link.href = new URL(link.getAttribute("href"), ref.page).href;
    });
    content.querySelectorAll("img[src]").forEach(image => {
      image.src = new URL(image.getAttribute("src"), ref.page).href;
    });
    if (!ref.local || chapterLink) {
      const context = document.createElement("div");
      context.className = "reference-preview-context";
      context.textContent = chapter && chapter !== source.title
        ? `Chapter ${chapter}, ${source.title}` : source.title;
      content.prepend(context);
    }
    return content;
  }

  // Read the same targets as hover previews before MathJax replaces their TeX.
  return async links => {
    const references = new Map();
    for (const link of links) {
      const ref = destination(link, true);
      if (ref) references.set(ref.page + "#" + ref.id, [ref, link.textContent.trim()]);
    }
    const statements = await Promise.all([...references.values()].map(async ([ref, label]) => {
      const source = await fetchPage(ref.page);
      if (!source) throw new Error("Could not load a linked statement.");
      const content = copyTarget(source, ref);
      if (!content) return null;
      const text = [...content.children].map(node => node.textContent.trim()).filter(Boolean).join("\n");
      return `${label || ref.id} [${ref.id || source.title}]\n${text}`;
    }));
    return statements.filter(Boolean);
  };

}

async function solutionHash(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

let sheetSource;
function loadSheetSource() {
  const alternate = document.querySelector('link[rel="alternate"][type="text/plain"]');
  sheetSource ??= fetch(alternate.href, {mode: "same-origin"}).then(async response => {
    if (!response.ok) throw new Error();
    return "\n" + (await response.text()).replace(/\r\n/g, "\n");
  }).catch(() => {
    sheetSource = null;
    throw new Error("Could not load the sheet source.");
  });
  return sheetSource;
}
// The sheet's own \newcommand lines, so that feedback using them still renders.
const sheetMacros = () => loadSheetSource()
  .then(source => (source.match(/^\\(?:re)?newcommand\*?\{?\\[A-Za-z]+\}?(?:\[\d\])?\{.*\}\s*$/gm) ?? []).join("\n"))
  .catch(() => "");
async function makePrompt(id, links, solution, preamble, instruction, readReferences) {
  loadSheetSource();
  const source = await sheetSource;
  const marker = `\n% End problem: ${id}\n`;
  const end = source.indexOf(marker);
  if (end < 0) throw new Error("Could not find the exercise in the sheet source.");
  const shared = `${preamble}\n\nSheet source\n${source.slice(0, end + marker.length).trimStart()}`;
  // Block boundaries let Anthropic look back for a cached earlier exercise.
  const prefix = shared.split(/(?<=\n% End problem: [^\n]+\n)/).filter(Boolean);
  const references = links.length ? await readReferences(links) : [];
  const cited = references.length ? "Linked statements\n\n" + references.join("\n\n") + "\n\n" : "";
  const suffix = `\n\n${cited}Reader's solution\n\n${solution}\n\n${instruction}`;
  return {prefix, suffix};
}

// A pasted prompt is read by a chat interface with its own math delimiters.
const forChat = text => !text.endsWith(inlineMath) ? text
  : text.slice(0, -inlineMath.length).replace("Do not restate the solution, do not praise", "Do not praise") + chatMath + chatRecall;

class FeedbackError extends Error {}

async function getFeedback(config, {prefix, suffix}, signal, onText) {
  const {key, provider, model} = config;
  const anthropic = provider === "anthropic";
  const headers = anthropic ? {
    "x-api-key": key, "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  } : {Authorization: "Bearer " + key};
  const body = anthropic ? {
    model, stream: true, max_tokens: 2048,
    messages: [{role: "user", content: [
      ...prefix.map((text, i) => i === prefix.length - 1
        ? {type: "text", text, cache_control: {type: "ephemeral"}}
        : {type: "text", text}),
      {type: "text", text: suffix},
    ]}],
  } : {
    model, stream: true, max_completion_tokens: 4096,
    messages: [{role: "user", content: prefix.join("") + suffix}],
  };
  let response;
  try {
    response = await fetch(providers[provider].url, {
      method: "POST", headers: {"Content-Type": "application/json", ...headers},
      body: JSON.stringify(body), signal, credentials: "omit", redirect: "error",
      cache: "no-store", referrerPolicy: "no-referrer",
    });
  } catch {
    signal.throwIfAborted();
    throw new FeedbackError("Could not reach the provider.");
  }
  if (response.status === 401 || response.status === 403) throw new FeedbackError("Check your API key and permissions.");
  if (response.status === 429) throw new FeedbackError("Provider rate limit reached. Try again later.");
  if (!response.ok) throw new FeedbackError("The provider could not complete the request. Check the model in settings.");
  if (!response.headers.get("Content-Type")?.includes("text/event-stream")) {
    const data = await response.json();
    return {
      model: data.model,
      text: anthropic ? data.content?.filter(block => block.type === "text").map(block => block.text).join("")
        : data.choices?.[0]?.message?.content,
    };
  }

  let text = "", responseModel, buffer = "", complete = false;
  const stream = response.body.pipeThrough(new TextDecoderStream());
  for await (const chunk of stream) {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trimEnd();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") {
        complete = true;
        continue;
      }
      const data = JSON.parse(payload);
      if (data.type === "error" || data.error) {
        throw new FeedbackError("The provider stopped the response. Try again later.");
      }
      if (data.type === "message_stop") complete = true;
      responseModel = data.model || data.message?.model || responseModel;
      const delta = anthropic
        ? (data.delta?.type === "text_delta" ? data.delta.text : data.content_block?.text)
        : data.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta) {
        text += delta;
        onText(text);
      }
    }
  }
  if (!complete) throw new FeedbackError("The response was interrupted. Try again.");
  return {text, model: responseModel};
}

export function startFeedback({
  namespace, siteTitle, options, panel, problems, make, solutionLink, renderMarkdown, typesetSolution,
  readSolution, readFeedback, saveFeedback,
}) {
  const settingsPrefix = namespace + "ai-settings:";
  const settings = () => readSettings(settingsPrefix, options);
  if (panel) setupSettings(panel, settingsPrefix, options.providers, settings);
  if (!problems.length) return;

  const preamble = options.preamble ?? `The reader is working through the exercises in ${siteTitle}.`;
  const instruction = (options.instruction ?? defaultInstruction) + inlineMath;
  const readReferences = referenceText(namespace);
  const buildPrompt = (id, links, solution) =>
    makePrompt(id, links, solution, preamble, instruction, readReferences);
  const header = document.querySelector("#title-block-header");
  const batchControls = make("div", "feedback-batch");
  const batchButton = solutionLink("");
  const cancel = solutionLink("Cancel");
  const batchStatus = make("span", "solution-status");
  batchStatus.setAttribute("role", "status");
  batchControls.append(batchButton, cancel, batchStatus);
  batchControls.hidden = true;
  // The sheet-wide request sits at the end: before the hints on the full page,
  // on the last card when the sheet is read one problem at a time.
  function placeBatch() {
    const cards = document.querySelectorAll(".reading-card-content");
    if (document.body.hasAttribute("data-reading-cards") && cards.length) {
      cards[cards.length - 1].append(batchControls);
      return;
    }
    let anchor = document.querySelector("#hints");
    if (!anchor) for (anchor = header.nextElementSibling; anchor && !anchor.matches("script"); anchor = anchor.nextElementSibling);
    if (anchor) anchor.before(batchControls);
    else header.parentNode.append(batchControls);
  }
  placeBatch();
  new MutationObserver(placeBatch).observe(document.body, {attributes: true, attributeFilter: ["data-reading-cards"]});
  let batch;
  let individualRequests = 0;

  const items = problems.map(({problem, ids, area, viewer, revealSolution}) => {
    const links = [...problem.querySelectorAll("a[href]")].filter(link =>
      !link.closest(".used-in, .stable-tag, .problem-solution, .problem-hint"));
    const toggle = solutionLink("Feedback");
    const menu = make("div", "feedback-menu");
    menu.id = "feedback-menu-" + problem.id;
    toggle.setAttribute("aria-controls", menu.id);
    toggle.setAttribute("aria-expanded", "false");
    menu.hidden = true;
    const request = solutionLink("Get feedback");
    const stored = solutionLink("Show feedback");
    const setup = make("a", "solution-link", "Add an API key…");
    setup.href = "index.html#" + settingsAnchor;
    const copy = solutionLink("Copy feedback prompt");
    const status = make("div", "solution-status");
    status.setAttribute("role", "status");
    const result = make("div", "feedback-result");
    const meta = make("div", "feedback-meta solution-status");
    const attribution = make("span", "");
    const stale = make("span", "", "Written for an earlier version");
    const renew = solutionLink("Refresh");
    const dismiss = solutionLink("Dismiss");
    const content = make("div", "solution-preview mathjax_ignore");
    meta.append(attribution, stale, renew, dismiss);
    result.append(meta, content);
    menu.append(request, setup, copy, stored);
    const firstPanel = area.querySelector(":scope > .shared-solutions") ?? viewer;
    firstPanel.before(toggle, menu);
    area.append(status, result);
    toggle.hidden = result.hidden = true;

    let solution, hash, digest, record, recordKey, dismissed, rendering, inFlight;
    let streamText = "";
    function showMenu(open) {
      menu.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
    }

    function update() {
      const text = readSolution(ids);
      if (solution !== text) {
        solution = text;
        digest = null;
        const pending = text && crypto?.subtle ? solutionHash(text).catch(() => null) : null;
        hash = pending;
        pending?.then(value => {
          if (hash !== pending) return;
          digest = value;
          draw();
        });
        if (!text) {
          inFlight?.abort();
          showMenu(false);
          status.textContent = "";
        }
      }
      const nextRecord = text && readFeedback(ids);
      const nextKey = nextRecord ? JSON.stringify(nextRecord) : "";
      if (nextKey !== recordKey) {
        // Stored feedback starts hidden when the page loads; "Show feedback" reveals it.
        if (recordKey === undefined) dismissed = nextKey;
        record = nextRecord;
        recordKey = nextKey;
      }
      draw();
    }

    function draw() {
      const hasKey = Boolean(settings().key);
      toggle.hidden = !solution;
      request.hidden = !hasKey || !crypto?.subtle;
      setup.hidden = hasKey;
      request.disabled = Boolean(inFlight || batch || individualRequests >= 4);
      renew.disabled = request.disabled;
      stored.hidden = !record || dismissed !== recordKey;
      result.hidden = !solution || (!streamText && (!record || dismissed === recordKey));
      if (result.hidden) return;
      if (streamText) {
        meta.hidden = true;
        if (rendering !== streamText) content.textContent = streamText;
        rendering = streamText;
        content.classList.add("feedback-stream");
        return;
      }
      meta.hidden = false;
      const outdated = Boolean(digest && digest !== record.hash);
      stale.hidden = !outdated;
      renew.hidden = !outdated || !hasKey;
      result.classList.toggle("feedback-stale", outdated);
      content.classList.remove("feedback-stream");
      if (rendering === recordKey) return;
      revealSolution();
      attribution.textContent = `Feedback from ${record.model}, ${new Date(record.date).toLocaleDateString()}`;
      const renderedKey = recordKey;
      rendering = renderedKey;
      const {fragment, math} = renderMarkdown(record.text);
      content.replaceChildren(fragment);
      if (math.length) sheetMacros().then(macros => typesetSolution(math, () => rendering === renderedKey, macros)).catch(() => {});
    }

    async function run(config, signal) {
      if (inFlight || !solution || signal.aborted) return false;
      const submitted = solution;
      const submittedHash = hash;
      inFlight = new AbortController();
      signal = AbortSignal.any([signal, inFlight.signal]);
      showMenu(false);
      status.textContent = "Getting feedback…";
      draw();
      try {
        const prompt = await buildPrompt(ids[0], links, submitted);
        const digest = await submittedHash;
        if (!digest) throw new FeedbackError("Could not verify the saved solution.");
        signal.throwIfAborted();
        const reply = await getFeedback(config, prompt, signal, text => {
          if (signal.aborted || !solution) return;
          streamText = text;
          revealSolution();
          draw();
        });
        signal.throwIfAborted();
        if (!reply.text?.trim()) throw new FeedbackError("The provider returned no feedback.");
        if (readSolution(ids)) {
          saveFeedback(ids, {text: reply.text.trim(), hash: digest, model: reply.model || config.model,
            date: new Date().toISOString()});
          dismissed = null;
        }
        status.textContent = "";
        return true;
      } catch (error) {
        status.textContent = signal.reason?.name === "TimeoutError" ? "The request timed out. Try again."
          : signal.aborted ? "" : error instanceof FeedbackError ? error.message
          : "Could not get feedback. Try again.";
        return false;
      } finally {
        streamText = "";
        inFlight = null;
        refresh();
      }
    }

    async function requestOne() {
      const config = settings();
      if (!config.key || batch || inFlight || individualRequests >= 4) return;
      individualRequests++;
      const pending = run(config, AbortSignal.timeout(120000));
      refresh();
      try {
        await pending;
      } finally {
        individualRequests--;
        refresh();
      }
    }

    toggle.addEventListener("click", () => showMenu(menu.hidden));
    menu.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      showMenu(false);
      toggle.focus();
    });
    request.addEventListener("click", requestOne);
    renew.addEventListener("click", requestOne);
    dismiss.addEventListener("click", () => {
      dismissed = recordKey;
      draw();
      toggle.focus();
    });
    stored.addEventListener("click", () => {
      dismissed = null;
      revealSolution();
      draw();
      showMenu(false);
      toggle.focus();
    });
    copy.addEventListener("click", async () => {
      const prompt = buildPrompt(ids[0], links, solution);
      try {
        if (globalThis.ClipboardItem && navigator.clipboard?.write) {
          const text = prompt.then(({prefix, suffix}) => new Blob([forChat(prefix.join("") + suffix)], {type: "text/plain"}));
          await navigator.clipboard.write([new ClipboardItem({"text/plain": text})]);
        } else {
          const {prefix, suffix} = await prompt;
          await navigator.clipboard.writeText(forChat(prefix.join("") + suffix));
        }
        status.textContent = "Copied";
        setTimeout(() => {
          if (status.textContent === "Copied") status.textContent = "";
        }, 2100);
      } catch {
        await prompt.catch(() => {});
        status.textContent = "Could not copy the feedback prompt.";
      }
    });
    return {
      update, run,
      async needsFeedback() {
        const current = hash;
        if (!solution || inFlight || !current) return false;
      const digest = await current;
      return Boolean(digest && hash === current && !inFlight && digest !== record?.hash);
      },
    };
  });

  let revision = 0;
  async function updateBatch() {
    const version = ++revision;
    const count = batch ? batch.remaining
      : settings().key ? (await Promise.all(items.map(item => item.needsFeedback()))).filter(Boolean).length : 0;
    if (version !== revision) return;
    batchControls.hidden = !count && !batchStatus.textContent;
    batchButton.hidden = !count;
    batchButton.disabled = Boolean(batch || individualRequests);
    cancel.hidden = !batch;
    batchButton.textContent = batch ? `Getting feedback · ${count} left`
      : `Get feedback on ${count} ${count === 1 ? "solution" : "solutions"}`;
  }

  function refresh() {
    items.forEach(item => item.update());
    updateBatch();
  }

  batchButton.addEventListener("click", async () => {
    const config = settings();
    if (batch || individualRequests || !config.key) return;
    const candidates = (await Promise.all(items.map(async item => await item.needsFeedback() && item))).filter(Boolean);
    if (batch || individualRequests || !candidates.length) return;
    const controller = new AbortController();
    batch = {controller, remaining: candidates.length};
    batchStatus.textContent = "";
    refresh();

    let next = 0, failed = 0;
    async function worker() {
      while (!controller.signal.aborted && next < candidates.length) {
        const item = candidates[next++];
        if (!await item.run(config, AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]))) failed++;
        batch.remaining--;
        updateBatch();
      }
    }
    await Promise.all(Array.from({length: Math.min(4, candidates.length)}, worker));
    batch = null;
    batchStatus.textContent = controller.signal.aborted ? "Canceled."
      : failed ? `Could not get feedback on ${failed} ${failed === 1 ? "solution" : "solutions"}.` : "";
    refresh();
  });
  cancel.addEventListener("click", () => batch?.controller.abort());
  refresh();
  return refresh;
}
