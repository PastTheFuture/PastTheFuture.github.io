// Views for the throwaway test game.
// create() builds a screen once per phase. The update it returns runs on every snapshot,
// so a text box never loses focus or content.
(function (J) {
  "use strict";

  J.games.test = {
    create(screen, container, api, view) {
      if (screen === "answer") {
        container.append(J.el("h1", { text: view.prompt }));
        const input = J.textInput(api, {
          container, action: "answer", label: "Your answer", placeholder: "Your answer",
          maxLength: view.maxLength, draft: view.draft
        });
        return (v, you) => input.update(you.done);
      }

      if (screen === "vote") {
        container.append(
          J.el("p", { class: "soft", text: view.prompt }),
          J.el("h1", { text: "Pick your favorite" }));
        const list = J.voteList(api, { container, action: "vote", choices: view.choices });
        return (v, you) => list.update(you.done, v.myVote);
      }

      container.append(J.el("h1", { text: screen === "final" ? "Final scores" : "Scores" }));
      const holder = J.el("div");
      container.append(holder);
      return (v, you) => holder.replaceChildren(J.scoreList(v.scores, you.id));
    }
  };
})(window.Jessebox);
