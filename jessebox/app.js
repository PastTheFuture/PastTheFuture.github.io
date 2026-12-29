// Decides which screen to show. The server's snapshot is the only source of truth.
(function (J) {
  "use strict";

  const el = J.el;
  const screen = document.getElementById("screen");
  const banner = document.getElementById("banner");
  const header = document.getElementById("header");
  const clock = document.getElementById("clock");

  let connection = null;
  let snapshot = null;
  let mountedKey = null;
  let updateScreen = null;
  let deadline = 0;    // on this phone's own steady clock
  let resumeAt = 0;
  let lostSince = 0;
  let reading = null; // {} for the past games, { boards, id, game } for a leaderboard

  // ---------------------------------------------------------------- Showing screens

  // Builds a screen when the key changes, otherwise only updates it.
  function show(key, middle, build) {
    if (key === mountedKey) return;
    mountedKey = key;
    screen.replaceChildren();
    document.body.classList.remove("fitted"); // until the new screen asks for it
    screen.classList.toggle("middle", middle);
    updateScreen = build(screen) || null;
    window.scrollTo(0, 0);
  }

  function showMessage(key, title, text, buttonText, onclick) {
    header.hidden = true;
    show(key, true, c => {
      c.append(el("h1", { text: title }), el("p", { class: "soft", text }));
      if (buttonText) c.append(el("button", { text: buttonText, onclick }));
    });
  }

  // The version shows whether an upload has reached this phone yet.
  function footer() {
    return el("p", { class: "footer" },
      el("a", { href: "icons/credits.txt", target: "_blank", rel: "noopener", text: "Icon credits" }),
      el("a", { href: "emoji/credits.txt", target: "_blank", rel: "noopener", text: "Emoji: Twemoji, CC-BY 4.0" }),
      el("span", { text: "Version " + window.JESSEBOX_VERSION + " (" + window.JESSEBOX_BUILD + ")" }));
  }

  function showAddress(error) {
    header.hidden = true;
    banner.hidden = true;
    mountedKey = null;
    show("address", false, c => {
      const box = el("input", {
        id: "address", type: "text", inputmode: "text", autocomplete: "off", autocapitalize: "off",
        spellcheck: "false", placeholder: "some random words here"
      });
      const message = el("p", { class: "error", role: "alert", text: error || "" });
      const go = () => {
        const address = J.parseAddress(box.value);
        if (address) connect(address);
        else message.textContent = "That isn't a game address. Type the yellow words from the host screen.";
      };
      box.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
      c.append(
        el("h1", { text: "Jessebox" }),
        el("label", { for: "address", text: "Game address" }), box, message,
        el("button", { text: "Connect", onclick: go }),
        el("p", { class: "soft", text: "Paste the link you were sent, or type the yellow words from the host screen." }),
        footer());
    });
  }

  function showJoin() {
    show("join", false, c => {
      let picked = J.store.get("icon");
      // Without a color of their own, players get the icon's, or the closest one that's free.
      let ownColor = J.store.get("color"), color = null;
      const swatches = snapshot.colors.map((value, i) => {
        const swatch = el("button", { "aria-label": "Color " + (i + 1), onclick: () => { ownColor = value; refresh(snapshot); } });
        swatch.style.backgroundColor = value;
        return swatch;
      });
      const name = el("input", {
        id: "name", type: "text", maxlength: String(connection.nameMaxLength), autocomplete: "off", enterkeyhint: "done"
      });
      name.value = J.store.get("name") || "";
      const message = el("p", { class: "error", role: "alert" });
      const button = el("button", { text: "Join", onclick: join });
      const tiles = J.icons.map(icon => el("button", {
        "aria-label": icon.name, title: icon.name,
        onclick: () => { picked = icon.id; refresh(snapshot); }
      }, J.icon(icon.id)));

      async function join() {
        message.textContent = "";
        if (!name.value.trim()) { message.textContent = "Enter a name first."; name.focus(); return; }
        if (!picked) { message.textContent = "Pick an icon first."; return; }
        button.disabled = true;
        J.store.set("name", name.value.trim());
        J.store.set("icon", picked);
        J.store.set("color", ownColor);
        const result = await connection.join(name.value, picked, color);
        button.disabled = false;
        if (!result.ok) message.textContent = result.error;
      }

      function refresh(s) {
        const taken = s.takenIcons || [];
        if (taken.includes(picked)) picked = null;
        J.icons.forEach((icon, i) => {
          tiles[i].disabled = taken.includes(icon.id);
          tiles[i].setAttribute("aria-pressed", String(icon.id === picked));
        });

        const free = s.colors.filter(c => !s.takenColors.includes(c));
        const icon = J.icons.find(i => i.id === picked);
        color = free.includes(ownColor) ? ownColor : closest(ownColor || (icon ? icon.color : s.colors[0]), free);
        s.colors.forEach((value, i) => {
          swatches[i].disabled = !free.includes(value);
          swatches[i].setAttribute("aria-pressed", String(value === color && !!(icon || ownColor)));
        });
        // The picked icon shows how it's going to look. The others keep their own colors.
        J.icons.forEach((icon, i) => {
          tiles[i].firstChild.style.background = icon.id === picked ? color : icon.color;
        });
      }

      c.append(
        el("h1", { text: "Join the game" }),
        el("label", { for: "name", text: "Your name" }), name,
        el("label", { text: "Your icon" }), el("div", { class: "icon-grid" }, ...tiles),
        el("label", { text: "Your color" }), el("div", { class: "color-grid" }, ...swatches),
        message, button, footer());
      return refresh;
    });
  }

  function closest(color, colors) {
    const parts = c => [1, 3, 5].map(i => parseInt(c.substr(i, 2), 16));
    const wanted = parts(color);
    const distance = c => parts(c).reduce((sum, part, i) => sum + (part - wanted[i]) ** 2, 0);
    return colors.reduce((best, c) => distance(c) < distance(best) ? c : best);
  }

  function showLobby(waiting) {
    show(waiting ? "waiting" : "lobby", true, c => {
      const count = el("p", { class: "soft" });
      c.append(J.icon(snapshot.you.iconId, "big"), el("h1", { text: "You're in!" }));
      if (waiting) {
        c.append(el("p", { class: "soft", text: "A game is already going. You'll be in the next one." }), pastButton());
        return;
      }
      c.append(el("p", { class: "soft", text: "The host will start the game soon." }), count, pastButton(),
        el("button", { class: "quiet", text: "Change name, icon or color", onclick: () => connection.leave() }));
      return s => { count.textContent = s.playerCount + " / " + s.playerCap + " players"; };
    });
  }

  function pastButton() {
    return el("button", { class: "quiet", text: "Past games", onclick: () => { reading = {}; render(); } });
  }

  // A list with a text behind every entry: the past games, or the best results of one game.
  function showReading() {
    const board = reading.id ? reading : null;
    show(board ? "board" : "past", false, c => {
      const title = el("h1", { text: board ? "Leaderboard" : "Past games" });
      const back = el("button", { class: "quiet" });
      const content = el("div", { class: "past" });
      const tabs = el("div", { class: "board-tabs" });
      c.append(title, back, tabs, content);

      async function load(request, showResult) {
        content.replaceChildren(el("p", { class: "soft", text: "Loading..." }));
        window.scrollTo(0, 0);
        try {
          const result = await request;
          if (content.isConnected) showResult(result);
        } catch (e) {
          content.replaceChildren(el("p", { class: "soft", text: "Couldn't load that. Go back and try again." }));
        }
      }

      function list() {
        title.hidden = false;
        tabs.replaceChildren(...(board && board.boards || []).map(b =>
          el("button", { class: b.id === board.id ? "" : "quiet", text: b.title, onclick: () => { board.id = b.id; list(); } })));
        back.textContent = board ? "Back" : "Back to the lobby";
        back.onclick = () => { reading = null; render(); };
        load(board ? connection.leaderboard(board.id) : connection.pastGames(), entries => {
          content.replaceChildren(...entries.map(board ? boardRow : name =>
            el("button", { class: "choice", text: name, onclick: () => open(name) })));
          if (!entries.length) content.append(el("p", { class: "soft", text: board ? "No results yet." : "No finished games yet." }));
        });
      }

      function boardRow(row) {
        const icon = J.icon(row.iconId);
        icon.style.background = row.color; // the one they had back then
        const [year, month, day] = row.game.slice(0, 10).split("-");
        const date = new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
        const mine = row.game === board.game && row.name === snapshot.you.name;
        return el("button", { class: "choice board-row" + (mine ? " you" : ""), onclick: () => open(row.game) },
          el("span", { text: String(row.rank) }), icon,
          el("span", { class: "name" }, el("span", { text: row.name }), el("small", { text: row.detail ? date + ", " + row.detail : date })),
          el("span", { class: "points", text: String(row.score) }));
      }

      function open(name) {
        title.hidden = true;
        tabs.replaceChildren();
        back.textContent = "Back to the list";
        back.onclick = list;
        load(connection.pastGame(name), text => {
          if (text === null) {
            content.replaceChildren(el("p", { class: "soft", text: "That game isn't saved anymore." }));
            return;
          }
          content.replaceChildren(
            el("button", { text: "Download as a text file", onclick: () => J.download(name, text) }),
            el("div", { class: "past-text", text }));
        });
      }

      list();
    });
  }

  function showGame() {
    const s = snapshot;
    show("game:" + s.phaseId + ":" + s.screen, false, c => {
      const phaseId = s.phaseId;
      const api = {
        phaseId,
        act: (type, data, onResult, keepDraft) => connection.act(phaseId, type, data, onResult, keepDraft),
        draft: (data, gapMs) => connection.draft(phaseId, data, gapMs),
        fileUrl: path => connection.address + path, // straight from the game server
        clockLeft,
        // game: the one that just ended, to mark this player's result
        showLeaderboard: (game, boards) => { reading = { boards, id: boards ? boards[0].id : s.gameId, game }; render(); },
        isPending: type => connection.pending(phaseId, type)
      };
      const update = J.games[s.gameId].create(s.screen, c, api, s.view, s.you);
      return latest => update(latest.view, latest.you, latest);
    });
  }

  function render() {
    const s = snapshot;
    if (!s) return;
    header.hidden = !s.you;
    Object.assign(J.iconColors, s.iconColors);
    if (s.you) document.getElementById("me").replaceChildren(J.icon(s.you.iconId), el("span", { text: s.you.name }));

    // The end of a game waits for the host, so there is time to read.
    if (s.stage !== "lobby" && s.stage !== "waiting" && s.screen !== "final") reading = null;
    if (s.stage === "join") showJoin();
    else if (reading) showReading();
    else if (s.stage === "lobby") showLobby(false);
    else if (s.stage === "waiting") showLobby(true);
    else showGame();

    if (updateScreen) updateScreen(s);
    renderBanner();
    renderClock();
  }

  // ---------------------------------------------------------------- Banner and clock

  function renderBanner() {
    if (!connection || !snapshot) { banner.hidden = true; return; }
    let text = "";
    let button = null;
    if (!connection.online) {
      text = "Reconnecting...";
      // The tunnel may have been restarted with a new address.
      if (performance.now() - lostSince > 20000 && !servedByGame())
        button = el("button", { text: "New address", onclick: () => { connection.stop(); snapshot = null; showAddress(); } });
    } else if (snapshot.pause.paused) {
      const seconds = Math.ceil((resumeAt - performance.now()) / 1000);
      if (resumeAt && seconds > 0) text = "Back in " + seconds + "...";
      else if (snapshot.pause.waitingFor) text = "Paused until " + snapshot.pause.waitingFor + " is back";
      else text = snapshot.pause.auto ? "Paused while people reconnect" : "Paused by the host";
    }
    banner.hidden = !text;
    if (banner.dataset.text !== text + !!button) {
      banner.dataset.text = text + !!button;
      banner.replaceChildren(el("span", { text }));
      if (button) banner.append(button);
    }
  }

  // What the clock has left right now, in milliseconds.
  function clockLeft() {
    const timer = snapshot.timer;
    return timer.running ? Math.max(0, deadline - performance.now()) : timer.remainingMs;
  }

  function renderClock() {
    const timer = snapshot && snapshot.timer;
    clock.hidden = !timer || !timer.active;
    if (clock.hidden) return;
    // Offline, the server has probably paused, so freeze instead of counting down wrongly.
    if (!connection.online) { clock.classList.add("stopped"); return; }
    const seconds = Math.ceil(clockLeft() / 1000);
    clock.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    clock.classList.toggle("low", seconds <= 10);
    clock.classList.toggle("stopped", !timer.running);
  }

  setInterval(() => { renderBanner(); renderClock(); }, 250);

  // Watching the stream means not touching the phone, so ask it to stay on.
  let wakeLock = null;
  async function keepAwake() {
    if (!("wakeLock" in navigator) || document.hidden || !snapshot || !snapshot.you) return;
    if (wakeLock && !wakeLock.released) return;
    try { wakeLock = await navigator.wakeLock.request("screen"); } catch (e) { /* not allowed here */ }
  }
  document.addEventListener("visibilitychange", keepAwake);
  document.addEventListener("click", keepAwake);

  // ---------------------------------------------------------------- Connecting

  // True when the game server itself handed out this page, so there's no address to ask for.
  function servedByGame() {
    return /\.trycloudflare\.com$/.test(location.hostname)
      || ["localhost", "127.0.0.1"].includes(location.hostname);
  }

  function connect(address) {
    if (connection) connection.stop();
    snapshot = null;
    lostSince = performance.now();

    if (!servedByGame()) {
      // Keep the address in the URL, so a refresh reconnects by itself.
      const url = new URL(location.href);
      url.searchParams.set("server", address);
      history.replaceState(null, "", url);
    }

    showMessage("connecting", "Connecting...", new URL(address).host, servedByGame() ? null : "Different address",
      () => { connection.stop(); showAddress(); });

    connection = new J.Connection(address, {
      onSnapshot(s) {
        const now = performance.now();
        snapshot = s;
        deadline = now + s.timer.remainingMs;
        resumeAt = s.pause.resumeInMs ? now + s.pause.resumeInMs : 0;
        render();
        keepAwake();
      },
      onOnline(online) {
        if (!online) lostSince = performance.now();
        renderBanner();
      },
      onPending() { if (updateScreen && snapshot && snapshot.stage === "game") updateScreen(snapshot); },
      onOutdated() {
        snapshot = null;
        banner.hidden = true;
        showMessage("outdated", "Time to refresh", "This page is out of date. If refreshing doesn't help, wait a minute and try again.",
          "Refresh", () => location.reload());
      },
      onReplaced() {
        snapshot = null;
        banner.hidden = true;
        showMessage("replaced", "Open somewhere else", "You're playing in another tab.",
          "Play here", () => connect(address));
      },
      onKicked() {
        J.toast("The host removed you from the room.");
        connect(address);
      }
    });
  }

  async function start() {
    showMessage("loading", "Jessebox", "Loading...");
    try {
      await J.loadIcons();
    } catch (e) {
      showMessage("failed", "Couldn't load the page", "Check your connection and try again.", "Refresh", () => location.reload());
      return;
    }
    J.loadEmoji(); // goes on in the background
    const wanted = new URLSearchParams(location.search).get("server");
    const address = J.parseAddress(wanted);
    if (address) connect(address);
    else if (servedByGame() && !wanted) connect(location.origin);
    else showAddress(wanted ? "That link has a bad game address. Paste the one the host sent you." : "");
  }

  start();
})(window.Jessebox);
