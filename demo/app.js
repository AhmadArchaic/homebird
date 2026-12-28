// Window logic. Model text only reaches the page through renderMarkdown (which escapes
// everything first); every other piece of text is set with textContent.
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const api = () => window.pywebview.api;
  const POLL_BUSY_MS = 80;
  const POLL_IDLE_MS = 250;

  let current = null;   // open chat id, null for a new chat
  let busy = false;
  let live = null;      // the reply being written: {el, text, card}
  let emptyNode = null;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ---------- startup ----------
  async function init() {
    emptyNode = $("empty");
    bind();
    const s = await api().state();
    applySettings(s.settings);
    renderStatus(s.status);
    renderChats(s.chats);
    $("input").focus();
    poll();   // keeps running: replies, approvals, startup and download progress all arrive here
  }

  function bind() {
    $("composer").addEventListener("submit", (e) => { e.preventDefault(); send($("input").value); });
    $("input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($("input").value); }
    });
    $("input").addEventListener("input", grow);
    $("new-chat").addEventListener("click", newChat);
    $("open-activity").addEventListener("click", openActivity);
    $("open-settings").addEventListener("click", () => { showView("settings"); showTools(); showFolders(); showApps(); showLogins(); });
    $("login-form").addEventListener("submit", saveLogin);
    $("add-folder").addEventListener("click", addFolder);
    $("connect-form").addEventListener("submit", answerQuestion);
    $("connect-stop").addEventListener("click", () => api().connect_cancel());
    $("setup-start").addEventListener("click", startSetup);
    // a file dropped on the window would otherwise open as a page inside the app
    for (const type of ["dragover", "drop"]) document.addEventListener(type, (e) => e.preventDefault());
    $("language").addEventListener("change", () => saveSettings({ language: $("language").value }));
    document.querySelectorAll("[data-theme-choice]").forEach((b) =>
      b.addEventListener("click", () => saveSettings({ theme: b.dataset.themeChoice })));
    $("keep-signed-in").addEventListener("change", () => saveSettings({ keep_signed_in: $("keep-signed-in").checked }));
    $("clear-signin").addEventListener("click", clearSignin);
    $("tools-setup").addEventListener("click", startToolsSetup);
    $("theme-toggle").addEventListener("click", () =>
      saveSettings({ theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" }));
    systemDark.addEventListener("change", () => { if (themeChoice === "system") applyTheme(); });
    document.querySelectorAll(".suggestion").forEach((b) =>
      b.addEventListener("click", () => { $("input").value = b.textContent; grow(); $("input").focus(); }));
  }

  let lastStatus = null;

  function renderStatus(st) {
    lastStatus = st;
    const label = st.ready ? "Fully local" : st.starting ? "Starting…" : st.setup ? "Setting up" : "Not ready";
    const badge = $("badge");
    badge.replaceChildren(el("span", "dot"), el("span", "", label));
    badge.className = "badge " + (st.ready ? "ok" : "warn");
    if (st.ready && st.model) badge.append(el("span", "model", st.model));
    const problems = st.problems || [];
    $("banner").replaceChildren(...problems.map((p) => el("p", "", p)));
    $("banner").hidden = problems.length === 0;
    $("model-info").textContent = st.model
      ? st.model + ", picked for this computer's hardware. It runs on this computer."
      : "No local model is available on this computer.";
    $("tools-info").textContent = st.tools
      ? st.tools + " actions available from your connected apps."
      : "No apps connected. You can still chat.";
    if (st.setup === "download") {
      $("setup-text").textContent = "Homebird needs its AI model, " + st.model + " (" +
        (st.model_size || "several GB") + "), before it can chat. It downloads once from the internet. " +
        "After that, everything runs on this computer, even offline.";
      showView("setup");
    } else if (!$("view-setup").hidden) {
      showView("chat");
    }
  }

  // ---------- first-run model download ----------
  async function startSetup() {
    const started = await api().start_setup();
    if (!started) return;
    $("setup-start").disabled = true;
    $("setup-error").hidden = true;
    $("setup-progress").hidden = false;
    $("setup-label").textContent = "Starting the download…";
  }

  function gb(bytes) {
    return (bytes / 1e9).toFixed(1) + " GB";
  }

  function setupProgress(done, total) {
    const pct = total ? Math.floor((done / total) * 100) : 0;
    $("setup-fill").style.width = pct + "%";
    $("setup-progress").querySelector("[role=progressbar]").setAttribute("aria-valuenow", String(pct));
    $("setup-label").textContent = gb(done) + " of " + gb(total);
  }

  function setupFailed(text) {
    $("setup-error").textContent = text;
    $("setup-error").hidden = false;
    $("setup-start").disabled = false;
    $("setup-start").textContent = "Try again";
  }

  // ---------- chats ----------
  function renderChats(chats) {
    const list = $("chat-list");
    list.replaceChildren();
    for (const c of chats) {
      const item = el("div", "chat-item" + (c.id === current ? " active" : ""));
      item.dataset.id = c.id;
      const open = el("button", "open", c.title);
      open.type = "button";
      open.title = c.title;
      open.addEventListener("click", () => openChat(c.id));
      const del = el("button", "delete", "×");
      del.type = "button";
      del.setAttribute("aria-label", "Delete chat");
      del.addEventListener("click", (e) => deleteChat(e, c.id, del));
      item.append(open, del);
      list.append(item);
    }
    $("chats-heading").hidden = chats.length === 0;
  }

  async function deleteChat(e, id, button) {
    e.stopPropagation();
    if (!button.classList.contains("confirm")) {   // first click asks, second click deletes
      button.classList.add("confirm");
      button.textContent = "Delete?";
      setTimeout(() => { button.classList.remove("confirm"); button.textContent = "×"; }, 3000);
      return;
    }
    const left = await api().delete_chat(id);
    if (id === current) resetChat();
    renderChats(left);
  }

  function highlight() {
    document.querySelectorAll(".chat-item").forEach((i) =>
      i.classList.toggle("active", Number(i.dataset.id) === current));
  }

  async function openChat(id) {
    const msgs = await api().open_chat(id);
    current = id;
    live = null;
    showView("chat");
    clearMessages();
    msgs.forEach((m) => addMessage(m.role, m.content));
    highlight();
  }

  function newChat() {
    api().new_chat();
    resetChat();
    showView("chat");
    $("input").focus();
  }

  function resetChat() {
    current = null;
    live = null;
    clearMessages();
    highlight();
  }

  // ---------- messages ----------
  function clearMessages() {
    $("messages").replaceChildren(emptyNode);
    emptyNode.hidden = false;
  }

  function addMessage(role, text) {
    emptyNode.hidden = true;
    const m = el("div", "msg " + (role === "user" ? "user" : "assistant"));
    m.dir = "auto";
    if (role === "user") m.textContent = text;
    else m.innerHTML = renderMarkdown(text);   // safe: renderMarkdown escapes all HTML first
    $("messages").append(m);
    scrollDown();
    return m;
  }

  function addThinking() {
    const m = addMessage("assistant", "");
    m.classList.add("thinking");
    m.setAttribute("aria-label", "Writing a reply");
    m.append(el("i"), el("i"), el("i"));
    return m;
  }

  function insertCard(card) {
    if (live && live.el.isConnected) $("messages").insertBefore(card, live.el);
    else $("messages").append(card);
    scrollDown();
  }

  function scrollDown() {
    const box = $("messages");
    box.scrollTop = box.scrollHeight;
  }

  function grow() {
    const input = $("input");
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 168) + "px";
  }

  // ---------- sending and streaming ----------
  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    const id = await api().send(current, text);
    if (id === null || id === undefined) return;
    const isNew = current === null;
    current = id;
    $("input").value = "";
    grow();
    showView("chat");
    addMessage("user", text);
    live = { el: addThinking(), text: "", card: false };
    setBusy(true);
    if (isNew) renderChats((await api().state()).chats);
  }

  function setBusy(value) {
    busy = value;
    $("send").disabled = value;
  }

  async function poll() {
    let events;
    try {
      events = await api().poll();
    } catch (e) {
      events = [{ type: "error", chat_id: current, text: "Lost contact with the assistant. Restart the app." }];
    }
    events.forEach(handle);
    setTimeout(poll, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
  }

  function handle(ev) {
    const here = live && ev.chat_id === current;
    if (ev.type === "status") {
      renderStatus(ev.status);
    } else if (ev.type === "setup") {
      setupProgress(ev.done, ev.total);
    } else if (ev.type === "tools_done") {
      renderTools(ev.status, ev.errors);
      $("tools-note").textContent = Object.keys(ev.errors).length ? "" : "Done. Restart Homebird so it finds the new tools.";
    } else if (ev.type === "connect_say") {
      connectLine(ev.text);
    } else if (ev.type === "connect_ask") {
      askQuestion(ev);
    } else if (ev.type === "connect_done") {
      connectDone(ev);
    } else if (ev.type === "setup_error") {
      setupFailed(ev.text);
    } else if (ev.type === "token" && here) {
      live.text += ev.text;
      live.el.classList.remove("thinking");
      live.el.removeAttribute("aria-label");
      live.el.innerHTML = renderMarkdown(live.text);   // safe: escaped first
      scrollDown();
    } else if (ev.type === "approval" && here) {
      insertCard(approvalCard(ev));
    } else if (ev.type === "card" && here) {
      live.card = true;
      insertCard(resultCard(ev.kind, ev.text));
    } else if (ev.type === "done") {
      if (here) finish(ev.text);
      setBusy(false);
    } else if (ev.type === "error") {
      if (here) { live.el.replaceWith(resultCard("error", ev.text)); live = null; }
      setBusy(false);
    }
  }

  function finish(text) {
    if (!live.text) {
      if (live.card) live.el.remove();          // the card already says what happened
      else {
        live.el.classList.remove("thinking");
        live.el.innerHTML = renderMarkdown(text);   // safe: escaped first
      }
    }
    live = null;
  }

  // ---------- cards ----------
  function approvalCard(ev) {
    const m = ev.text.match(/^([\s\S]*?)\s*\(details: ([\s\S]*)\)$/);
    const why = m ? m[1] : ev.text;
    const card = el("div", "approval");
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", "Approval needed");
    card.append(el("p", "title", "Approve this action?"), el("p", "why", why));
    if (m && m[2]) card.append(el("pre", "details", m[2]));
    if (ev.warning) {
      card.append(el("p", "warning",
        "This chat has read outside content, like an email or file. Check the details before you allow it."));
    }
    const row = el("div", "actions");
    const deny = el("button", "deny", "Deny");
    const allow = el("button", "allow", "Allow");
    deny.type = allow.type = "button";
    const decide = (yes) => {
      api().answer(ev.id, yes);
      deny.disabled = allow.disabled = true;
      card.classList.add("answered");
      row.prepend(el("span", "outcome", yes ? "Allowed" : "Denied"));
    };
    deny.addEventListener("click", () => decide(false));
    allow.addEventListener("click", () => decide(true));
    row.append(deny, allow);
    card.append(row);
    return card;
  }

  const CARDS = {
    blocked: ["Blocked", "Nothing was sent. This is recorded in What left my computer."],
    declined: ["Declined", "Nothing was sent."],
    failed: ["Didn't go through", ""],
    error: ["Couldn't answer", ""],
    hidden: ["Hidden instructions ignored",
             "What it read gives orders to the assistant. Homebird treats it as information only: nothing is sent, shared or changed because of it without your OK."],
  };

  function resultCard(kind, text) {
    const [title, note] = CARDS[kind] || ["Notice", ""];
    const card = el("div", "card " + kind);
    card.setAttribute("role", "status");
    const body = kind === "blocked" ? text.replace(/^blocked\s+/i, "") : kind === "hidden" ? "\u201C" + text + "\u201D" : text;
    card.append(el("p", "title", title), el("p", kind === "hidden" ? "quote" : "", body));
    if (note) card.append(el("p", "note", note));
    return card;
  }

  // ---------- other pages ----------
  function showView(name) {
    if (name !== "setup" && lastStatus && lastStatus.setup === "download") name = "setup";  // nothing works until then
    for (const v of ["chat", "setup", "activity", "settings"]) $("view-" + v).hidden = v !== name;
    $("open-activity").classList.toggle("active", name === "activity");
    $("open-settings").classList.toggle("active", name === "settings");
  }

  const LINE = /^(\S+ \S+) ([^:]+): (.+?) - (done|approved|declined|blocked|failed)\. Data shared: ([\s\S]*)$/;
  const OUTCOMES = { done: "Done", approved: "Approved", declined: "Declined", blocked: "Blocked", failed: "Failed" };

  async function openActivity() {
    showView("activity");
    const lines = await api().activity();
    const list = $("activity-list");
    list.replaceChildren();
    if (!lines.length) {
      list.append(el("li", "empty-line", "Nothing yet. Actions appear here when the assistant uses your apps."));
      return;
    }
    for (const line of lines) {
      const m = line.match(LINE);
      if (!m) { list.append(el("li", "", line)); continue; }
      const li = el("li", "row " + m[4]);
      li.append(
        el("span", "what", m[2] + ": " + m[3].replace(/_/g, " ")),
        el("span", "outcome", OUTCOMES[m[4]]),
        el("span", "when", m[1]),
        el("span", "shared", m[4] === "blocked"
          ? "Nothing was sent. Reason: " + m[5].replace(/^blocked [^:]+: [^:]+: /, "")
          : "Data shared: " + m[5]),
      );
      list.append(li);
    }
  }

  // ---------- browser and media tools: nothing is downloaded until the button is pressed ----------
  const TOOLS = {
    chrome: "Google Chrome (the browser the assistant drives, about 100 MB)",
    ffmpeg: "ffmpeg (reads video, about 150 MB)",
    tesseract: "Tesseract (reads text in photos and scans, about 50 MB)",
    whisper: "The speech model (hears what is said in videos, about 500 MB)",
    pictures: "The picture model (makes pictures from a description, about 1.9 GB)",
  };
  let confirmClear = false;

  function renderTools(status, errors) {
    const missing = Object.keys(TOOLS).filter((k) => !status[k]);
    const list = $("tools-missing");
    list.replaceChildren(...missing.map((k) => el("li", "", (errors && errors[k] ? "Could not finish: " : "") + TOOLS[k])));
    $("tools-lead").textContent = missing.length
      ? "These will be downloaded and installed from the internet when you press the button:"
      : "Everything is installed.";
    $("tools-setup").hidden = !missing.length;
    $("tools-setup").disabled = false;
    const failed = Object.entries(errors || {});
    $("tools-error").hidden = !failed.length;
    $("tools-error").textContent = failed.map(([k, v]) => k + ": " + v).join(" ");
  }

  async function showTools() {
    renderTools(await api().tools_status(), null);
  }

  async function startToolsSetup() {
    $("tools-setup").disabled = true;
    $("tools-note").textContent = "Downloading and installing. This can take several minutes…";
    if (!(await api().start_tools_setup())) { $("tools-note").textContent = ""; showTools(); }
  }

  async function clearSignin() {
    if (!confirmClear) {  // a second click confirms
      confirmClear = true;
      $("clear-signin").textContent = "Click again to delete saved sign-ins";
      return;
    }
    confirmClear = false;
    $("clear-signin").textContent = "Clear saved sign-in";
    const ok = await api().clear_signin();
    $("signin-note").textContent = ok ? "Saved sign-ins deleted." : "Couldn't delete them. Close the browser window and try again.";
  }

  // ---------- folders the assistant may use ----------
  async function showFolders() {
    renderFolders(await api().folders());
  }

  function renderFolders(r) {
    $("workspace-path").textContent = r.workspace;
    $("folder-list").replaceChildren(...r.folders.map((path) => {
      const li = el("li");
      const remove = el("button", "", "Remove");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove " + path);
      remove.addEventListener("click", async () => renderFolders(await api().remove_folder(path)));
      li.append(el("span", "path", path), remove);
      return li;
    }));
    $("folder-note").textContent = r.error || (r.folders.length ? "" : "No folders besides the one for new files.");
  }

  async function addFolder() {
    renderFolders(await api().choose_folder());   // Windows' folder picker
  }

  // ---------- saved sign-ins: the page sends a password once and never gets one back ----------
  const confirmForget = {};

  async function showLogins() {
    renderLogins(await api().passwords());
  }

  function renderLogins(r) {
    $("login-list").replaceChildren(...r.logins.map((l) => {
      const li = el("li");
      const forget = el("button", "", "Remove");
      forget.type = "button";
      forget.setAttribute("aria-label", "Remove the sign-in for " + l.site);
      forget.addEventListener("click", async () => {
        if (!confirmForget[l.site]) {   // a second click removes it
          confirmForget[l.site] = true;
          forget.textContent = "Click again to remove";
          return;
        }
        delete confirmForget[l.site];
        renderLogins(await api().remove_password(l.site));
      });
      li.append(el("span", "path", l.site + (l.username ? "  ·  " + l.username : "")), forget);
      return li;
    }));
    $("login-note").textContent = r.error || (r.logins.length ? "" : "No sign-ins saved.");
  }

  async function saveLogin(e) {
    e.preventDefault();
    const pass = $("login-pass");
    const r = await api().save_password($("login-site").value, $("login-user").value, pass.value);
    pass.value = "";   // never left in the page
    if (!r.error) { $("login-site").value = ""; $("login-user").value = ""; }
    renderLogins(r);
  }

  // ---------- apps connected from Settings ----------
  let connecting = null;   // id of the app being connected
  let questionId = null;
  const confirmDisconnect = {};

  async function showApps() {
    renderApps(await api().apps());
  }

  function renderApps(list) {
    $("app-list").replaceChildren(...list.map((a) => {
      const li = el("li");
      const info = el("div", "app");
      info.append(el("strong", "", a.name), el("small", "", a.help));
      const actions = el("div", "actions");
      if (a.connected) {
        actions.append(el("span", "on", "Connected"));
        const b = button(confirmDisconnect[a.id] ? "Click again to disconnect" : "Disconnect", async () => {
          if (!confirmDisconnect[a.id]) { confirmDisconnect[a.id] = true; return renderApps(await api().apps()); }
          delete confirmDisconnect[a.id];
          renderApps(await api().disconnect(a.id));
        });
        actions.append(b);
      } else {
        actions.append(button("Connect", () => startConnect(a)));
        if (a.file) actions.append(button("Choose sign-in file…", async () => {
          const file = await api().choose_file();
          if (file) startConnect(a, file);
        }));
      }
      actions.querySelectorAll("button").forEach((b) => { b.disabled = !!connecting; });
      li.append(info, actions);
      return li;
    }));
  }

  function button(text, onClick) {
    const b = el("button", "", text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  async function startConnect(app, file) {
    if (connecting) return;
    if (!(await api().connect(app.id, file || null))) return;
    connecting = app.id;
    $("connect-log").replaceChildren(el("li", "", "Connecting " + app.name + "…"));
    $("connect-form").hidden = true;
    $("connect-stop").hidden = false;
    $("connect-panel").hidden = false;
    showApps();
  }

  function connectLine(text) {
    $("connect-log").append(el("li", "", text));
  }

  function askQuestion(ev) {
    questionId = ev.id;
    $("connect-question").textContent = ev.text;
    const input = $("connect-input");
    input.type = ev.hidden ? "password" : "text";   // secrets are never shown
    input.value = "";
    $("connect-form").hidden = false;
    input.focus();
  }

  async function answerQuestion(e) {
    e.preventDefault();
    if (questionId == null) return;
    const id = questionId, text = $("connect-input").value;
    questionId = null;
    $("connect-input").value = "";
    $("connect-form").hidden = true;
    await api().connect_answer(id, text);
  }

  function connectDone(ev) {
    connecting = null;
    questionId = null;
    $("connect-form").hidden = true;
    $("connect-stop").hidden = true;
    connectLine(ev.ok ? "Connected. The assistant is restarting its apps; this takes a few seconds."
                      : "Not connected. Nothing was changed.");
    showApps();
  }

  async function saveSettings(patch) {
    applySettings(await api().save_settings(patch));
  }

  // "system" follows Windows: WebView2 reports the Windows app mode as prefers-color-scheme
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  let themeChoice = "system";

  function applySettings(s) {
    themeChoice = ["light", "dark", "system"].includes(s.theme) ? s.theme : "system";
    applyTheme();
    $("language").value = s.language;
    $("keep-signed-in").checked = !!s.keep_signed_in;
    document.querySelectorAll("[data-theme-choice]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.themeChoice === themeChoice)));
  }

  function applyTheme() {
    const shown = themeChoice === "system" ? (systemDark.matches ? "dark" : "light") : themeChoice;
    document.documentElement.dataset.theme = shown;
    const label = shown === "dark" ? "Switch to light theme" : "Switch to dark theme";
    $("theme-toggle").setAttribute("aria-label", label);
    $("theme-toggle").title = label;
  }

  // pywebview fills in window.pywebview.api once it is ready
  if (window.pywebview && window.pywebview.api && window.pywebview.api.state) init();
  else window.addEventListener("pywebviewready", init, { once: true });
})();
