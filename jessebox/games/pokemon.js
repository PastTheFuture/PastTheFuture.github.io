// Views for the Pokémon game.
(function (J) {
  "use strict";

  const SUGGESTIONS = 5;
  const MIN_LETTERS = 2;
  const RETRY_MS = 2000;

  // ---------------------------------------------------------------- Names

  let names = null; // Promise of [{ id, species, form, gen }]

  // Straight from the game server, once.
  function loadNames(api) {
    if (!names) names = fetchNames(api.fileUrl("/pokemon-names.json"));
    return names;
  }

  async function fetchNames(url) {
    for (;;) {
      try {
        const response = await fetch(url);
        if (response.ok) return await response.json();
      } catch (e) { /* try again */ }
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
    }
  }

  // Only letters and digits, so "farfetchd" and "mr mime" are fine. "nidoran f" is Nidoran♀.
  function simplify(text) {
    return text.toLowerCase().replace(/♀|\bfemale\b/g, "f").replace(/♂|\bmale\b/g, "m")
      .normalize("NFD").replace(/[^a-z0-9]/g, "");
  }

  // Groups the forms by species. Each has the texts that lead to it.
  function groupSpecies(list, generations) {
    const species = new Map();
    for (const kind of list) {
      if (!generations.includes(kind.gen)) continue;
      if (!species.has(kind.species)) species.set(kind.species, { name: kind.species, forms: [], keys: [simplify(kind.species)] });
      const entry = species.get(kind.species);
      entry.forms.push(kind);
      if (kind.form) entry.keys.push(simplify(kind.species + kind.form), simplify(kind.form + kind.species));
    }
    return [...species.values()];
  }

  // How many typos away the typed text is from the start of a name (Levenshtein).
  function typos(typed, name) {
    let row = Array.from({ length: name.length + 1 }, (_, i) => i);
    for (let i = 1; i <= typed.length; i++) {
      const next = [i];
      for (let j = 1; j <= name.length; j++)
        next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (typed[i - 1] === name[j - 1] ? 0 : 1));
      row = next;
    }
    return Math.min(...row);
  }

  // The closest first, and the shortest name first if they are equally close.
  function suggest(text, species) {
    const typed = simplify(text);
    if (typed.length < MIN_LETTERS) return [];
    return species
      .map(entry => ({ entry, typos: Math.min(...entry.keys.map(key => typos(typed, key))), rest: Math.abs(entry.keys[0].length - typed.length) }))
      .filter(match => match.typos < typed.length / 2)
      .sort((a, b) => a.typos - b.typos || a.rest - b.rest)
      .slice(0, SUGGESTIONS)
      .map(match => match.entry);
  }

  // ---------------------------------------------------------------- Guessing

  function guessView(container, api, view) {
    J.fitScreen();
    const box = J.el("input", {
      type: "text", maxlength: "30", placeholder: "Who's that Pokémon?", "aria-label": "Your guess",
      autocomplete: "off", autocorrect: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "send"
    });
    const tried = J.el("p", { class: "tried", role: "status" });
    const list = J.el("div", { class: "suggestions" });
    const typing = J.el("div", { class: "typing" }, box, tried, list);
    const result = J.el("div", { class: "watch" });
    container.append(typing, result);

    let species = [];
    let shown = [];
    let misses = [];
    let choosing = null; // the species whose form is being picked

    loadNames(api).then(all => { species = groupSpecies(all, view.generations); refresh(); });

    // Keeps the keyboard open when a name is tapped.
    list.addEventListener("pointerdown", e => e.preventDefault());
    box.addEventListener("input", () => { choosing = null; refresh(); });
    box.addEventListener("keydown", e => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (shown.length && !choosing) pick(shown[0]);
    });

    function refresh() {
      shown = suggest(box.value, species.filter(entry => !misses.includes(entry.name)));
      list.classList.toggle("forms", !!choosing);
      list.classList.toggle("letters", !!choosing && choosing.forms.every(kind => kind.form.length === 1));
      list.replaceChildren(...(choosing ? formButtons() : shown.map(entry =>
        J.el("button", { class: "choice", text: entry.name, onclick: () => pick(entry) }))));
      list.scrollTop = 0;
    }

    function formButtons() {
      return [J.el("p", { class: "soft", text: "Which " + choosing.name + "?" }),
        ...choosing.forms.map(kind => J.el("button", { class: "choice", text: kind.form || "Normal", onclick: () => send(kind) })),
        J.el("button", { class: "quiet", text: "Back", onclick: () => { choosing = null; refresh(); } })];
    }

    function pick(entry) {
      if (entry.forms.length === 1) { send(entry.forms[0]); return; }
      choosing = entry;
      refresh();
    }

    function send(kind) {
      if (api.isPending("guess")) return;
      const typed = box.value;
      box.value = "";
      choosing = null;
      refresh();
      // What a lost or refused guess was goes back into the box.
      api.act("guess", { id: kind.id }, answer => { if (!answer.ok && !box.value) { box.value = typed; refresh(); } });
    }

    box.focus({ preventScroll: true });
    return (v, you) => {
      typing.hidden = you.done;
      result.hidden = !you.done;
      if (you.done && !result.firstChild) {
        box.blur();
        showPoints(result, v, "It's " + v.name + "!");
        result.append(J.el("p", { class: "soft", text: "Don't tell the others." }));
      }
      if (v.misses.length !== misses.length) {
        misses = v.misses;
        tried.replaceChildren("Not ", J.el("strong", { text: misses[misses.length - 1] }),
          misses.length > 1 ? ", " + misses.slice(0, -1).reverse().join(", ") : "");
        refresh();
      }
    };
  }

  function showPoints(node, view, title) {
    node.append(J.el("h1", { text: title }));
    if (view.place)
      node.append(J.el("p", { class: "won", text: "+" + view.points }),
        J.el("p", { text: ordinal(view.place) + " to get it" + (view.wrongForm ? ", but the wrong form" : "") }));
  }

  function ordinal(n) {
    const ending = n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
    return n + ending;
  }

  // ---------------------------------------------------------------- Other screens

  function readyView(container, api, view) {
    loadNames(api); // so they are there in time
    container.append(J.el("div", { class: "watch" },
      J.el("h1", { text: "Who's that Pokémon?" }),
      J.el("p", { text: "Look at the big screen and type who it is. The sooner you get it, the more points." }),
      J.el("p", { class: "soft", text: "A wrong guess costs nothing. " + view.rounds + " rounds." })));
  }

  function revealView(container, view) {
    const node = J.el("div", { class: "watch" });
    showPoints(node, view, "It was " + view.name + "!");
    if (!view.place) node.append(J.el("p", { class: "soft", text: "No points this time." }));
    node.append(J.el("p", { class: "soft", text: view.score + " points, " + ordinal(view.rank) + " place" }));
    container.append(node);
  }

  function finalView(container, api, view, you) {
    container.append(J.el("h1", { text: "Final scores" }), J.scoreList(view.scores, you.id), J.leaderboardButton(api, view),
      J.el("button", { class: "quiet", text: "Download this game", onclick: () => J.download(view.savedName, view.savedText) }));
  }

  J.games.pokemon = {
    create(screen, container, api, view, you) {
      if (screen === "guess") return guessView(container, api, view);
      if (screen === "ready") readyView(container, api, view);
      else if (screen === "reveal") revealView(container, view);
      else finalView(container, api, view, you);
      return () => {};
    }
  };
})(window.Jessebox);
