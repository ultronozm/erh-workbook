/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
(() => {
  "use strict";

  const hover = matchMedia("(hover: hover) and (pointer: fine)");
  const blocks = "div[id][data-tex-kind]";
  const headings = "h1,h2,h3,h4,h5,h6";
  const entries = ".thebibliography > .bib-entry, .thebibliography > p, .csl-entry, [role='doc-biblioentry']";
  const footnotes = ".footnotes > ol > li, [role='doc-endnote'], [role='doc-footnote']";
  // Keep the cached value readable as HTML by older clients sharing this key.
  const cacheVersion = "<!-- tex-site reference page v2 -->\n";
  const pages = new Map();
  const previews = new Map();
  let active;
  let closeTimer;
  let cachePrefix;
  let rendering = Promise.resolve();

  function resolveURL(value, base) {
    try {
      return new URL(value, base);
    } catch {
      return null;
    }
  }

  function sameOrigin(url) {
    return url?.origin === location.origin && url.protocol === location.protocol;
  }

  function destination(link) {
    if (!link || link.closest(".tex-site-reference-preview") || link.hasAttribute("download") ||
        (!link.hash && !link.closest(".used-in"))) return null;
    const page = resolveURL(link.href, location.href);
    if (!sameOrigin(page)) return null;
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
        const key = cachePrefix + url;
        let html;
        try {
          html = sessionStorage.getItem(key);
        } catch {
          // The in-memory cache also works when storage is unavailable.
        }
        if (!html?.startsWith(cacheVersion)) {
          const response = await fetch(url, {mode: "same-origin", redirect: "error"});
          if (!response.ok) return null;
          html = cacheVersion + await response.text();
          try {
            sessionStorage.setItem(key, html);
          } catch {
            // Keep the parsed page in memory if the tab's storage is full.
          }
        }
        // Template contents stay inert while selecting a target and filtering its resources.
        const template = document.createElement("template");
        template.innerHTML = html;
        return template.content;
      })().catch(() => null));
    }
    const pending = pages.get(url);
    pending.then(result => {
      if (!result && pages.get(url) === pending) pages.delete(url);
    });
    return pending;
  }

  function makeCard() {
    const card = document.createElement("div");
    card.className = "tex-site-reference-preview";
    return card;
  }

  function stripIds(root) {
    root.removeAttribute("id");
    root.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
  }

  function prepareCopy(root, page) {
    root.querySelectorAll(
      ".tex-site-exercise-controls, .stable-tag, .item-tools, .used-in, " +
      ".progress-toggle, .problem-solution, .problem-hint, " +
      "script, style, link, base, meta, iframe, object, embed, " +
      "form, input, button, textarea, select, audio, video, source, track, template, " +
      "svg animate, svg set, svg foreignObject"
    ).forEach(node => node.remove());
    stripIds(root);
    for (const node of root.querySelectorAll("*")) {
      for (const attribute of node.getAttributeNames()) {
        // Keep MathJax's layout styles and local SVG glyph references.
        if (attribute === "style" && node.closest("mjx-container")) continue;
        if (/^on/i.test(attribute) || /^(style|srcset|ping|poster|background)$/i.test(attribute)) {
          node.removeAttribute(attribute);
        }
        if (!/^(src|href|xlink:href)$/i.test(attribute)) continue;
        const value = node.getAttribute(attribute);
        if (node.matches("svg use") && value.startsWith("#")) continue;
        const url = resolveURL(value, page);
        const navigation = attribute === "href" && node.matches("a") &&
          (sameOrigin(url) || /^https?:$/.test(url?.protocol));
        const image = attribute === "src" && node.matches("img") && sameOrigin(url);
        if (navigation || image) node.setAttribute(attribute, url.href);
        else node.removeAttribute(attribute);
      }
    }
  }

  function copyTarget(source, ref) {
    const chapter = source.querySelector('meta[name="tex-site:chapter"]')?.content;
    const chapterLink = chapter && (!ref.id || ref.id === "chap");
    let target = chapterLink ? source.getElementById("title-block-header") : source.getElementById(ref.id);
    const entry = target?.closest(entries + ", " + footnotes);
    if (entry) target = entry;
    // A display with several labels has empty anchors immediately before it.
    while (target?.matches("span[id]:empty:not(.math)")) target = target.nextElementSibling;
    if (target?.matches("section")) target = target.querySelector(":scope > :is(" + headings + ")");
    if (!target) return null;
    const section = target.matches(headings);
    const block = target.matches(blocks);
    const equation = target.matches(".math.display");
    if (!chapterLink && !section && !block && !equation && !entry) return null;

    // Keep a fetched copy in the template's inert document until it is filtered.
    const owner = ref.local ? document : source.ownerDocument;
    const content = owner.createElement("div");
    content.className = "tex-site-reference-preview-content";
    if (equation) content.classList.add("tex-site-reference-preview-equation");
    if (!chapterLink) {
      const copy = target.cloneNode(true);
      if (block) copy.classList.add("tex-site-reference-preview-block");
      if (section) copy.classList.add("tex-site-reference-preview-heading");
      if (entry) {
        copy.classList.add("tex-site-reference-preview-entry");
        copy.querySelectorAll(".footnote-back, [role='doc-backlink']").forEach(node => node.remove());
      }
      content.append(copy);
    }
    if (section || chapterLink) {
      for (let node = target.nextElementSibling; node && !node.matches(headings + (section ? ", section" : ""));
           node = node.nextElementSibling) {
        if (node.matches("p")) {
          content.append(node.cloneNode(true));
          break;
        }
      }
    }
    prepareCopy(content, ref.page);
    const title = (!ref.local || chapterLink) && source.querySelector("title")?.textContent.trim();
    if (title) {
      const context = owner.createElement("div");
      context.className = "tex-site-reference-preview-context";
      context.textContent = chapter && chapter !== title ? `Chapter ${chapter}, ${title}` : title;
      content.prepend(context);
    }
    return content;
  }

  function sheetMacros(source) {
    // Read the converter's JSON without executing scripts from the fetched page.
    for (const script of source.querySelectorAll("script:not([src])")) {
      const match = /^window\.MathJax = \{tex: \{macros: (\{.*\})\}\};$/s.exec(script.textContent.trim());
      if (match) return JSON.parse(match[1]);
    }
    return {};
  }

  async function typeset(content, source) {
    if (![...content.querySelectorAll(".math")].some(node => !node.querySelector("mjx-container"))) return;
    const mj = window.MathJax;
    await mj?.startup?.promise;
    const main = mj?.startup?.document;
    const math = mj?._?.mathjax?.mathjax;
    if (!main?.inputJax[0] || !math) return;
    const staging = makeCard();
    staging.classList.add("tex-site-reference-preview-staging");
    staging.append(content);
    document.body.append(staging);
    try {
      // Share output fonts and keep preview labels in a separate TeX input.
      const tex = mj.config?.tex ?? mj.tex ?? {};
      const macros = source === document ? tex.macros ?? {} : sheetMacros(source);
      const input = new main.inputJax[0].constructor({...tex, macros});
      const preview = math.document(document, {
        InputJax: input,
        OutputJax: main.outputJax,
      });
      preview.options.elements = [content];
      await math.handleRetriesFor(() => preview.render());
      stripIds(content);
      const sheet = main.outputJax.styleSheet(preview);
      if (sheet && !sheet.isConnected) document.head.append(sheet);
    } finally {
      staging.remove();
    }
  }

  async function previewFor(ref) {
    async function render(source) {
      try {
        await window.MathJax?.startup?.promise;
      } catch {
        // A failed MathJax startup still leaves a useful text preview.
      }
      const content = source && copyTarget(source, ref);
      if (content) {
        const next = rendering.then(() => typeset(content, source));
        rendering = next.catch(() => {});
        await rendering;
      }
      return content;
    }
    if (ref.local) return render(document);

    const key = JSON.stringify([ref.page, ref.id]);
    if (!previews.has(key)) {
      previews.set(key, fetchPage(ref.page).then(render));
    }
    const content = await previews.get(key);
    if (!content) previews.delete(key);
    return content?.cloneNode(true);
  }

  function dismiss() {
    clearTimeout(closeTimer);
    if (!active) return;
    clearTimeout(active.openTimer);
    active.card?.remove();
    active = null;
  }

  function place() {
    if (!active?.card) return;
    const {link, card} = active;
    const anchor = link.getBoundingClientRect();
    const {clientWidth: width, clientHeight: height} = document.documentElement;
    if (!anchor.width || anchor.bottom <= 0 || anchor.top >= height ||
        anchor.right <= 0 || anchor.left >= width) {
      dismiss();
      return;
    }
    const inset = 8;
    const gap = 6;
    const below = height - anchor.bottom - inset - gap;
    const above = anchor.top - inset - gap;
    const desiredHeight = Math.min(card.scrollHeight + 2, height * 0.6);
    const flip = below < desiredHeight && above > below;
    card.style.maxHeight = `${Math.min(height * 0.6, flip ? above : below)}px`;
    const preferredLeft = anchor.left + (anchor.width - card.offsetWidth) / 2;
    const left = Math.min(Math.max(inset, preferredLeft), width - card.offsetWidth - inset);
    card.style.left = `${left}px`;
    card.style.top = `${flip ? anchor.top - gap - card.offsetHeight : anchor.bottom + gap}px`;
  }

  function activate(link, keyboard) {
    if (active && active.link === link) {
      clearTimeout(closeTimer);
      active.keyboard ||= keyboard;
      return;
    }
    const ref = destination(link);
    if (!ref) return;
    dismiss();
    const opening = {link, keyboard};
    active = opening;
    opening.openTimer = setTimeout(async () => {
      try {
        const content = await previewFor(ref);
        if (!content || active !== opening) return;
        const card = makeCard();
        card.append(content);
        document.body.append(card);
        opening.card = card;
        place();
      } catch {
        if (active === opening) dismiss();
      }
    }, 300);
  }

  function inside(node) {
    return active && (active.link.contains(node) || active.card?.contains(node));
  }

  function init() {
    let config;
    try {
      config = JSON.parse(document.getElementById("tex-site-config")?.textContent);
    } catch {
      return;
    }
    const siteId = config?.site?.id;
    if (typeof siteId !== "string" || !siteId ||
        !Object.hasOwn(config.modules ?? {}, "reference-previews")) return;
    cachePrefix = siteId + ":reference-page:";

    document.addEventListener("pointerover", event => {
      if (!hover.matches || event.pointerType === "touch") return;
      if (inside(event.target)) clearTimeout(closeTimer);
      else activate(event.target.closest?.("a[href]"), false);
    });
    document.addEventListener("pointerout", event => {
      if (event.pointerType === "touch" || !inside(event.target) || inside(event.relatedTarget) ||
          active.keyboard) return;
      clearTimeout(closeTimer);
      closeTimer = setTimeout(dismiss, active.card ? 180 : 0);
    });
    document.addEventListener("focusin", event => {
      if (event.target.matches?.("a[href]:focus-visible")) {
        activate(event.target, true);
      }
    });
    document.addEventListener("focusout", event => {
      if (active?.keyboard && inside(event.target) && !inside(event.relatedTarget)) dismiss();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && active) dismiss();
    });
    document.addEventListener("click", event => {
      if (!active?.card?.contains(event.target) || event.target.closest?.("a[href]")) dismiss();
    });
    window.addEventListener("scroll", event => {
      if (event.target === window || !active?.card?.contains(event.target)) place();
    }, {capture: true, passive: true});
    window.addEventListener("resize", place);
    window.addEventListener("popstate", dismiss);
    window.addEventListener("pagehide", dismiss);
    window.addEventListener("beforeprint", dismiss);
    hover.addEventListener("change", dismiss);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once: true});
  else init();
})();
