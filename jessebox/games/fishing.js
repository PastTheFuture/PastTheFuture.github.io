// The fishing game: the phone is the rod. It runs the bite and the fight by itself, so nothing
// waits for the connection, and tells the server how it went.
(function (J) {
  "use strict";

  const el = J.el, motion = J.motion;
  const METER_MS = 2400;        // up and down again
  const REPORT_MS = 200;
  const LATE_FLICK_MS = 350;    // people let go a little early
  const FROZEN_MS = 2000;       // the phone was locked
  const TUG_DEGREES = 25;       // what a tug button counts for
  const FULL_TILT = 22;         // tilting further doesn't help
  const STEER_TILT = 30;        // the bobber turns as much as it can
  const SLACK = .08, DANGER = .75;

  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
  const between = (low, high) => low + Math.random() * (high - low);

  let sound = null;
  function wakeSound() { // from a tap, or it stays silent
    try {
      sound = sound || new (window.AudioContext || window.webkitAudioContext)();
      sound.resume();
    } catch (e) { /* no sound then */ }
  }
  function beep(pitch, seconds) {
    if (!sound) return;
    const now = sound.currentTime, tone = sound.createOscillator(), volume = sound.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(.3, now);
    volume.gain.exponentialRampToValueAtTime(.001, now + seconds);
    tone.connect(volume).connect(sound.destination);
    tone.start(now);
    tone.stop(now + seconds);
  }
  // iPhones and some browsers can't, so it never is the only sign of anything.
  function buzz(pattern) { if (navigator.vibrate) navigator.vibrate(pattern); }

  const usesButtons = () => J.store.get("rod") === "buttons";

  // ---------------------------------------------------------------- Turning the rod on

  // Shown until the sensors work or the player chose buttons. ondone() may be called more than once.
  function rodSwitch(ondone) {
    const status = el("p", { role: "status" });
    const enable = el("button", { text: "Enable fishing rod", onclick() { wakeSound(); motion.start(); } });
    const buttons = el("button", { class: "quiet", text: "Use buttons instead", onclick() { useButtons(); } });
    const box = el("div", { class: "rod-switch" }, enable, status, buttons);

    function useButtons() {
      wakeSound();
      motion.stop();
      J.store.set("rod", "buttons");
      ondone();
    }
    motion.onstate = state => {
      enable.disabled = state === "asking" || state === "waiting" || state === "on";
      status.textContent = state === "denied"
        ? "Your phone refused. Close this page completely and open it again, or use buttons."
        : state === "missing" ? "No motion sensors here, so you get buttons." : "";
      if (state === "on") { J.store.set("rod", null); ondone(); }
      if (state === "missing") useButtons();
    };
    // Most Android phones don't ask, so there is nothing to tap.
    if (!usesButtons() && !motion.needsTap && motion.state === "off") motion.start();
    return box;
  }
  const rodWorks = () => usesButtons() || motion.state === "on";

  // ---------------------------------------------------------------- Before the start

  function readyScreen(container, api, view) {
    motion.flickNeeded = view.flickNeeded;
    const dot = el("i");
    const lamp = el("p", { class: "lamp" });
    const ready = el("button", { text: "I'm ready!", onclick: () => { wakeSound(); api.act("ready", {}); } });
    const other = el("button", { class: "quiet", onclick: () => {
      J.store.set("rod", null);
      if (!motion.needsTap) motion.start();
      show();
    }, text: "Use motion instead" });
    const on = el("div", { class: "rod-on" });
    const off = rodSwitch(show);
    let flicks = 0, done = false;

    function show() {
      const works = rodWorks();
      off.hidden = works;
      on.hidden = !works;
      const motionOn = works && !usesButtons();
      other.hidden = !usesButtons();
      tiltBar.hidden = !motionOn;
      how.textContent = motionOn
        ? "Tilt left and right to aim. Flick it like a real rod to cast, and again when a fish bites."
        : "Hold the button to cast. On a computer, the arrow keys and the space bar work too.";
      lamp.textContent = !motionOn ? "Your rod has buttons" : flicks ? "Nice flick!" + (flicks > 1 ? " (" + flicks + ")" : "") : "Try a flick!";
      lamp.classList.toggle("good", !motionOn || flicks > 0);
      ready.disabled = done || !!api.isPending("ready");
      ready.textContent = done ? "Waiting for the others..." : "I'm ready!";
    }
    const tiltBar = el("div", { class: "aim-bar" }, dot);
    const how = el("p");
    on.append(how, tiltBar, lamp, ready, other);
    container.append(
      el("h1", { text: "Your phone is the fishing rod" }),
      el("p", { class: "soft", text: "Turn on rotation lock if you have it, and hold on tight." }), off, on);
    motion.onflick = () => { if (!on.isConnected) return; flicks++; buzz(80); beep(520, .2); show(); };
    (function frame() {
      if (!on.isConnected) return;
      dot.style.left = 50 + clamp(motion.tilt / view.maxAim, -1, 1) * 45 + "%";
      requestAnimationFrame(frame);
    })();
    show();
    return (latest, you) => { done = you.done; show(); };
  }

  // ---------------------------------------------------------------- Pictures of fish

  // Whole multiples of its real size keep the pixels even.
  function fishPicture(api, sprite, width, height) {
    const image = el("img", { class: "fish", alt: "" });
    image.addEventListener("load", () => {
      const fits = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      image.style.width = image.naturalWidth * (fits >= 1 ? Math.floor(fits) : fits) + "px";
    });
    image.src = api.fileUrl("/fish/" + encodeURIComponent(sprite));
    return image;
  }

  // ---------------------------------------------------------------- Fishing

  function fishScreen(container, api, firstView) {
    J.fitScreen();
    motion.flickNeeded = firstView.flickNeeded;
    let view = firstView, paused = false, panel = "";
    let settled = -1;                    // the cast whose bite or fight is over on this phone
    let hooked = -1;                     // the cast with a fight on this phone
    let biteCast = -1, biteLeft = 0;
    let fight = null;
    let lastFrame = performance.now(), lastReport = 0;

    // ------------------------------------------------ Casting

    let holding = null, holdMs = 0, flicked = null, letGoAt = 0, aim = 0, aimChangedAt = 0;
    let bait = view.bait;                // the last one, or what everyone starts with
    const recent = [];                   // the tilt just before, because a flick twists the phone

    const card = el("div", { class: "catch" });
    const baitButtons = view.baits.map(b => el("button", {
      class: "bait", onclick: () => { bait = b.id; showBait(); }
    }, el("b", {}, J.emoji(b.emoji), b.id), el("span", { text: b.text })));
    function showBait() {
      view.baits.forEach((b, i) => baitButtons[i].setAttribute("aria-pressed", String(b.id === bait)));
    }
    const aimDot = el("i");
    const aimLeft = el("button", { class: "quiet", text: "◀", "aria-label": "Aim left", onclick: () => turnAim(-1) });
    const aimRight = el("button", { class: "quiet", text: "▶", "aria-label": "Aim right", onclick: () => turnAim(1) });
    const meter = el("i");
    const hold = el("button", { class: "hold" });

    function turnAim(side) {
      aim = clamp(aim + side * 9, -view.maxAim, view.maxAim);
      aimChangedAt = performance.now();
    }
    const power = () => 1 - Math.abs((holdMs / METER_MS * 2) % 2 - 1);
    const canCast = () => panel === "cast" && !paused && !view.timeUp && !api.isPending("cast");

    function startHold(id) {
      if (holding !== null || !canCast()) return;
      wakeSound();
      holding = id;
      holdMs = 0;
      flicked = null;
      letGoAt = 0;
    }
    function endHold(id, cancelled) {
      if (holding !== id || id === null) return;
      holding = null;
      if (cancelled) return;
      if (usesButtons()) flicked = { power: power(), aim };
      if (flicked) cast();
      else letGoAt = performance.now();
    }
    function cast() {
      const { power, aim } = flicked;
      flicked = null;
      letGoAt = 0;
      if (canCast()) api.act("cast", { power: Math.round(power * 100), aim: Math.round(aim), bait });
    }
    hold.addEventListener("pointerdown", e => {
      e.preventDefault();
      try { hold.setPointerCapture(e.pointerId); } catch (error) { /* already gone */ }
      startHold(e.pointerId);
    });
    hold.addEventListener("pointerup", e => endHold(e.pointerId, false));
    hold.addEventListener("pointercancel", e => endHold(e.pointerId, true));

    // ------------------------------------------------ The bite and the fight

    const biteTime = el("i");
    const biteText = el("b");
    const bite = el("button", { class: "bite", hidden: true }, biteText, el("span", { class: "bar" }, biteTime));
    bite.addEventListener("pointerdown", e => { e.preventDefault(); if (usesButtons()) hook(); });

    const pullLamp = el("p", { class: "pull" });
    const tensionBar = el("i"), distanceBar = el("i");
    const handle = el("i");
    const reel = el("div", { class: "reel" }, handle, el("span", { text: "Trace circles" }));
    const circles = J.circles(reel);
    let tug = 0, keyTug = 0;             // -1 left, 1 right
    const tugs = [-1, 1].map(side => el("button", {
      class: "quiet tug", text: side < 0 ? "◀ Tug left" : "Tug right ▶", onclick: () => { tug = tug === side ? 0 : side; }
    }));

    function hook() {
      if (panel !== "bite" || paused) return;
      const cast = view.cast;
      hooked = cast;
      buzz(0);
      api.act("hook", { cast }, result => { if (!result.ok) { settled = cast; show(); } });
      show();
    }
    function startFight() {
      fight = { cast: view.cast, left: 1, tension: .3, slack: 0, pull: 0, change: 1500 };
      tug = 0;
      circles.reset();
    }
    function endFight(type, data) {
      settled = fight.cast;
      api.act(type, Object.assign({ cast: fight.cast }, data));
      fight = null;
      buzz(type === "landed" ? [80, 60, 80, 60, 200] : 300);
      beep(type === "landed" ? 780 : 180, .5);
      show();
    }

    // The fish takes turns between resting and pulling to a side. Bigger ones rest less, pull
    // longer, and may switch sides without a break.
    function nextMove() {
      const tier = view.fight.tier;
      const again = fight.pull && tier >= 3 && Math.random() < (tier - 2) * .2;
      if (fight.pull && !again) {
        fight.pull = 0;
        fight.change = between(1800, 3200) - tier * 200;
        return;
      }
      fight.pull = fight.pull ? -fight.pull : Math.random() < .5 ? -1 : 1;
      fight.change = between(1200, 2000) + tier * 250;
      buzz(120);
    }

    function stepFight(ms) {
      const { tier, turns, strength, slackMs, calm } = view.fight, seconds = ms / 1000;
      const speed = Math.min(circles.speed, 4.5);
      fight.change -= ms;
      if (fight.change <= 0 && !calm) nextMove();
      const tilt = usesButtons() ? (keyTug || tug) * TUG_DEGREES : motion.tilt;
      // 1 when tilted fully against the pull. Tilting along with the fish makes it worse.
      const against = fight.pull ? clamp(-fight.pull * tilt / FULL_TILT, -.5, 1) : 0;
      const good = Math.max(0, against);
      const goal = fight.pull ? strength * (1 - .75 * against) + speed * .1 * (1 - .4 * good) : speed * .14;
      fight.tension += (goal - fight.tension) * (1 - Math.exp(-seconds / (1.6 - tier * .08)));
      fight.left -= speed * seconds / turns * (fight.pull ? .4 + .6 * good : 1);
      if (fight.pull) fight.left += strength * .05 * (1 - good) * seconds;
      fight.left = Math.min(1, fight.left);
      // Junk never pulls, and can't swim off a slack line either.
      fight.slack = fight.tension < SLACK && !calm ? fight.slack + ms : Math.max(0, fight.slack - ms * 2);
      fight.against = good;

      if (fight.left <= 0) endFight("landed");
      else if (fight.tension >= 1) endFight("lost", { why: "snap" });
      else if (fight.slack >= slackMs) endFight("lost", { why: "slack" });
      else if (performance.now() - lastReport >= REPORT_MS && !document.hidden) {
        lastReport = performance.now();
        api.draft({
          cast: fight.cast, progress: Math.round((1 - fight.left) * 100),
          tension: Math.round(fight.tension * 100), pull: fight.pull
        }, REPORT_MS);
      }
    }

    // Pulling in the bobber while nothing bites. The server moves it, and ends the cast at the shore.
    let wound = 0, woundSent = 0, woundCast = -1;
    function stepWait(now, ms) {
      if (circles.speed > .1) wound += Math.min(circles.speed, 4.5) * ms / 1000;
      if (view.state !== "waiting" || wound - woundSent < .02 || now - lastReport < REPORT_MS) return;
      lastReport = now;
      woundSent = wound;
      const steer = usesButtons() ? keyTug || tug : clamp(motion.tilt / STEER_TILT, -1, 1);
      api.draft({ cast: view.cast, circles: Math.round(wound * 100), steer: Math.round(steer * 100) }, REPORT_MS);
    }

    function drawReel() {
      handle.style.transform = "rotate(" + circles.angle + "rad)";
      tugs.forEach((button, i) => button.setAttribute("aria-pressed", String((keyTug || tug) === (i ? 1 : -1))));
    }

    // ------------------------------------------------ Panels

    const castPanel = el("div", { class: "panel" }, card,
      el("div", { class: "baits" }, ...baitButtons),
      el("div", { class: "aim-row" }, aimLeft, el("div", { class: "aim-bar" }, aimDot), aimRight),
      el("div", { class: "power" }, meter, el("s"), el("s"), el("s")), hold);
    // Waiting and fighting share the reel, so a finger can stay on it when something bites.
    const waitText = el("h1");
    const waitHelp = el("p", { class: "soft" });
    const waitHead = el("div", { class: "line-head wait" }, waitText, waitHelp);
    const fightHead = el("div", { class: "line-head" }, pullLamp,
      el("label", { text: "Tension" }), el("div", { class: "tension" }, tensionBar),
      el("label", { text: "Distance" }), el("div", { class: "distance" }, distanceBar));
    const tugRow = el("div", { class: "tug-row" }, ...tugs);
    const linePanel = el("div", { class: "panel rod" }, waitHead, fightHead, tugRow, reel);
    const stillOn = el("h1", { text: "Quick, there's a fish on your line!" });
    const gate = el("div", {}, stillOn, rodSwitch(show));
    container.append(gate, castPanel, linePanel, bite);
    container.addEventListener("contextmenu", e => e.preventDefault()); // from holding the button

    function pickPanel() {
      if (!rodWorks()) return "gate";
      if (view.state === "ready") return "cast";
      if (view.state === "waiting") return "wait";
      if (settled === view.cast) return "wait"; // the server doesn't know yet
      return view.state === "reeling" || hooked === view.cast ? "fight" : "bite";
    }

    function show() {
      const before = panel;
      panel = pickPanel();
      gate.hidden = panel !== "gate";
      stillOn.hidden = view.state !== "bite" && view.state !== "reeling";
      castPanel.hidden = panel !== "cast";
      linePanel.hidden = panel === "gate" || panel === "cast";
      fightHead.hidden = panel !== "fight";
      waitHead.hidden = !fightHead.hidden;
      bite.hidden = panel !== "bite";
      if (panel === "bite" && biteCast !== view.cast) {
        biteCast = view.cast;
        biteLeft = view.biteMs;
        biteText.textContent = usesButtons() ? "TAP TO HOOK!" : "FLICK!";
        buzz([250, 100, 250, 100, 250, 100, 250]);
        beep(990, .4);
      }
      if (panel === "fight" && (!fight || fight.cast !== view.cast)) startFight();
      if (panel !== "fight") { fight = null; linePanel.classList.remove("danger", "slack"); }
      if (panel === "wait" && woundCast !== view.cast) {
        woundCast = view.cast;
        wound = woundSent = tug = 0;
        circles.reset();
      }
      if (panel !== "cast") { holding = null; flicked = null; letGoAt = 0; }
      if (panel === "cast" && before !== "cast") aim = usesButtons() ? aim : 0;
      const buttons = usesButtons();
      aimLeft.hidden = aimRight.hidden = tugRow.hidden = !buttons;
      const casting = api.isPending("cast");
      hold.disabled = !!casting || view.timeUp || paused;
      waitText.textContent = view.state === "waiting" ? "Waiting for a bite..." : "...";
      waitHelp.textContent = "Your phone lights up when something bites. Trace circles to pull the bobber in, and "
        + (buttons ? "use the buttons" : "tilt") + " to steer it.";
      showCard();
      showBait();
    }

    let shownCard = null;
    function showCard() {
      const last = view.last, key = view.timeUp + ":" + (last ? last.number : 0);
      if (key === shownCard) return;
      shownCard = key;
      card.replaceChildren();
      card.classList.toggle("got", !!(last && last.sprite));
      if (last && last.sprite) {
        card.append(fishPicture(api, last.sprite, 230, 96), el("b", { text: last.title }),
          el("p", { class: "soft", text: last.detail }),
          el("p", { class: "worth" }, el("span", { text: "+" + last.value })));
      } else if (last) {
        card.append(el("b", { text: last.title }), el("p", { class: "soft", text: last.detail }));
      } else {
        card.append(el("b", { text: "Pick a bait and cast!" }),
          el("p", { class: "soft", text: "Then aim for the shadows on the big screen." }));
      }
      if (view.timeUp) card.append(el("p", { class: "error", text: "The time is up!" }));
    }

    // ------------------------------------------------ Every frame

    function drawCast(now, ms) {
      if (holding !== null && !flicked) holdMs += ms;
      if (letGoAt && now - letGoAt > LATE_FLICK_MS) letGoAt = 0;
      if (!usesButtons()) aim = clamp(motion.tilt * 1.1, -view.maxAim, view.maxAim);
      aimDot.style.left = 50 + aim / view.maxAim * 45 + "%";
      meter.style.transform = "scaleX(" + (flicked ? flicked.power : holding !== null ? power() : 0) + ")";
      hold.classList.toggle("down", holding !== null);
      hold.textContent = view.timeUp ? "Time's up" : api.isPending("cast") ? "Casting..."
        : flicked ? "Let go!" : holding === null ? "Hold to cast" : usesButtons() ? "Let go to cast" : "Now flick!";
      const aiming = holding !== null || now - aimChangedAt < 1000;
      if (aiming && !view.timeUp && now - lastReport >= REPORT_MS) {
        lastReport = now;
        api.draft({ aiming: 1, aim: Math.round(flicked ? flicked.aim : aim) }, REPORT_MS);
      }
    }

    function drawFight(now) {
      if (!fight) return;
      const danger = fight.tension > DANGER, slack = fight.slack > 600, side = fight.pull < 0 ? "RIGHT ▶" : "LEFT";
      const verb = usesButtons() ? "TUG " : "TILT ";
      let text = "Reel it in!", look = "";
      if (fight.pull) {
        text = fight.against > .7 ? "Good! Keep it there" : fight.pull > 0 ? "◀ " + verb + side : verb + side;
        look = fight.against > .7 ? "good" : "now";
        if (danger && fight.against > .7) text = "Reel slower!";
      } else if (danger) { text = "Reel slower!"; look = "bad"; }
      if (slack) { text = "Too slack! Reel!"; look = "bad"; }
      if (pullLamp.textContent !== text) pullLamp.textContent = text;
      pullLamp.className = "pull " + look;
      tensionBar.style.transform = "scaleX(" + clamp(fight.tension, 0, 1) + ")";
      linePanel.classList.toggle("danger", danger);
      linePanel.classList.toggle("slack", slack);
      distanceBar.style.transform = "scaleX(" + clamp(fight.left, 0, 1) + ")";
      if (danger && now % 400 < 20) buzz(60);
    }

    function frame() {
      if (!castPanel.isConnected) { circles.stop(); removeKeys(); return; }
      requestAnimationFrame(frame);
      const now = performance.now(), ms = now - lastFrame;
      lastFrame = now;
      recent.push({ at: now, aim });
      while (now - recent[0].at > 400) recent.shift();
      if (paused) return;
      // Back from being locked: the same fish, but from the start.
      if (ms > FROZEN_MS) { if (fight) startFight(); return; }

      if (panel === "cast") drawCast(now, ms);
      if (panel === "bite") {
        biteLeft -= ms;
        biteTime.style.transform = "scaleX(" + clamp(biteLeft / view.biteMs, 0, 1) + ")";
        if (biteLeft <= 0) {
          settled = view.cast;
          api.act("missed", { cast: view.cast });
          show();
        }
      }
      if (panel === "wait") stepWait(now, ms);
      if (panel === "wait" || fight) drawReel();
      if (fight) stepFight(ms);
      if (fight) drawFight(now);
    }

    motion.onflick = () => {
      if (!castPanel.isConnected || paused) return;
      if (panel === "bite") { hook(); return; }
      if (panel !== "cast" || flicked || (holding === null && !letGoAt)) return;
      const now = performance.now();
      flicked = { power: power(), aim: (recent.find(r => now - r.at <= 250) || { aim }).aim };
      buzz(60);
      if (holding === null) cast();
    };

    // For players on a computer.
    function keyDown(e) {
      if (e.repeat || !usesButtons()) return;
      const side = e.key === "ArrowLeft" || e.key === "a" ? -1 : e.key === "ArrowRight" || e.key === "d" ? 1 : 0;
      if (side && panel === "cast") turnAim(side);
      else if (side) keyTug = side;
      else if (e.key === " " && panel === "bite") hook();
      else if (e.key === " ") startHold("key");
      else return;
      e.preventDefault();
    }
    function keyUp(e) {
      if (e.key === " ") endHold("key", false);
      if (["ArrowLeft", "ArrowRight", "a", "d"].includes(e.key)) keyTug = 0;
    }
    function removeKeys() {
      document.removeEventListener("keydown", keyDown);
      document.removeEventListener("keyup", keyUp);
    }
    document.addEventListener("keydown", keyDown);
    document.addEventListener("keyup", keyUp);

    show();
    frame();
    return (latest, you, snapshot) => {
      view = latest;
      paused = snapshot.pause.paused;
      if (paused) { holding = null; flicked = null; letGoAt = 0; }
      show();
    };
  }

  // ---------------------------------------------------------------- The end

  function finalScreen(container, api, view, you) {
    motion.stop();
    const places = { 1: "You won!", 2: "2nd place", 3: "3rd place" };
    container.append(
      el("h1", { text: view.count ? places[view.rank] || view.rank + "th place" : "No fish for you today" }),
      el("p", { class: "soft", text: view.count + " fish, worth " + you.score + (view.average ? ", average " + view.average : "") }),
      J.leaderboardButton(api, view, [{ id: "fishing", title: "Most points" }, { id: "fishingcatches", title: "Most catches" }]),
      el("div", { class: "catch-list" }, ...view.catches.map(c => el("div", {},
        el("span", { class: "fish-box" }, fishPicture(api, c.sprite, 72, 48)),
        el("span", { class: "name" }, el("b", { text: c.title }), el("small", { text: c.detail })),
        el("span", { class: "points", text: String(c.value) })))));
    return () => {};
  }

  J.games.fishing = {
    create(screen, container, api, view, you) {
      if (screen === "ready") return readyScreen(container, api, view);
      return screen === "fish" ? fishScreen(container, api, view) : finalScreen(container, api, view, you);
    }
  };
})(window.Jessebox);
