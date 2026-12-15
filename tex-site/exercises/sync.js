const maxBytes = 256 * 1024;
const maxBackupBytes = 1024 * 1024;
const backupsPerEntry = 3;
const encoder = new TextEncoder();

class SyncError extends Error {}

function describe(error) {
  return error?.name === "QuotaExceededError" ? "browser storage is full" : error?.message || "unexpected error";
}

function normalize(code) {
  return code.trim().toLowerCase().split(/[\s-]+/).join(" ");
}

async function generateCode() {
  const response = await fetch(new URL("worker/wordlist.txt", import.meta.url));
  if (!response.ok) throw new Error();
  const words = (await response.text()).trim().split(/\s+/);
  if (words.length !== 2048 || new Set(words).size !== 2048) throw new Error();
  const random = crypto.getRandomValues(new Uint16Array(6));
  return Array.from(random, n => words[n & 2047]).join(" ");
}

async function derive(code) {
  try {
    const id = await crypto.subtle.digest("SHA-256", encoder.encode("grh-sync-id:" + code));
    const password = await crypto.subtle.importKey("raw", encoder.encode(code), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      {name: "PBKDF2", salt: encoder.encode("grh-sync-key"), iterations: 200000, hash: "SHA-256"},
      password, {name: "AES-GCM", length: 256}, false, ["encrypt", "decrypt"],
    );
    return {key, id: Array.from(new Uint8Array(id), n => n.toString(16).padStart(2, "0")).join("")};
  } catch {
    throw new SyncError("could not derive the encryption key");
  }
}

// Gzip a large snapshot before encryption when the browser can.  JSON never
// starts with the gzip magic bytes, so readers tell the two forms apart.
async function pipeBytes(bytes, stream) {
  const piped = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

function compress(bytes) {
  return typeof CompressionStream === "function" ? pipeBytes(bytes, new CompressionStream("gzip")) : bytes;
}

function decompress(bytes) {
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? pipeBytes(bytes, new DecompressionStream("gzip")) : bytes;
}

async function seal(key, records, optionalPrefixes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const entries = Object.create(null);
  const optional = Object.entries(optionalPrefixes).map(([field, prefix]) =>
    ({field, prefix, entries: Object.create(null)}));
  for (const [name, entry] of records) {
    const group = optional.find(({prefix}) => name.startsWith(prefix));
    (group?.entries ?? entries)[name] = entry;
  }
  // Older clients validate the original entry map and ignore extra fields.
  const backup = {version: 1, entries};
  for (const group of optional) {
    if (Object.keys(group.entries).length) backup[group.field] = group.entries;
  }
  const json = encoder.encode(JSON.stringify(backup));
  async function encrypt(plaintext) {
    const data = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, plaintext));
    let binary = String.fromCharCode(...iv);
    for (let i = 0; i < data.length; i += 8192) {
      binary += String.fromCharCode(...data.subarray(i, i + 8192));
    }
    return btoa(binary);
  }
  // Older clients read only uncompressed snapshots, so compress only a
  // snapshot that would otherwise exceed the upload limit.
  const plain = await encrypt(json);
  return plain.length <= maxBytes ? plain : encrypt(await compress(json));
}

async function unseal(key, ciphertext, isProgressKey, optionalPrefixes) {
  const data = Uint8Array.from(atob(ciphertext), character => character.charCodeAt(0));
  const plaintext = await crypto.subtle.decrypt({name: "AES-GCM", iv: data.subarray(0, 12)}, key, data.subarray(12));
  const backup = JSON.parse(new TextDecoder().decode(await decompress(new Uint8Array(plaintext))));
  const {version, entries} = backup;
  const isRecord = value => value && typeof value === "object" && !Array.isArray(value);
  if (version !== 1 || !isRecord(entries)) throw new Error();
  const records = Object.entries(entries);
  for (const [field, prefix] of Object.entries(optionalPrefixes)) {
    const group = backup[field];
    if (group === undefined) continue;
    if (!isRecord(group)) throw new Error();
    for (const [name, entry] of Object.entries(group)) {
      if (!name.startsWith(prefix)) throw new Error();
      records.push([name, entry]);
    }
  }
  for (const [name, entry] of records) {
    if (!isProgressKey(name) || !Array.isArray(entry) || entry.length !== 2 ||
        !Number.isSafeInteger(entry[0]) || entry[0] < 0 ||
        (entry[1] !== null && typeof entry[1] !== "string")) throw new Error();
  }
  return new Map(records);
}

// When two devices edit in the same millisecond, prefer a deletion, then
// compare text so that both devices choose the same result.
function newer(entry, previous) {
  if (!previous || entry[0] !== previous[0]) return !previous || entry[0] > previous[0];
  return previous[1] !== null && (entry[1] === null || entry[1] > previous[1]);
}

