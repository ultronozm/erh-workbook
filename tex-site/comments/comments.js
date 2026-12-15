/*! tex-site | MIT License | https://github.com/ultronozm/tex-site */
(() => {
  "use strict";

  const origin = "https://giscus.app";

  function readOptions(options) {
    if (!options || typeof options !== "object" || Array.isArray(options)) return null;
    const {
      repo, repoId, category, categoryId, transport = "script",
      mapping = "pathname", theme = "preferred_color_scheme", lang = "en",
      strict, reactionsEnabled, emitMetadata, inputPosition,
    } = options;
    const nonempty = value => typeof value === "string" && Boolean(value.trim());
    if (![repo, repoId, category, categoryId, theme, lang].every(nonempty) ||
        !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
        !["script", "iframe"].includes(transport) ||
        !["pathname", "url", "title", "og:title"].includes(mapping) ||
        ![strict, reactionsEnabled, emitMetadata].every(value => [undefined, "0", "1"].includes(value)) ||
        ![undefined, "top", "bottom"].includes(inputPosition) ||
        !/^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(lang)) return null;
    return {transport, repo, repoId, category, categoryId, mapping, theme, lang,
      strict, reactionsEnabled, emitMetadata, inputPosition};
  }

  function useScript(discussion, options) {
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const widget = document.createElement("div");
    widget.className = "giscus";
    discussion.append(status, widget);

    let client;
    discussion.addEventListener("toggle", () => {
      if (!discussion.open || client) return;
      // Let the client handle mapping, authentication, and iframe messages after opt-in.
      client = document.createElement("script");
      client.src = origin + "/client.js";
      client.crossOrigin = "anonymous";
      client.async = true;
      for (const [option, value] of Object.entries(options)) {
        if (value !== undefined) client.dataset[option] = value;
      }
      client.addEventListener("load", () => { status.textContent = ""; }, {once: true});
      client.addEventListener("error", () => {
        status.textContent = "Could not load the discussion. Close and reopen it to try again.";
        client.remove();
        client = null;
      }, {once: true});
      status.textContent = "Loading discussion…";
      discussion.append(client);
    });
  }

  function discussionTerm(page, mapping) {
    switch (mapping) {
      case "url": return page.href;
      case "title": return document.title;
      case "og:title":
        return document.querySelector("meta[property='og:title'], meta[name='title']")?.content ?? "";
      default: return page.pathname.slice(1).replace(/\.\w+$/, "") || "index";
    }
  }

  function useFrames(modules, discussion, options) {
    const shared = modules.exercises?.shared;
    const pageFrame = options?.transport === "iframe";
    const sessionKey = "giscus-session";
    const page = new URL(location.href);
    const problemReturn = page.searchParams.get("tex-site-solution");
    if (!shared && !pageFrame && !problemReturn) return;
    const returnedSession = (pageFrame || problemReturn || !options) && page.searchParams.get("giscus");
    let session = returnedSession || "";
    try {
      if (returnedSession) localStorage.setItem(sessionKey, JSON.stringify(returnedSession));
      const saved = JSON.parse(localStorage.getItem(sessionKey));
      if (!session && typeof saved === "string") session = saved;
    } catch {
      // The OAuth return can still be used when storage is disabled.
    }
    page.searchParams.delete("giscus");
    page.hash = "";
    if (problemReturn) page.searchParams.delete("tex-site-solution");
    if (returnedSession) {
      // Clean even if the problem moved or the exercises script failed.
      const clean = new URL(page);
      if (problemReturn) clean.hash = problemReturn;
      history.replaceState(history.state, "", clean);
    }

    const frames = new Map();
    window.addEventListener("message", event => {
      if (event.origin !== origin || !event.source) return;
      const frame = [...frames.keys()].find(item => event.source === item.contentWindow);
      if (!frame) return;
      const message = event.data?.giscus;
      if (message) frames.get(frame).ready?.();
      const height = Number(message?.resizeHeight);
      if (height > 0 && Number.isFinite(height)) frame.style.height = `${height}px`;
      if (session && (message?.signOut ||
          /Bad credentials|Invalid state value|State has expired/.test(message?.error))) {
        session = "";
        try { localStorage.removeItem(sessionKey); } catch {}
        // Other open discussions must not keep posting as the signed-out user.
        for (const {load} of frames.values()) load();
      }
    });

    function discussionFrame(options, term, title, problem) {
      const {
        repo, repoId, category, categoryId, theme = "preferred_color_scheme", reactionsEnabled = "1",
        inputPosition = "bottom", strict = "0", emitMetadata, lang = "en",
      } = options;
      // A query parameter survives the sign-in redirect and distinguishes
      // a problem thread from the page discussion on the same sheet.
      const callback = new URL(page);
      const backLink = new URL(page);
      if (problem) {
        callback.searchParams.set("tex-site-solution", problem);
        backLink.hash = problem;
      }
      const frame = document.createElement("iframe");
      frame.title = title;
      frame.allow = "clipboard-write";
      function load() {
        const params = new URLSearchParams({
          repo, repoId, category, categoryId, theme, reactionsEnabled, inputPosition, strict,
          term, session, origin: callback.href, backLink: backLink.href,
        });
        if (emitMetadata === "1") params.set("emitMetadata", emitMetadata);
        frame.src = `${origin}/${lang}/widget?${params}`;
      }
      frames.set(frame, {load});
      load();
      return frame;
    }

    // The exercises module requests a frame only after the reader opens the
    // disclosure.  Use the resolved term directly (giscus mapping "specific").
    if (shared) {
      document.addEventListener("tex-site:solution-thread", event => {
        const {term, heading, label} = event.detail;
        const {theme, lang} = modules.comments ?? {};
        const settings = {...shared, theme, lang, strict: "1", inputPosition: "top"};
        const frame = discussionFrame(settings, term, `Shared solutions for ${heading}`, label);
        // A blocked cross-origin iframe can fire load even when it is blank.
        const notice = document.createElement("p");
        notice.setAttribute("role", "status");
        const timer = setTimeout(() => {
          notice.textContent = "No response from giscus.app.  Check your connection or content blocker.";
        }, 15000);
        const state = frames.get(frame);
        state.ready = () => {
          clearTimeout(timer);
          notice.remove();
          delete state.ready;
        };
        event.target.append(notice, frame);
      });
    }

    if (pageFrame) {
      discussion.addEventListener("toggle", () => {
        if (!discussion.open || discussion.querySelector("iframe")) return;
        discussion.append(discussionFrame(options, discussionTerm(page, options.mapping), "Comments"));
      });
      if (returnedSession && !problemReturn) discussion.open = true;
    }
  }

  function init() {
    let modules;
    try {
      modules = JSON.parse(document.getElementById("tex-site-config")?.textContent)?.modules;
    } catch {
      return;
    }
    if (!modules) return;
    const options = readOptions(modules.comments);
    if (!options && !modules.exercises?.shared) return;
    const discussion = document.createElement("details");
    useFrames(modules, discussion, options);
    if (!options) return;
    discussion.className = "tex-site-discussion";
    const summary = document.createElement("summary");
    summary.append("Discussion");
    const host = document.createElement("span");
    host.textContent = " (GitHub Discussions via giscus.app)";
    summary.append(host);
    discussion.append(summary);
    const {transport, ...settings} = options;
    if (transport === "script") useScript(discussion, settings);
    document.body.append(discussion);
  }

  // Let both deferred scripts read the return label before cleaning the URL.
  // A dynamic import from exercises.js can arrive after DOMContentLoaded.
  if (document.readyState === "loading" || document.currentScript?.defer) {
    document.addEventListener("DOMContentLoaded", init, {once: true});
  } else init();
})();
