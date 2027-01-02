// Views for the survey game.
(function (J) {
  "use strict";

  const CHIP_NAMES = { "": "Chip", high: "High", low: "Low" };

  function saved(api) {
    const draft = J.store.get("draft");
    return draft && draft.phaseId === api.phaseId ? draft : null;
  }

  // ---------------------------------------------------------------- Typing

  // One or more lines of text with one button. What's in them also counts when the time runs out.
  // Options: { action, boxes: [{ label, question, value }], maxLength, needAll, missing }
  function textBoxes(container, api, options) {
    const draft = saved(api);
    const texts = () => inputs.map(input => input.value);
    const inputs = options.boxes.map((box, i) => {
      const input = J.el("input", {
        type: "text", maxlength: String(options.maxLength), "aria-label": box.label, placeholder: box.label,
        autocomplete: "off", autocapitalize: "off", enterkeyhint: i < options.boxes.length - 1 ? "next" : "send"
      });
      input.value = draft && draft.texts ? draft.texts[i] || "" : box.value || "";
      input.addEventListener("input", () => {
        J.store.set("draft", { phaseId: api.phaseId, texts: texts() });
        api.draft({ texts: texts() });
        refresh();
      });
      input.addEventListener("keydown", e => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        if (i < inputs.length - 1) inputs[i + 1].focus();
        else submit();
      });
      if (box.question) container.append(J.el("div", { class: "survey-task" }, J.el("p", { text: box.question }), input));
      else container.append(input);
      return input;
    });

    const button = J.el("button", { text: "Submit", onclick: submit });
    const status = J.el("p", { class: "soft", role: "status" });
    container.append(button, status);
    // Restored text the server may never have received.
    if (draft && draft.texts) api.draft({ texts: texts() });
    // Ready to type right away, except on phones, where the keyboard would cover the question.
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) inputs[0].focus({ preventScroll: true });

    // The server ignores everything but letters and digits.
    const isFilled = input => /[a-z0-9]/i.test(input.value.normalize("NFD"));
    let done = false;

    function submit() {
      const filled = inputs.filter(isFilled).length;
      if (options.needAll ? filled < inputs.length : !filled) { J.toast(options.missing); return; }
      api.act(options.action, { texts: texts() });
    }

    function refresh() {
      const pending = !!api.isPending(options.action);
      const locked = done || pending;
      const filled = inputs.filter(isFilled).length;
      const incomplete = !locked && options.needAll && filled < inputs.length;
      button.disabled = locked || incomplete;
      button.textContent = incomplete && inputs.length > 1 ? filled + " of " + inputs.length + " written" : "Submit";
      inputs.forEach(input => {
        input.disabled = locked;
        // Easy to miss when it's off the screen or the other one is done.
        input.classList.toggle("missing", incomplete && filled > 0 && !isFilled(input));
      });
      status.textContent = done ? "Got it! Waiting for the others." : pending ? "Sending..."
        : incomplete && filled > 0 ? "One box is still empty." : "";
    }

    return (v, you) => {
      done = you.done;
      refresh();
    };
  }

  function guessView(container, api, view) {
    container.append(J.el("h1", { text: view.question }));
    const update = textBoxes(container, api, {
      action: "guesses", maxLength: view.maxLength, missing: "Type a guess first.",
      boxes: Array.from({ length: view.count }, (x, i) => ({ label: "Guess " + (i + 1), value: view.texts[i] }))
    });
    container.append(J.el("p", { class: "soft", text: "What would most people say? Popular answers pay more." }));
    return update;
  }

  function writeView(container, api, view) {
    if (!view.questions.length) {
      container.append(J.el("div", { class: "watch" },
        J.el("h1", { text: "The others are writing" }),
        J.el("p", { class: "soft", text: "You can place chips on their answers in a moment." })));
      return () => {};
    }
    const several = view.questions.length > 1;
    container.append(J.el("h1", { text: several ? "Write a fake answer to each" : "Write a fake answer" }));
    const update = textBoxes(container, api, {
      action: "fakes", maxLength: view.maxLength, needAll: true,
      missing: several ? "Write a fake for each question first." : "Write a fake first.",
      boxes: view.questions.map(q => ({ label: "Your fake", question: q.text, value: q.fake }))
    });
    container.append(J.el("p", { class: "soft", text:
      "Make it sound real, but don't write something true. Capitals and punctuation are cleaned up for you." }));
    return update;
  }

  // ---------------------------------------------------------------- Chips

  function chipsView(container, api, view) {
    const count = view.kinds.length;
    const byId = new Map(view.options.map(o => [o.id, o]));
    const draft = saved(api);
    let placed = (draft && draft.placed || view.placed).map(id => byId.has(id) && !byId.get(id).mine ? id : "");
    let active = Math.max(0, placed.indexOf("")); // the chip that the next tap places
    let done = false;

    const name = i => CHIP_NAMES[view.kinds[i]] + (view.kinds[i] ? "" : " " + (i + 1));
    const chips = view.kinds.map((kind, i) => {
      const place = J.el("small");
      const button = J.el("button", { class: "survey-chip " + kind, onclick: () => { active = i; refresh(); } },
        J.el("b", { text: name(i) }), place);
      return { button, place };
    });
    const submit = J.el("button", { text: "Submit", onclick: send });
    const status = J.el("p", { class: "soft", role: "status" });
    const answers = view.options.map(option => {
      const marks = J.el("span", { class: "survey-marks" });
      const button = J.el("button", { class: "choice survey-answer", onclick: () => put(option.id) },
        J.el("span", { text: option.text }), marks);
      return { option, button, marks };
    });
    container.append(
      J.el("h1", { text: view.question }),
      // Stays in view while scrolling through the answers.
      J.el("div", { class: "desk" }, J.el("div", { class: "survey-chips" }, ...chips.map(c => c.button), submit)),
      status,
      J.el("p", { class: "soft", text: view.kinds.includes("low")
        ? "High pays the points of a real answer. Low pays " + view.lowPoints + " minus the points, so an unpopular real answer is best."
        : "Tap answers you think are real. Both chips may go on the same one." }),
      J.el("div", { class: "choices" }, ...answers.map(a => a.button)));

    function put(id) {
      placed[active] = id;
      const next = placed.indexOf("");
      if (next >= 0) active = next;
      J.store.set("draft", { phaseId: api.phaseId, placed });
      api.draft({ options: placed });
      refresh();
    }

    function send() {
      if (placed.includes("")) { J.toast(count > 1 ? "Place both chips first." : "Place your chip first."); return; }
      api.act("chips", { options: placed });
      refresh();
    }

    function refresh() {
      const locked = done || !!api.isPending("chips");
      submit.disabled = locked;
      chips.forEach((chip, i) => {
        chip.button.disabled = locked;
        chip.button.setAttribute("aria-pressed", String(!locked && i === active));
        chip.place.textContent = placed[i] ? byId.get(placed[i]).text : "tap an answer";
      });
      for (const { option, button, marks } of answers) {
        const here = view.kinds.map((kind, i) => i).filter(i => placed[i] === option.id);
        button.disabled = locked || option.mine;
        button.classList.toggle("picked", here.length > 0);
        marks.replaceChildren(...(option.mine ? [J.el("small", { text: "Yours" })]
          : here.map(i => J.el("i", { class: view.kinds[i], text: view.kinds[i] ? name(i) : "" }))));
      }
      status.textContent = done ? "Got it! Waiting for the others." : locked ? "Sending..." : "";
      status.hidden = !status.textContent;
    }

    // Restored chips the server may never have received.
    if (draft && draft.placed) api.draft({ options: placed });
    return (v, you) => {
      if (you.done && !done) placed = v.placed.slice();
      done = you.done;
      refresh();
    };
  }

  // ---------------------------------------------------------------- Which question?

  function gridView(container, api, view) {
    let picked = "";
    const answers = J.el("div", { class: "survey-shown", role: "status" });
    const next = J.el("p", { class: "soft survey-next" });
    const button = J.el("button", { onclick: () => { api.act("lock", { letter: picked }); } });
    const cells = view.cells.map(cell => {
      const card = J.el("button", { class: "choice survey-cell", onclick: () => { picked = cell.letter; refresh(); } },
        J.el("strong", { class: "survey-letter", text: cell.letter }), J.el("span", { text: cell.text }));
      return { cell, card };
    });
    container.append(
      J.el("div", { class: "desk" }, answers, next, button),
      J.el("div", { class: "choices" }, ...cells.map(c => c.card)));

    let latest = view;
    function refresh() {
      const v = latest;
      const locked = v.locked || !!api.isPending("lock");
      const letter = v.locked || picked;
      answers.replaceChildren(...v.answers.map(a =>
        J.el("span", {}, J.el("b", { text: a.text }), " " + a.points)));
      countDown();
      button.disabled = !!locked || !letter;
      button.textContent = v.locked ? v.locked + " is locked in for " + v.worth
        : locked ? "Sending..."
        : letter ? "Lock in " + letter + " for " + v.worth : "Pick a question for " + v.worth;
      for (const { cell, card } of cells) {
        card.disabled = !!locked;
        card.classList.toggle("picked", cell.letter === letter);
        card.setAttribute("aria-pressed", String(cell.letter === letter));
      }
    }

    function countDown() {
      const seconds = Math.max(0, Math.ceil(api.clockLeft() / 1000) - latest.nextAt);
      next.textContent = latest.nextAt ? "Next answer in " + seconds + "..." : "That was the last answer";
    }
    const ticking = setInterval(() => {
      if (next.isConnected) countDown(); else clearInterval(ticking);
    }, 250);
    return v => { latest = v; refresh(); };
  }

  // ---------------------------------------------------------------- Results

  function resultView(container) {
    let shown = false;
    const watch = J.el("div", { class: "watch" }, J.el("h1", { text: "Look at the big screen" }));
    container.append(watch);
    return v => {
      if (!v.ready || shown) return;
      shown = true;
      watch.remove();
      container.append(
        J.el("div", { class: "result" }, J.el("h1", { text: "+" + v.earned }), J.el("p", { class: "soft", text: "You have " + v.score + " points" })),
        J.el("div", { class: "survey-lines" }, ...v.lines.map(line => J.el("div", {},
          J.el("p", {}, J.el("b", { text: line.text }), line.note && J.el("small", { text: line.note })),
          line.points !== null && J.el("strong", { class: line.points ? "" : "none", text: "+" + line.points })))));
      if (!v.lines.length) container.append(J.el("p", { class: "soft survey-nothing", text: "You didn't do anything this time." }));
    };
  }

  function roundView(container, view) {
    container.append(J.el("p", { class: "soft", text: "Round " + view.round }), J.el("h1", { text: view.title }),
      J.el("ul", { class: "survey-rules" }, ...view.rules.map(text => J.el("li", { text }))));
    return () => {};
  }

  function scoresView(container, api, view, isFinal) {
    const scores = J.el("div");
    container.append(J.el("h1", { text: isFinal ? "Final scores" : "Scores" }), scores);
    if (isFinal)
      container.append(J.leaderboardButton(api, view), J.el("button", { class: "quiet", text: "Download this game as a text file",
        onclick: () => J.download(view.savedName, view.savedText) }));
    return (v, you) => scores.replaceChildren(J.scoreList(v.scores, you.id));
  }

  J.games.survey = {
    create(screen, container, api, view) {
      switch (screen) {
        case "round": return roundView(container, view);
        case "guess": return guessView(container, api, view);
        case "write": return writeView(container, api, view);
        case "chips": return chipsView(container, api, view);
        case "grid": return gridView(container, api, view);
        case "scores": return scoresView(container, api, view, false);
        case "final": return scoresView(container, api, view, true);
        default: return resultView(container);
      }
    }
  };
})(window.Jessebox);
