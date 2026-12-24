// Views for the haiku game.
(function (J) {
  "use strict";

  const DRAG_START_PX = 6;
  const DRAG_OFF_PX = 24; // how far outside the line a word must be dropped to go away
  const ORDINALS = ["First line", "Middle line", "Last line"];

  function poem(lines, extra) {
    return J.el("div", { class: "poem" }, ...lines.map(text => J.el("p", { text })), extra);
  }

  // Words with several pronunciations count whichever way lands closest to the target.
  // Must match WordBook.CountLine on the server.
  function countSyllables(tiles, target) {
    let totals = new Set([0]);
    for (const tile of tiles) {
      const next = new Set();
      for (const total of totals) for (const n of tile.syllables) next.add(total + n);
      totals = next;
    }
    return [...totals].sort((a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b)[0];
  }

  // Same rules as WordBook.Split and HaikuGame.IsUsable on the server, except that only the
  // server knows which words are in the dictionary.
  function countWords(text, littleWords) {
    const words = (text.toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[\p{L}']+/gu) || [])
      .map(w => w.replace(/^'+|'+$/g, "")).filter(Boolean);
    const useful = new Set(words.filter(w => w.length > 1 && !littleWords.has(w)
      && !(w.includes("'") && (w.endsWith("n't") || littleWords.has(w.split("'")[0])))));
    return { total: words.length, useful: useful.size };
  }

  function questionView(container, api, view) {
    const littleWords = new Set(view.littleWords);
    container.append(
      J.el("p", { class: "soft", text: "Question " + view.step + " of " + view.steps }),
      J.el("h1", { text: view.question }));
    const input = J.textInput(api, {
      container, action: "answer", label: "Your answer", placeholder: "Write a whole sentence or two",
      maxLength: view.maxLength, draft: view.answer || view.draft
    });
    const count = J.el("p", { role: "status" });
    const box = container.querySelector("textarea");
    function showCount() {
      const { total, useful } = countWords(box.value, littleWords);
      const enough = total >= view.minWords && useful >= view.minUsable;
      count.textContent = total + (total === 1 ? " word, " : " words, ") + useful + " for the haiku pile" + (enough ? " \u2713" : "");
      count.className = enough ? "enough" : "soft";
    }
    box.addEventListener("input", showCount);
    showCount();
    box.after(count);
    container.append(J.el("p", { class: "soft", text:
      "Use at least " + view.minWords + " words. " + (view.minUsable === 1 ? "One" : view.minUsable)
      + " or more must be a real haiku word, not just little ones like \u201cthe\u201d, \u201cis\u201d or \u201cwould\u201d. "
      + "Longer is better: your words go into everyone else's haiku." }));
    return (v, you) => input.update(you.done);
  }

  // ---------------------------------------------------------------- The line being built

  // Chips in a row: the words of a line, or the picks of a vote. Drag one to move it, or off
  // the row to remove it. With a keyboard: arrow keys move, Delete removes.
  // Options: { label, onChange, empty (text for an empty row), slots (names for the places, if limited) }
  function chipRow(options) {
    const slots = options.slots || [];
    const row = J.el("div", { class: "line", role: "list", "aria-label": options.label });
    const marker = J.el("span", { class: "marker" });
    let tiles = [];
    let enabled = true;
    let drag = null;

    function render(focusIndex) {
      row.replaceChildren(...tiles.map((tile, index) => {
        const chip = J.el("span", { class: "chip", role: "listitem", tabindex: enabled ? "0" : "-1" },
          slots[index] && J.el("small", { text: slots[index] }), J.el("span", { text: tile.show }));
        if (tile.color) chip.style.background = tile.color;
        chip.addEventListener("pointerdown", e => start(e, chip, index));
        chip.addEventListener("keydown", e => key(e, index));
        return chip;
      }));
      slots.slice(tiles.length).forEach(name => row.append(J.el("span", { class: "slot", text: name })));
      if (!tiles.length && options.empty) row.append(J.el("span", { class: "soft", text: options.empty }));
      if (focusIndex >= 0 && row.children[focusIndex]) row.children[focusIndex].focus();
    }

    function move(from, to) {
      const [tile] = tiles.splice(from, 1);
      if (to !== null) tiles.splice(to, 0, tile);
      render();
      options.onChange();
    }

    function key(e, index) {
      if (!enabled) return;
      let to;
      if (e.key === "ArrowLeft" && index > 0) to = index - 1;
      else if (e.key === "ArrowRight" && index < tiles.length - 1) to = index + 1;
      else if (e.key === "Delete" || e.key === "Backspace") to = null;
      else return;
      e.preventDefault();
      move(index, to);
      render(to === null ? Math.min(index, tiles.length - 1) : to);
    }

    function start(e, chip, index) {
      if (!enabled || drag || e.button > 0) return;
      drag = { id: e.pointerId, chip, index, x: e.clientX, y: e.clientY, moving: false, to: index };
      try { chip.setPointerCapture(e.pointerId); } catch (error) { /* the pointer is already gone */ }
      chip.addEventListener("pointermove", during);
      chip.addEventListener("pointerup", drop);
      chip.addEventListener("pointercancel", cancel);
    }

    function during(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moving && Math.hypot(dx, dy) < DRAG_START_PX) return;
      drag.moving = true;
      drag.chip.classList.add("dragging");
      drag.chip.style.transform = "translate(" + dx + "px," + dy + "px)";

      const box = row.getBoundingClientRect();
      const off = e.clientY < box.top - DRAG_OFF_PX || e.clientY > box.bottom + DRAG_OFF_PX
        || e.clientX < box.left - DRAG_OFF_PX || e.clientX > box.right + DRAG_OFF_PX;
      drag.chip.classList.toggle("removing", off);
      if (off) { drag.to = null; marker.remove(); return; }

      // The words before the finger, in reading order.
      const others = [...row.querySelectorAll(".chip")].filter(c => c !== drag.chip);
      drag.to = others.filter(c => {
        const r = c.getBoundingClientRect();
        return e.clientY > r.bottom || (e.clientY >= r.top && e.clientX > r.left + r.width / 2);
      }).length;
      if (drag.to < others.length) others[drag.to].before(marker);
      else if (others.length) others[others.length - 1].after(marker);
      else row.prepend(marker);
    }

    function finish() {
      const done = drag;
      drag = null;
      marker.remove();
      return done;
    }

    function drop(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const { moving, index, to } = finish();
      if (moving && to !== index) move(index, to);
      else render();
    }

    function cancel() {
      if (!drag) return;
      finish();
      render();
    }

    render();
    return {
      row,
      get tiles() { return tiles; },
      set(next) { if (drag) finish(); tiles = next; render(); },
      add(tile) { if (drag) finish(); tiles.push(tile); render(); },
      enable(on) { if (on !== enabled) { if (drag) finish(); enabled = on; row.classList.toggle("locked", !on); render(); } }
    };
  }

  // ---------------------------------------------------------------- Writing a line

  function writeView(container, api, view) {
    let hand = [];
    let handKey = null;
    let done = false;
    const known = new Map();
    view.glue.forEach(t => known.set(t.word, t));

    const editor = chipRow({ label: "Your line", empty: "Tap words below", onChange: changed });
    const count = J.el("strong", { class: "count", role: "status" });
    const submit = J.el("button", { text: "Submit", onclick: send });
    const status = J.el("p", { class: "soft", role: "status" });
    const reroll = J.el("button", { class: "quiet", onclick: () => api.act("reroll", {}) });
    const handBox = J.el("div", { class: "tiles" });
    const glueBox = J.el("div", { class: "tiles glue" }, ...view.glue.map(t => tileButton(t)));

    const lines = view.lines.map((text, i) => {
      if (i === view.writing) return editor.row;
      return J.el("p", { class: text ? "" : "soft", text: text || "\u2026" });
    });
    container.append(
      // Stays in view while scrolling through the words.
      J.el("div", { class: "desk" },
        J.el("p", { class: "soft", text: ORDINALS[view.writing] + ": " + view.target + " syllables" }),
        J.el("div", { class: "poem" }, ...lines),
        J.el("div", { class: "desk-bar" }, count, submit)),
      status,
      J.el("p", { class: "soft", text: "Drag words in your line to rearrange them, or drag them off to remove them." }),
      handBox, reroll,
      J.el("p", { class: "soft", text: "Little words, use as many as you like:" }),
      glueBox);

    function tileButton(tile) {
      const button = J.el("button", { class: "tile", onclick: () => add(tile) },
        J.el("span", { text: tile.show }), J.el("small", { text: tile.syllables.join("/") }));
      button.dataset.word = tile.word;
      button.setAttribute("aria-label", tile.show + ", " + tile.syllables.join(" or ") + " syllables");
      return button;
    }

    function add(tile) {
      if (editor.tiles.length >= view.maxWords) { J.toast("That's the longest a line can get."); return; }
      editor.add(tile);
      changed();
    }

    function send() {
      if (!editor.tiles.length) { J.toast("Pick some words first."); return; }
      api.act("line", { words: editor.tiles.map(t => t.word) });
      refresh();
    }

    function changed() {
      const words = editor.tiles.map(t => t.word);
      J.store.set("draft", { phaseId: api.phaseId, words });
      api.draft({ words });
      refresh();
    }

    function refresh() {
      const locked = done || !!api.isPending("line");
      const total = countSyllables(editor.tiles, view.target);
      count.textContent = total + " / " + view.target;
      count.classList.toggle("good", total === view.target);
      count.setAttribute("aria-label", total + " of " + view.target + " syllables");
      editor.enable(!locked);
      submit.disabled = locked;
      for (const button of glueBox.children) button.disabled = locked;
      const used = new Set(editor.tiles.map(t => t.word));
      for (const button of handBox.children) {
        const isUsed = used.has(button.dataset.word);
        button.classList.toggle("used", isUsed);
        button.disabled = locked || (isUsed && !view.allowRepeats);
      }
      reroll.disabled = locked || !!api.isPending("reroll");
      status.textContent = done ? "Got it! Waiting for the others." : locked ? "Sending..." : "";
      status.hidden = !status.textContent;
    }

    function useWords(words) {
      editor.set(words.map(w => known.get(w)).filter(Boolean));
    }

    const saved = J.store.get("draft");
    let start = saved && saved.phaseId === api.phaseId && saved.words ? saved.words : view.line;

    return (v, you) => {
      const key = v.hand.map(t => t.word).join(" ");
      if (key !== handKey) {
        // First view, or a reroll: words from the old hand are gone.
        const words = start || editor.tiles.map(t => t.word);
        hand.forEach(t => known.delete(t.word));
        hand = v.hand;
        hand.forEach(t => known.set(t.word, t));
        handBox.replaceChildren(...hand.map(t => tileButton(t)));
        handKey = key;
        useWords(words);
        // Restored words the server may never have received, or ones the reroll took away.
        if (!you.done && editor.tiles.map(t => t.word).join(" ") !== v.line.join(" ")) changed();
        start = null;
      }
      if (you.done && !done) useWords(v.line);
      done = you.done;
      reroll.hidden = v.rerolls < 1;
      reroll.textContent = "Swap all " + v.hand.length + " words (" + v.rerolls + " left)";
      refresh();
    };
  }

  // ---------------------------------------------------------------- Voting and results

  const PLACES = ["1st", "2nd", "3rd", "4th", "5th"];

  function letterBadge(haiku) {
    const badge = J.el("strong", { class: "letter", text: haiku.letter });
    badge.style.background = "#" + haiku.color;
    return badge;
  }

  function voteView(container, api, view) {
    if (view.stage) container.append(J.el("p", { class: "soft", text: view.stage }));
    if (!view.canVote) {
      container.append(
        J.el("h1", { text: view.duelPoints ? "You're in the duel!" : "Nothing to vote on" }),
        J.el("p", { class: "soft", text: "Sit tight while the others vote." }),
        ...view.choices.map(c => J.el("div", { class: "lettered" }, letterBadge(c),
          poem(c.lines, c.mine && J.el("small", { class: "soft", text: "Yours" })))));
      return null;
    }

    const only = view.picks === 1;
    const known = new Map(view.choices.map(c => [c.id, { id: c.id, show: c.letter, color: "#" + c.color }]));
    let done = false;

    const picks = chipRow({
      label: "Your picks, best first",
      slots: PLACES.slice(0, view.picks), onChange: changed
    });
    const submit = J.el("button", { text: "Submit", onclick: send });
    const status = J.el("p", { class: "soft", role: "status" });
    const cards = view.choices.map(c => {
      const place = J.el("span", { class: "place" });
      const card = J.el("button", { class: "choice lettered", onclick: () => toggle(c.id) },
        letterBadge(c), J.el("span", { class: "text", text: c.lines.join("\n") }), place);
      if (c.mine) place.textContent = "Yours";
      return { choice: c, card, place };
    });
    container.append(
      // Stays in view while scrolling through the haiku.
      J.el("div", { class: "desk" }, J.el("div", { class: "desk-bar" }, picks.row, submit)),
      status,
      J.el("p", { class: "soft", text: only
        ? "Tap your favorite. " + (view.duelPoints
          ? "Whoever wins the duel wins the game, and " + view.duelPoints + " points."
          : "It gets " + view.points[0] + " points.")
        : "Tap your favorites, best first. They get " + view.points.slice(0, view.picks).join(", ")
          + " points. Drag the letters above to reorder them, or off the bar to remove them." }),
      J.el("div", { class: "choices" }, ...cards.map(c => c.card)));

    function ids() { return picks.tiles.map(t => t.id); }

    function toggle(id) {
      const chosen = ids();
      if (chosen.includes(id)) use(chosen.filter(other => other !== id));
      else if (only) use([id]);
      else if (chosen.length < view.picks) use([...chosen, id]);
      else { J.toast("That's your top " + view.picks + ". Take one out first."); return; }
      changed();
    }

    function use(chosen) { picks.set(chosen.map(id => known.get(id)).filter(Boolean)); }

    function send() {
      if (!picks.tiles.length) { J.toast("Pick a favorite first."); return; }
      api.act("vote", { entryIds: ids() });
      refresh();
    }

    function changed() {
      const entryIds = ids();
      J.store.set("draft", { phaseId: api.phaseId, picks: entryIds });
      api.draft({ entryIds });
      refresh();
    }

    function refresh() {
      const locked = done || !!api.isPending("vote");
      const chosen = ids();
      picks.enable(!locked);
      submit.disabled = locked;
      for (const { choice, card, place } of cards) {
        const index = chosen.indexOf(choice.id);
        card.disabled = locked || choice.mine;
        card.classList.toggle("picked", index >= 0);
        card.setAttribute("aria-pressed", String(index >= 0));
        if (!choice.mine) place.textContent = index < 0 ? "" : only ? "\u2713" : PLACES[index];
      }
      status.textContent = done ? "Vote's in! Waiting for the others." : locked ? "Sending..." : "";
      status.hidden = !status.textContent;
    }

    const saved = J.store.get("draft");
    const restored = saved && saved.phaseId === api.phaseId && saved.picks;
    use(restored || view.picked);
    // Restored picks the server may never have received.
    if (restored && restored.join() !== view.picked.join()) api.draft({ entryIds: ids() });

    return (v, you) => {
      if (you.done && !done) use(v.picked);
      done = you.done;
      refresh();
    };
  }

  // Everything worth keeping, as plain text.
  function summaryText(view) {
    const winners = view.haikus.filter(h => h.won).map(h => h.author);
    const lines = [view.title, new Date().toLocaleString(), "",
      (winners.length === 1 ? "Winner: " : "Winners: ") + winners.join(", "), "", "SCORES"];
    view.scores.forEach(s => lines.push(s.rank + ". " + s.name + ": " + s.score));
    lines.push("", "THE HAIKU");
    view.haikus.forEach(h => lines.push("", ...h.lines, "  - " + h.author + (h.won ? " (winner)" : "")));
    lines.push("", "QUESTIONS AND ANSWERS");
    view.answers.forEach(a => {
      lines.push("", a.author);
      a.items.forEach(i => lines.push("  Q: " + i.question, "  A: " + (i.answer || "(no answer)")));
    });
    return lines.join("\r\n") + "\r\n";
  }

  function download(view) {
    const now = new Date();
    const two = n => String(n).padStart(2, "0");
    const name = "haiku-" + now.getFullYear() + "-" + two(now.getMonth() + 1) + "-" + two(now.getDate())
      + "-" + two(now.getHours()) + two(now.getMinutes()) + ".txt";
    // The mark at the start tells Notepad and phones that this is UTF-8.
    const url = URL.createObjectURL(new Blob(["\ufeff" + summaryText(view)], { type: "text/plain;charset=utf-8" }));
    const link = J.el("a", { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function finalView(container, view) {
    container.append(J.el("h1", { text: "Final scores" }));
    const scores = J.el("div");
    container.append(scores, J.el("h1", { text: "All the haiku" }), ...view.haikus.map(h =>
      J.el("div", { class: "lettered" }, letterBadge(h),
        poem(h.lines, J.el("div", { class: "author" }, J.icon(h.icon),
          J.el("span", { text: h.author + (h.won ? " (winner)" : "") }))))),
      J.el("details", { class: "review" },
        J.el("summary", { text: "Questions and answers" }),
        ...view.answers.map(a => J.el("section", {},
          J.el("div", { class: "author" }, J.icon(a.icon), J.el("strong", { text: a.author })),
          ...a.items.map(i => J.el("div", { class: "qa" },
            J.el("p", { class: "soft", text: i.question }),
            J.el("p", { text: i.answer || "(no answer)" })))))),
      J.el("button", { class: "quiet", text: "Download this game as a text file", onclick: () => download(view) }));
    return (v, me) => scores.replaceChildren(J.scoreList(v.scores, me.id));
  }

  J.games.haiku = {
    create(screen, container, api, view) {
      if (screen === "question") return questionView(container, api, view);
      if (screen === "write") return writeView(container, api, view);
      if (screen === "vote") return voteView(container, api, view) || (() => {});
      if (screen === "final") return finalView(container, view);
      container.append(J.el("div", { class: "watch" },
        J.el("h1", { text: "Look at the big screen" }), J.el("p", { class: "soft", text: "Bonsai Buddy is talking." })));
      return () => {};
    }
  };
})(window.Jessebox);
