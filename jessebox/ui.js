// Small building blocks shared by every screen and game.
// Player text only ever goes through "text", which can't become HTML.
window.Jessebox = { games: {} };

(function (J) {
  "use strict";

  // el("p", { class: "soft", text: "Hi" }, child, child...)
  J.el = function (tag, options, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(options || {})) {
      if (key === "text") node.textContent = value;
      else if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (typeof value === "boolean") node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.filter(Boolean));
    return node;
  };

  // Storage that survives reloads. Falls back to memory in private windows that block it.
  // "?player=2" keeps a separate identity, for testing several players in one browser.
  const params = new URLSearchParams(location.search);
  const prefix = "jessebox" + (params.get("player") || "") + ":";
  const memory = {};
  J.store = {
    get(key) {
      try { return JSON.parse(localStorage.getItem(prefix + key)); }
      catch (e) { return key in memory ? memory[key] : null; }
    },
    set(key, value) {
      memory[key] = value;
      try {
        if (value === null) localStorage.removeItem(prefix + key);
        else localStorage.setItem(prefix + key, JSON.stringify(value));
      } catch (e) { /* memory has it */ }
    }
  };

  let toastTimer;
  J.toast = function (message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
  };

  // Hands a text to the phone as a file.
  J.download = function (name, text) {
    // The mark at the start tells Notepad and phones that this is UTF-8.
    const url = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" }));
    const link = J.el("a", { href: url, download: name + ".txt" });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  J.icons = [];
  J.loadIcons = async function () {
    const response = await fetch("icons/icons.json", { cache: "no-cache" });
    J.icons = await response.json();
  };
  // Not in the list, so nobody else can pick it.
  const claudeIcon = { id: "claude", file: "ClaudeIcon.png", color: "#C15F3C" };
  // What the players picked, by icon. Someone who left keeps theirs, so their old haikus don't change.
  J.iconColors = {};
  J.icon = function (id, extraClass) {
    const icon = id === claudeIcon.id ? claudeIcon : J.icons.find(i => i.id === id);
    const image = J.el("img", { class: "icon " + (extraClass || ""), alt: "" });
    if (icon) {
      image.src = icon === claudeIcon ? icon.file : "icons/" + encodeURIComponent(icon.file);
      image.style.background = J.iconColors[id] || icon.color;
    }
    return image;
  };

  // ---------------------------------------------------------------- Emoji pictures

  // All of them come in one file, so none has to load in the middle of a game.
  // tools/update-emoji.ps1 explains what is in it.
  const EMOJI_RETRY_MS = 3000;
  const emojiUrls = {};
  let emojiIndex = null;
  let emojiPack = null;
  let emojiWaiting = new Map(); // images made before the file was here

  J.loadEmoji = async function () {
    while (!emojiPack) {
      try {
        const response = await fetch("emoji/twemoji.bin");
        if (!response.ok) throw new Error(String(response.status));
        const bytes = await response.arrayBuffer();
        const size = new DataView(bytes).getUint32(0, true);
        emojiIndex = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, size)));
        emojiPack = new Blob([bytes]).slice(4 + size);
      } catch (e) {
        await new Promise(resolve => setTimeout(resolve, EMOJI_RETRY_MS));
      }
    }
    emojiWaiting.forEach((id, image) => J.setEmoji(image, id));
    emojiWaiting = new Map();
  };

  // IDs are the character codes in hex, like "1f468-200d-1f680".
  J.setEmoji = function (image, id) {
    image.alt = id ? String.fromCodePoint(...id.split("-").map(code => parseInt(code, 16))) : "";
    if (!emojiPack) { emojiWaiting.set(image, id); return; }
    const place = id && emojiIndex[id];
    if (!place) { image.removeAttribute("src"); return; }
    if (!emojiUrls[id])
      emojiUrls[id] = URL.createObjectURL(emojiPack.slice(place[0], place[0] + place[1], "image/png"));
    image.src = emojiUrls[id];
  };

  J.emoji = function (id) {
    const image = J.el("img", { class: "emoji", alt: "", draggable: "false" });
    J.setEmoji(image, id);
    return image;
  };

  // ---------------------------------------------------------------- Fixed screens

  // Makes the current screen exactly as tall as what is visible, also with the keyboard open, so
  // only its own lists scroll. The next screen starts out normal again.
  J.fitScreen = function () { document.body.classList.add("fitted"); };

  function measure() {
    const visible = window.visualViewport;
    const style = document.documentElement.style;
    style.setProperty("--view-height", (visible ? visible.height : window.innerHeight) + "px");
    style.setProperty("--view-top", (visible ? visible.offsetTop : 0) + "px");
  }
  if (window.visualViewport) {
    visualViewport.addEventListener("resize", measure);
    visualViewport.addEventListener("scroll", measure);
  }
  window.addEventListener("resize", measure);
  measure();

  // A text box with a submit button. Keeps what's typed on this phone and sends drafts,
  // so neither a reload nor running out of time loses it.
  // Returns { update } to call with every new view.
  J.textInput = function (api, options) {
    const draftKey = "draft";
    const saved = J.store.get(draftKey);
    const box = J.el("textarea", {
      rows: "3", maxlength: String(options.maxLength), "aria-label": options.label,
      placeholder: options.placeholder || "", autocomplete: "off", enterkeyhint: "send"
    });
    box.value = saved && saved.phaseId === api.phaseId ? saved.text : options.draft || "";
    const count = J.el("span", { class: "soft" });
    const button = J.el("button", { text: "Submit", onclick: submit });
    const status = J.el("p", { class: "soft", role: "status" });

    function showCount() { count.textContent = box.value.length + " / " + options.maxLength; }
    function submit() {
      const text = box.value.trim();
      if (!text) { J.toast("Type something first."); return; }
      api.act(options.action, { text });
    }
    box.addEventListener("input", () => {
      showCount();
      J.store.set(draftKey, { phaseId: api.phaseId, text: box.value });
      api.draft({ text: box.value });
    });
    box.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submit(); }
    });
    showCount();
    // Restored text the server may never have received.
    if (box.value && box.value !== options.draft) api.draft({ text: box.value });

    // Ready to type right away. Not on phones, where it would pop up the keyboard over the question.
    function focus() {
      if (box.disabled || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      box.focus({ preventScroll: true });
      box.setSelectionRange(box.value.length, box.value.length);
    }

    options.container.append(box, count, button, status);
    let wasDisabled = true;
    return {
      update(done) {
        const pending = api.isPending(options.action);
        box.disabled = button.disabled = !!(done || pending);
        // At the start, and after a refused answer.
        if (wasDisabled && !box.disabled) focus();
        wasDisabled = box.disabled;
        status.textContent = done ? "Got it! Waiting for the others." : pending ? "Sending..." : "";
      }
    };
  };

  // A list of choices where one tap votes. Choices: [{ id, text, mine }]
  J.voteList = function (api, options) {
    const buttons = options.choices.map(choice => {
      const button = J.el("button", {
        class: "choice", text: choice.text,
        onclick: () => api.act(options.action, { entryId: choice.id })
      });
      if (choice.mine) button.append(J.el("small", { text: "Yours" }));
      return { choice, button };
    });
    const status = J.el("p", { class: "soft", role: "status" });
    options.container.append(J.el("div", { class: "choices" }, ...buttons.map(b => b.button)), status);
    return {
      update(done, myVote) {
        const pending = api.isPending(options.action);
        const picked = myVote || (pending && pending.data.entryId);
        for (const { choice, button } of buttons) {
          button.disabled = done || !!pending || choice.mine;
          button.classList.toggle("picked", choice.id === picked);
        }
        status.textContent = done ? "Vote's in! Waiting for the others." : pending ? "Sending..." : "";
      }
    };
  };

  // For the end of a game. Its own results are marked in the list.
  // boards: [{ id, title }] for a game with more than one.
  J.leaderboardButton = function (api, view, boards) {
    return J.el("button", { text: "Leaderboard", onclick: () => api.showLeaderboard(view.savedName, boards) });
  };

  J.scoreList = function (scores, myId) {
    return J.el("ol", { class: "scores" }, ...scores.map(row =>
      J.el("li", { class: row.playerId === myId ? "you" : "" },
        J.el("span", { text: String(row.rank) }),
        J.icon(row.iconId),
        J.el("span", { class: "name", text: row.name }),
        J.el("span", { class: "points", text: String(row.score) }))));
  };
})(window.Jessebox);