function savedAgo(time) {
  const minutes = Math.floor(Math.max(0, Date.now() - time) / 60000);
  if (minutes === 0) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

function backUpReplaced(storage, backupKey, replaced, imported = []) {
  if (!replaced.length && !imported.length) return;
  let previous;
  try {
    previous = JSON.parse(storage.getItem(backupKey) ?? "[]");
    if (!Array.isArray(previous)) throw new Error();
  } catch {
    throw new SyncError("could not read local sync backups");
  }
  const records = [];
  const counts = new Map();
  // Count UTF-16 bytes for the key, brackets, commas and serialized records.
  let bytes = 2 * (backupKey.length + 2);
  function keep(record) {
    const json = JSON.stringify(record);
    const size = 2 * (json.length + Number(records.length > 0));
    if (bytes + size > maxBackupBytes) return false;
    bytes += size;
    records.push(json);
    counts.set(record.key, (counts.get(record.key) ?? 0) + 1);
    return true;
  }
  const latest = new Map(replaced.map(record => [record.key, record]));
  for (const record of replaced) {
    if (!keep(record)) throw new SyncError("local sync backup exceeds 1 MiB");
  }
  for (const record of previous) {
    const replacement = latest.get(record.key);
    if (replacement && record.timestamp === replacement.timestamp && record.value === replacement.value) continue;
    if ((counts.get(record.key) ?? 0) < backupsPerEntry && !keep(record)) break;
  }
  if (imported.length) {
    const identity = record => JSON.stringify([record.key, record.timestamp, record.value]);
    const seen = new Set(previous.map(identity));
    for (const record of imported) {
      const id = identity(record);
      if (seen.has(id)) continue;
      seen.add(id);
      if ((counts.get(record.key) ?? 0) < backupsPerEntry && !keep(record)) break;
    }
  }
  // Commit the backup first. A failed backup must leave the active values intact.
  storage.setItem(backupKey, `[${records.join(",")}]`);
}


export function importReplaced(storage, backupKey, isProgressKey, records) {
  const valid = records.filter(record => record && typeof record.key === "string" &&
    isProgressKey(record.key) && typeof record.value === "string" &&
    Number.isFinite(record.timestamp) && Number.isFinite(record.replacedAt));
  backUpReplaced(storage, backupKey, [], valid);
}

export function startSync({namespace, endpoint, storage, isProgressKey, stampPrefix, backupKey, optionalPrefixes, refresh, panel}) {
  const codeKey = namespace + "sync-code";
  const syncedKey = namespace + "synced-at";
  const attemptKey = namespace + "sync-attempt";
  const getCode = () => storage.getItem(codeKey);
  async function request(id, options, read = response => response) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(endpoint.replace(/\/$/, "") + "/v1/" + id, {
        cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        signal: controller.signal, ...options,
      });
      return await read(response);
    } catch {
      throw new Error(controller.signal.aborted ? "timeout" : "network error");
    } finally {
      clearTimeout(timer);
    }
  }
  const locks = navigator.locks;
  const lock = action => typeof locks?.request === "function" ? locks.request(codeKey, action) : action();

  function snapshot() {
    const entries = new Map();
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      const key = name?.startsWith(stampPrefix) ? name.slice(stampPrefix.length) : name;
      if (key && isProgressKey(key) && !entries.has(key)) {
        entries.set(key, [Number(storage.getItem(stampPrefix + key)), storage.getItem(key)]);
      }
    }
    return entries;
  }

  function merge(remote) {
    const local = snapshot();
    const updates = [...remote].filter(([key, entry]) => newer(entry, local.get(key)));
    const replaced = [];
    const replacedAt = Date.now();
    for (const [key, [, value]] of updates) {
      const [timestamp, previous] = local.get(key) ?? [];
      if (previous && previous !== value) replaced.push({key, timestamp, replacedAt, value: previous});
    }
    backUpReplaced(storage, backupKey, replaced);
    let changed = false;
    try {
      for (const [key, entry] of updates) {
        const [stamp, value] = entry;
        const [previousStamp, previous] = local.get(key) ?? [0, null];
        if (storage.getItem(key) !== previous || Number(storage.getItem(stampPrefix + key)) !== previousStamp) {
          throw new Error("local progress changed during sync");
        }
        if (previous !== value) {
          if (value === null) storage.removeItem(key);
          else storage.setItem(key, value);
          changed = true;
        }
        storage.setItem(stampPrefix + key, String(stamp));
        local.set(key, entry);
      }
    } finally {
      if (changed) refresh();
    }
    return local;
  }

  async function put(id, key, entries, headers) {
    let body;
    try {
      body = await seal(key, entries, optionalPrefixes);
    } catch {
      throw new SyncError("could not encrypt progress");
    }
    if (body.length > maxBytes) throw new SyncError("synced progress exceeds 256 KB");
    return request(id, {method: "PUT", body, headers});
  }

  function hasChanges(local, remote) {
    return [...local].some(([name, entry]) => newer(entry, remote.get(name)));
  }

  async function download(id, key) {
    const {status, etag, body} = await request(id, {}, async response => {
      const status = response.status;
      // Cloudflare weakens the ETag (W/"...") when it compresses a response.
      // The Worker compares If-Match with the strong tag.
      const etag = response.headers.get("ETag")?.replace(/^W\//, "");
      return {status, etag, body: status === 200 && etag ? await response.text() : null};
    });
    if (status === 404) return null;
    if (status !== 200) throw new Error(`HTTP ${status}`);
    if (!etag) throw new Error("missing ETag");
    try {
      const {ciphertext} = JSON.parse(body);
      return {etag, entries: await unseal(key, ciphertext, isProgressKey, optionalPrefixes)};
    } catch {
      throw new SyncError("could not read or decrypt synced data");
    }
  }

  const ui = panel?.querySelector(".progress-sync");
  const find = selector => ui?.querySelector(selector);
  const setup = find("[data-sync-setup]");
  const create = find("[data-sync-create]");
  const form = find("[data-sync-form]");
  const input = form?.elements.code;
  const connected = find("[data-sync-connected]");
  const shownCode = find("[data-sync-code]");
  const copy = find("[data-sync-copy]");
  const reveal = find("[data-sync-reveal]");
  const stop = find("[data-sync-stop]");
  const remove = find("[data-sync-delete]");
  const status = find("[data-sync-status]");
  const now = ui && document.createElement("button");
  let visibleCode = "";
  let notice = "";
  let attempt = readAttempt();
  let working = false;
  let timer;
  let retries = 0;
  let rerun = false;

  function readAttempt() {
    try {
      return JSON.parse(storage.getItem(attemptKey)) ?? {};
    } catch {
      return {};
    }
  }

  function recordAttempt(next) {
    attempt = next;
    try {
      if (next.time) storage.setItem(attemptKey, JSON.stringify(next));
      else storage.removeItem(attemptKey);
    } catch {
      // Keep showing diagnostics on this page if storage is full.
    }
  }

  function show() {
    if (!ui) return;
    const code = getCode();
    const syncedAt = Number(storage.getItem(syncedKey));
    setup.hidden = Boolean(code);
    connected.hidden = !code;
    shownCode.hidden = !code || visibleCode !== code;
    if (reveal) reveal.textContent = shownCode.hidden ? "Show sync code" : "Hide sync code";
    let message = notice;
    if (!message && code) {
      if (attempt.failure) {
        message = `Sync failed (${attempt.failure}) · ${syncedAt ? `last synced ${savedAgo(syncedAt)}` : "never synced"}`;
      } else {
        message = syncedAt ? `Synced · ${savedAgo(syncedAt)}` : "Waiting to sync";
      }
      if (attempt.time) message += ` · last attempt ${savedAgo(attempt.time)}`;
    }
    if (status.textContent !== message) status.textContent = message;
    for (const control of [create, input, form.elements.submitCode, now, stop, remove]) control.disabled = working;
  }

  function schedule(delay = 0) {
    if (!getCode() || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (working) rerun = true;
      else sync();
    }, delay);
  }

  function changed() {
    retries = 0;
    clearTimeout(timer);
    timer = undefined;
    rerun = false;
    schedule(3000);
  }

  async function run(action, onError) {
    working = true;
    show();
    try {
      await lock(action);
    } catch (error) {
      onError(error);
    } finally {
      working = false;
      show();
      if (rerun) {
        rerun = false;
        schedule();
      }
    }
  }

  function saved() {
    storage.setItem(syncedKey, String(Date.now()));
    notice = "";
    recordAttempt({time: attempt.time});
    retries = 0;
  }

  function sync() {
    const code = getCode();
    if (!code) return;
    notice = "";
    recordAttempt({...attempt, time: Date.now()});
    run(async () => {
      if (getCode() !== code) return;
      const {id, key} = await derive(code);
      for (let conflicts = 0; ; conflicts++) {
        if (conflicts) recordAttempt({...attempt, time: Date.now()});
        const remote = await download(id, key);
        if (getCode() !== code) return;
        if (!remote) throw new SyncError("synced data is unavailable, HTTP 404");
        const local = merge(remote.entries);
        if (!hasChanges(local, remote.entries)) break;
        const response = await put(id, key, local, {"If-Match": remote.etag});
        if (getCode() !== code) return;
        if (response.status === 412) {
          if (conflicts < 3) continue;
          throw new SyncError("HTTP 412, synced data changed repeatedly");
        }
        if (response.status === 413) throw new SyncError("synced progress exceeds 256 KB");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        break;
      }
      saved();
    }, error => {
      if (getCode() !== code) return;
      if (!(error instanceof SyncError) && navigator.onLine !== false && retries < 3) {
        retries++;
        schedule(3000 * retries + Math.random() * 1500);
      } else recordAttempt({...attempt, failure: describe(error)});
    });
  }

  function connect(code) {
    storage.removeItem(syncedKey);
    storage.setItem(codeKey, code);
  }

  function disconnect() {
    clearTimeout(timer);
    timer = undefined;
    retries = 0;
    rerun = false;
    storage.removeItem(codeKey);
    storage.removeItem(syncedKey);
    visibleCode = "";
    notice = "";
    recordAttempt({});
  }

  if (ui) {
    ui.hidden = false;
    now.type = "button";
    now.dataset.syncNow = "";
    now.textContent = "Sync now";
    (reveal ?? stop).before(now, " ");
    now.addEventListener("click", () => {
      if (working) return;
      retries = 0;
      clearTimeout(timer);
      timer = undefined;
      sync();
    });
    create.addEventListener("click", () => {
      notice = "";
      run(async () => {
        if (getCode()) return;
        const time = Date.now();
        const code = await generateCode();
        const {id, key} = await derive(code);
        const local = snapshot();
        const response = await put(id, key, local, {"If-None-Match": "*"});
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        connect(code);
        recordAttempt({time});
        visibleCode = code;
        shownCode.querySelector("code").textContent = code;
        copy.textContent = "Copy";
        saved();
        if (hasChanges(snapshot(), local)) changed();
      }, error => { notice = `Could not create a sync code (${describe(error)}).`; })
        .then(() => { if (!shownCode.hidden) copy.focus(); });
    });
    reveal?.addEventListener("click", () => {
      const code = getCode();
      if (!code) return;
      visibleCode = visibleCode === code ? "" : code;
      shownCode.querySelector("code").textContent = visibleCode;
      copy.textContent = "Copy";
      show();
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const code = normalize(input.value);
      if (!/^[a-z]{3,8}( [a-z]{3,8}){5}$/.test(code)) {
        notice = "Enter all six words.";
        show();
        return;
      }
      notice = "";
      run(async () => {
        if (getCode()) return;
        const time = Date.now();
        const {id, key} = await derive(code);
        const remote = await download(id, key);
        if (!remote) {
          notice = "No synced data found for that code.";
          return;
        }
        const local = merge(remote.entries);
        connect(code);
        recordAttempt({time});
        input.value = "";
        if (hasChanges(local, remote.entries)) schedule(3000);
        else saved();
      }, error => { notice = `Could not connect (${describe(error)}).`; })
        .then(() => { if (getCode()) stop.focus(); else input.focus(); });
    });
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(visibleCode);
        copy.textContent = "Copied";
      } catch {
        const selection = window.getSelection();
        selection.selectAllChildren(shownCode.querySelector("code"));
      }
    });
    stop.addEventListener("click", () => {
      disconnect();
      show();
      create.focus();
    });
    remove.addEventListener("click", () => {
      if (!window.confirm("Delete synced data? Your progress will stay in this browser.")) return;
      const code = getCode();
      notice = "";
      run(async () => {
        if (!code || getCode() !== code) return;
        const {id} = await derive(code);
        const response = await request(id, {method: "DELETE"});
        if (!response.ok) throw new Error();
        disconnect();
        notice = "Synced data deleted.";
      }, () => { notice = "Could not delete synced data. Try again."; })
        .then(() => { if (!getCode()) create.focus(); });
    });
    setInterval(() => { if (ui.open) show(); }, 30000);
    ui.addEventListener("toggle", show);
  }

  window.addEventListener("storage", event => {
    if (event.storageArea !== storage) return;
    if (!event.key || event.key === codeKey) {
      notice = "";
      retries = 0;
      if (!getCode()) visibleCode = "";
      schedule();
    }
    if (!event.key || event.key === codeKey || event.key === attemptKey) attempt = readAttempt();
    if (!event.key || event.key === codeKey || event.key === syncedKey || event.key === attemptKey) show();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) schedule(); });
  window.addEventListener("online", () => schedule());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") schedule();
  });

  show();
  schedule();
  return changed;
}
