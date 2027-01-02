// Views for the emoji game.
(function (J) {
  "use strict";

  const GUESS_GAP_MS = 1100; // the server allows about one per second
  const HISTORY_RETRY_MS = 3000;
  const NEAR_BOTTOM_PX = 60;

  // ---------------------------------------------------------------- The conversation

  // Clues and guesses as chat bubbles, own ones on the right. Follows new messages, unless
  // someone is reading back. Options: { myId, api, onTap(message, row) }
  function thread(options) {
    const list = J.el("div", { class: "thread-list", role: "log" });
    const box = J.el("div", { class: "thread-box" }, list);
    const jump = J.el("button", { class: "new-messages", text: "New messages \u2193", onclick: toBottom });
    const node = J.el("div", { class: "thread" }, box, jump);
    const rows = new Map(); // message number -> { message, row, badge }
    let atBottom = true;
    let pressed = false;
    let held = false;
    let askedAt = -HISTORY_RETRY_MS;
    jump.hidden = true;

    function toBottom() {
      box.scrollTop = box.scrollHeight;
      atBottom = true;
      jump.hidden = true;
    }

    box.addEventListener("scroll", () => {
      atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM_PX;
      if (atBottom) jump.hidden = true;
    });
    // New messages may not move a bubble away from under a finger.
    box.addEventListener("pointerdown", () => { pressed = true; });
    for (const type of ["pointerup", "pointercancel"]) {
      box.addEventListener(type, () => setTimeout(() => { pressed = false; follow(); })); // after the click
    }

    function follow() {
      if (atBottom && !pressed && !held) toBottom();
    }

    // The keyboard opened or closed.
    new ResizeObserver(follow).observe(box);

    function build(message) {
      const mine = message.from.id === options.myId;
      const badge = J.el("span", { class: "reaction" });
      badge.hidden = true;
      const bubble = J.el(options.onTap && message.text !== null ? "button" : "div",
        { class: "bubble" + (message.emoji ? " clue" : "") },
        ...(message.emoji ? message.emoji.map(id => J.emoji(id)) : [J.el("span", { text: message.text })]), badge);
      const row = J.el("div", { class: "message" + (mine ? " mine" : "") },
        !mine && J.icon(message.from.iconId),
        J.el("div", { class: "said" }, !mine && J.el("small", { text: message.from.name }), bubble));
      if (bubble.tagName === "BUTTON") bubble.addEventListener("click", () => options.onTap(message, row));
      return { message, row, badge, reaction: null };
    }

    return {
      node, toBottom,
      // Keeps the list still while something in it is being used.
      hold(on) {
        held = on;
        if (on) jump.hidden = true; // it could cover what is being used
        follow();
      },
      get messages() { return [...rows.values()].map(r => r.message); },
      update(view) {
        const newest = Math.max(0, ...rows.keys());
        const oldHeight = box.scrollHeight;
        let added = false;
        let older = false;
        for (const message of view.messages) {
          if (rows.has(message.number)) continue;
          const entry = build(message);
          if (message.number > newest) { list.append(entry.row); added = true; }
          else {
            // Part of the history that this phone had missed.
            const after = Math.min(...[...rows.keys()].filter(n => n > message.number));
            rows.get(after).row.before(entry.row);
            older = true;
          }
          rows.set(message.number, entry);
        }
        for (const [number, entry] of rows) {
          const reaction = view.reactions[number] || null;
          if (reaction === entry.reaction) continue;
          entry.reaction = reaction;
          entry.badge.hidden = !reaction;
          entry.badge.replaceChildren(...(reaction ? [J.emoji(reaction)] : []));
        }

        if (older && !atBottom) box.scrollTop += box.scrollHeight - oldHeight;
        follow();
        if (added && !atBottom && !held) jump.hidden = false;

        const now = performance.now();
        if (rows.size < Math.max(0, ...rows.keys()) && now - askedAt > HISTORY_RETRY_MS) {
          askedAt = now;
          options.api.act("history", {}, null, true);
        }
      }
    };
  }

  // ---------------------------------------------------------------- Picking an answer

  function pickList(api) {
    const choices = J.el("div", { class: "choices" });
    const swap = J.el("button", { class: "quiet", onclick: () => api.act("new-options", {}) });
    return {
      node: J.el("div", { class: "pick-list" }, choices, swap),
      update(pick) {
        const pending = api.isPending("pick");
        const picked = pending ? pending.data.category : pick.picked;
        const swapping = !!api.isPending("new-options");
        swap.hidden = !pick.rerolls || !!picked;
        swap.disabled = swapping;
        swap.textContent = "New answers (" + pick.rerolls + (pick.rerolls === 1 ? " use)" : " uses)");
        choices.replaceChildren(...pick.options.map(o => J.el("button", {
          class: "choice" + (o.id === picked ? " picked" : ""), disabled: !!pending || swapping, "aria-pressed": String(o.id === picked),
          onclick: () => api.act("pick", { category: o.id })
        }, J.el("small", { text: o.category + (o.subcategory ? ", " + o.subcategory.toLowerCase() : "") }),
          J.el("span", { class: "answer", text: o.name }))));
      }
    };
  }

  function pickView(container, api) {
    const list = pickList(api);
    const status = J.el("p", { class: "soft", role: "status" });
    container.append(
      J.el("h1", { text: "Pick your secret answer" }),
      J.el("p", { class: "soft", text: "On your turn, you give clues for it with nothing but emoji. Don't tell anyone!" }),
      list.node, status);
    return view => {
      list.update(view);
      status.textContent = view.picked ? "Got it! You can still change it while the others pick." : "";
    };
  }

  // ---------------------------------------------------------------- Guessing

  function guessView(container, api, view, you) {
    J.fitScreen();
    const chat = thread({ myId: you.id, api });
    const box = J.el("input", {
      type: "text", maxlength: String(view.maxLength), placeholder: "Your guess", "aria-label": "Your guess",
      autocomplete: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "send"
    });
    const button = J.el("button", { text: "Guess", onclick: send });
    // Keeps the keyboard open when the button is tapped.
    button.addEventListener("pointerdown", e => e.preventDefault());
    box.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } });
    container.append(
      J.el("div", { class: "topic" }, J.icon(view.giver.iconId),
        J.el("div", {},
          J.el("strong", { text: view.category + (view.subcategory ? ", " + view.subcategory.toLowerCase() : "") }),
          J.el("small", { text: "Clues by " + view.giver.name }))),
      chat.node,
      J.el("div", { class: "guess-bar" }, box, button));
    let busy = false;
    let paused = false;
    let waiting = false; // sent too soon after the last one, so it goes out in a moment

    function refresh() {
      button.disabled = busy || paused || !!api.isPending("guess");
      if (waiting && !button.disabled) send();
    }

    function send() {
      const text = box.value.trim();
      waiting = !!text && button.disabled && !paused;
      if (!text || button.disabled) return;
      box.value = "";
      busy = true;
      refresh();
      setTimeout(() => { busy = false; refresh(); }, GUESS_GAP_MS);
      chat.toBottom();
      // A refused guess goes back into the box, unless the next one is already there.
      api.act("guess", { text }, result => { if (!result.ok && !box.value) box.value = text; });
    }

    if (matchMedia("(hover: hover) and (pointer: fine)").matches) box.focus({ preventScroll: true });
    return (v, me, snapshot) => {
      chat.update(v);
      paused = snapshot.pause.paused;
      if (paused) waiting = false;
      refresh();
    };
  }

  // ---------------------------------------------------------------- Giving clues

  // One tile of the grid. When the server swaps its emoji, the old one blinks, then the tile stays
  // empty for a moment. A tap still gets the old one until the new one shows.
  function gridTile(view, onTap) {
    const picture = J.emoji(null);
    const node = J.el("button", { class: "grid-tile" }, picture);
    let shown = null;
    let target = null;
    let timer = 0;

    // Right away, not when the finger lifts: by then the emoji could be gone.
    node.addEventListener("pointerdown", e => { if (e.button === 0) tap(); });
    node.addEventListener("click", e => { if (e.detail === 0) tap(); }); // keyboard

    function tap() {
      if (!shown || node.disabled) return;
      if (timer) stop();
      onTap(shown);
    }

    function stop() {
      clearTimeout(timer);
      timer = 0;
      node.classList.remove("blinking", "empty");
    }

    function show(id) {
      shown = id;
      J.setEmoji(picture, id);
      node.setAttribute("aria-label", picture.alt);
    }

    function leave() {
      node.classList.add("blinking");
      timer = setTimeout(() => {
        node.classList.replace("blinking", "empty");
        timer = setTimeout(() => { stop(); show(target); }, view.graceMs);
      }, view.blinkMs);
    }

    return {
      node,
      update(id, sentence) {
        target = id;
        if (shown === null) show(id);
        const used = sentence.includes(shown);
        node.classList.toggle("used", used);
        if (timer && (used || shown === target)) stop();
        else if (view.cooldowns && !used && shown !== target) {
          show(target);
          picture.animate([{ transform: "scale(.3)", opacity: 0 }, {}], 200);
        }
        else if (!timer && !used && shown !== target) leave();
      }
    };
  }

  function giveView(container, api, view, you) {
    J.fitScreen();
    let grid = view.grid;
    let sentence = view.sentence;
    // Counts the changes made here, to tell which of them the server's sentence includes.
    let number = view.sentenceNumber;
    let paused = false;

    const line = J.el("div", { class: "sentence", role: "list", "aria-label": "Your sentence" });
    const send = J.el("button", { text: "Send", onclick: sendSentence });
    const tiles = grid.map(() => gridTile(view, add));
    const gridBox = J.el("div", { class: "emoji-grid" }, ...tiles.map(t => t.node));
    gridBox.style.gridTemplateColumns = "repeat(" + view.columns + ", 1fr)";
    gridBox.style.gridTemplateRows = "repeat(" + Math.ceil(grid.length / view.columns) + ", minmax(0, 1fr))";
    const rerolls = view.cooldowns && rerollButtons(api, view);
    const drawer = guessDrawer(api, view, you);
    const ear = view.ear && J.el("button", { class: "ear", onclick: () => add(view.ear) },
      J.emoji(view.ear), J.el("small", { text: "Sounds like" }));
    container.append(
      J.el("p", { class: "my-answer" }, J.el("span", { class: "soft", text: "Your answer: " }), J.el("strong", { text: view.answer })),
      J.el("div", { class: "sentence-bar" }, line, send),
      gridBox, rerolls && rerolls.node, drawer.panel, J.el("div", { class: "bottom-bar" }, ear, drawer.button));

    function add(id) {
      if (sentence.length >= view.sentenceMax) { J.toast("That's the most for one sentence. Send it!"); return; }
      change([...sentence, id]);
    }

    function change(next) {
      sentence = next;
      number++;
      api.draft({ number, emoji: sentence });
      refresh();
    }

    function sendSentence() {
      if (!sentence.length || api.isPending("send")) return;
      number++;
      const emoji = sentence;
      sentence = [];
      api.act("send", { number, emoji });
      refresh();
    }

    function refresh() {
      line.replaceChildren(...sentence.map((id, i) => J.el("button", {
        class: "word", onclick: () => change(sentence.filter((other, at) => at !== i))
      }, J.emoji(id))));
      if (!sentence.length) line.append(J.el("span", { class: "soft", text: "Tap emoji below" }));
      send.disabled = !sentence.length || paused || !!api.isPending("send");
      tiles.forEach((tile, i) => tile.update(grid[i], sentence));
      if (ear) ear.classList.toggle("used", sentence.includes(view.ear));
    }

    return (v, me, snapshot) => {
      grid = v.grid;
      paused = snapshot.pause.paused;
      if (v.sentenceNumber >= number) {
        if (v.sentence.length < sentence.length) J.toast("Too late, that one was gone.");
        number = v.sentenceNumber;
        sentence = v.sentence;
      }
      drawer.update(v);
      if (rerolls) rerolls.update(v, paused);
      refresh();
    };
  }

  // One under each column. A used one counts down until it works again.
  function rerollButtons(api, view) {
    let paused = false;
    let timer = 0;
    const type = i => "reroll " + i;
    const columns = view.cooldowns.map((left, i) => {
      const button = J.el("button", { "aria-label": "New emoji for column " + (i + 1), onclick: () => press(i) });
      return { button, left, since: performance.now() };
    });
    const node = J.el("div", { class: "rerolls" }, ...columns.map(c => c.button));
    node.style.gridTemplateColumns = "repeat(" + columns.length + ", 1fr)";

    function press(i) {
      if (paused || msLeft(columns[i]) > 0 || api.isPending(type(i))) return;
      // Without waiting for the server, so it feels like a button.
      set(i, view.cooldownMs);
      api.act(type(i), {}, result => { if (!result.ok) { set(i, 0); refresh(); } }, true);
      refresh();
    }

    function set(i, left) {
      columns[i].left = left;
      columns[i].since = performance.now();
    }

    // Stands still during a pause. Then the server sends the time that is left again.
    function msLeft(column) {
      return paused ? column.left : Math.max(0, column.left - (performance.now() - column.since));
    }

    function refresh() {
      clearTimeout(timer);
      let running = false;
      for (const column of columns) {
        const left = msLeft(column);
        column.button.disabled = paused || left > 0;
        column.button.textContent = left > 0 ? String(Math.ceil(left / 1000)) : "";
        column.button.classList.toggle("ready", left <= 0);
        column.button.style.setProperty("--left", left / view.cooldownMs);
        running = running || left > 0;
      }
      if (running && !paused) timer = setTimeout(() => { if (node.isConnected) refresh(); }, 100);
    }

    return {
      node,
      update(v, isPaused) {
        paused = isPaused;
        v.cooldowns.forEach((left, i) => { if (!api.isPending(type(i))) set(i, left); });
        refresh();
      }
    };
  }

  // The button at the bottom shows the latest guess. It opens the conversation over the grid.
  function guessDrawer(api, view, you) {
    const chat = thread({ myId: you.id, api, onTap: toggleReactions });
    const panel = J.el("div", { class: "drawer" }, chat.node);
    const latest = J.el("span", { class: "latest" });
    const unread = J.el("span", { class: "unread" });
    const label = J.el("strong");
    const button = J.el("button", { class: "drawer-button quiet", onclick: () => { open = !open; refresh(); } },
      J.el("span", { class: "drawer-title" }, label, unread), latest);
    const choices = J.el("div", { class: "reactions" }, ...view.reactionChoices.map(id =>
      J.el("button", { onclick: () => react(id) }, J.emoji(id),
        view.reactionPoints > 0 && view.goodReactions.includes(id) && J.el("small", { text: "+" + view.reactionPoints }))));
    let reactingTo = null;
    let open = false;
    let lastRead = 0;

    function toggleReactions(message, row) {
      const same = reactingTo === message.number && choices.isConnected;
      closeReactions();
      if (same) return;
      reactingTo = message.number;
      chat.hold(true);
      row.after(choices);
      choices.scrollIntoView({ block: "nearest" });
    }

    function closeReactions() {
      choices.remove();
      chat.hold(false);
    }

    function react(id) {
      api.act("react", { number: reactingTo, reaction: id }, null, true);
      closeReactions();
    }

    function refresh() {
      const guesses = chat.messages.filter(m => m.text !== null).sort((a, b) => a.number - b.number);
      const last = guesses[guesses.length - 1];
      if (panel.hidden && open) { panel.hidden = false; chat.toBottom(); }
      panel.hidden = !open;
      if (!open && choices.isConnected) closeReactions();
      if (open && last) lastRead = last.number;
      const count = guesses.filter(g => g.number > lastRead).length;
      label.textContent = open ? "Close" : "Guesses";
      latest.textContent = open ? "" : !last ? "None yet" : last.from.name + ": " + last.text;
      unread.textContent = String(count);
      unread.hidden = !count;
    }

    panel.hidden = true;
    return { panel, button, update(v) { chat.update(v); refresh(); } };
  }

  // ---------------------------------------------------------------- Between turns and the end

  function betweenView(container, api, view, you) {
    if (view.answer) {
      container.append(J.el("div", { class: "result" },
        J.el("p", { class: "soft", text: "The answer was" }),
        J.el("h1", { text: view.answer }),
        J.el("p", { text: view.guesser
          ? view.guesser.name + " got it! " + view.points + " points each for " + view.guesser.name + " and " + view.giver.name + "."
          : "Nobody got it." }),
        view.bonuses.length > 0 && J.el("p", { class: "soft", text: "Good guesses: "
          + view.bonuses.map(b => b.name + " +" + b.points).join(", ") })));
    }
    const next = J.el("div");
    const scores = J.el("div");
    const list = pickList(api);
    container.append(next, list.node, scores);
    return v => {
      const mine = v.next && v.next.id === you.id;
      next.replaceChildren(J.el("div", { class: "topic" }, v.next && J.icon(v.next.iconId),
        J.el("strong", { text: !v.next ? "That was the last turn!"
          : mine ? "You're next! Get ready to give clues." : (view.answer ? "Next up: " : "First up: ") + v.next.name })));
      list.node.hidden = !v.pick;
      if (v.pick) {
        next.append(J.el("p", { text: "Pick what you'll give clues for:" }));
        list.update(v.pick);
      }
      scores.replaceChildren(J.scoreList(v.scores, you.id));
    };
  }

  function finalView(container, api, view, you) {
    container.append(J.el("h1", { text: "Final scores" }), J.scoreList(view.scores, you.id), J.leaderboardButton(api, view),
      J.el("button", { class: "quiet", text: "Download this game as a text file",
        onclick: () => J.download(view.savedName, view.savedText) }));
    return () => {};
  }

  J.games.emoji = {
    create(screen, container, api, view, you) {
      if (screen === "pick") return pickView(container, api);
      if (screen === "give") return giveView(container, api, view, you);
      if (screen === "guess") return guessView(container, api, view, you);
      if (screen === "between") return betweenView(container, api, view, you);
      return finalView(container, api, view, you);
    }
  };
})(window.Jessebox);
