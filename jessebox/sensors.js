// The page to try the fishing game's controls on, before there is a fishing game.
// Everything stays on this phone.
(function (J) {
  "use strict";

  const el = J.el, motion = J.motion;
  const BITE_MS = 1500, GOAL_MS = 1000, GOAL_DEGREES = 25;
  const seen = { left: 0, right: 0, readings: 0, perSecond: 0, flicks: [], casts: [], slips: 0, bites: [], reel: 0, lock: "not tried" };

  let sound = null;
  function beep(pitch) {
    if (!sound) return;
    const now = sound.currentTime, tone = sound.createOscillator(), volume = sound.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(.3, now);
    volume.gain.exponentialRampToValueAtTime(.001, now + .3);
    tone.connect(volume).connect(sound.destination);
    tone.start(now);
    tone.stop(now + .3);
  }

  let wakeLock = null;
  async function keepAwake() {
    if (document.hidden || motion.state === "off" || (wakeLock && !wakeLock.released)) return;
    if (!navigator.wakeLock) { seen.lock = "not supported"; return; }
    try { wakeLock = await navigator.wakeLock.request("screen"); seen.lock = "works"; }
    catch (e) { seen.lock = "refused"; }
  }
  document.addEventListener("visibilitychange", keepAwake);
  document.addEventListener("contextmenu", e => e.preventDefault()); // from holding a button

  function lamp(node, text, look) {
    node.textContent = text;
    node.className = "lamp " + (look || "");
  }

  // ---------------------------------------------------------------- Start

  const status = el("p", { role: "status", text: "Tap the button, and allow it if your phone asks." });
  const enable = el("button", { text: "Enable fishing rod", onclick() {
    try {
      sound = sound || new (window.AudioContext || window.webkitAudioContext)();
      sound.resume();
    } catch (e) { /* no sound then */ }
    motion.start();
    keepAwake();
  } });
  const problems = {
    denied: "Motion access was refused. iPhone: close this page completely, open it again and tap Allow. Android: tap the icon left of the address, then allow motion sensors under Permissions.",
    missing: "This device sends no motion readings. The game will have buttons for that."
  };
  motion.onstate = state => {
    enable.disabled = state === "asking" || state === "waiting" || state === "on";
    status.textContent = state === "on" ? "It works! Now try everything below, and send the results at the bottom."
      : problems[state] || "Waiting for the first reading...";
    status.className = problems[state] ? "error" : "";
  };
  if (!window.isSecureContext) status.textContent = "Sensors only work on a page that starts with https.";

  // ---------------------------------------------------------------- Tilt

  const tiltText = el("b", { text: "0°" });
  const tiltDot = el("i"), tiltGoal = el("i", { class: "goal", hidden: true });
  const tiltLamp = el("div", { class: "lamp", text: "Not started" });
  let goal = 0, goalSince = 0, goalStart = 0, goalsDone = 0;
  function nextGoal() {
    goal = goalsDone % 2 ? GOAL_DEGREES : -GOAL_DEGREES;
    goalSince = 0;
    goalStart = performance.now();
    tiltGoal.hidden = false;
    tiltGoal.style.left = 50 + goal / 1.8 + "%";
    lamp(tiltLamp, goal < 0 ? "⬅ Tilt left and stay" : "Tilt right and stay ➡", "now");
  }
  const tiltButton = el("button", { class: "quiet", text: "Try 4 tilts", onclick() { goalsDone = 0; seen.tiltTimes = []; nextGoal(); } });
  function checkGoal(now) {
    if (!goal) return;
    if (Math.abs(motion.tilt - goal) > 10) { goalSince = 0; return; }
    if (!goalSince) goalSince = now;
    if (now - goalSince < GOAL_MS) return;
    seen.tiltTimes.push((goalSince - goalStart) / 1000);
    beep(660);
    goalsDone++;
    if (goalsDone < 4) nextGoal();
    else { goal = 0; tiltGoal.hidden = true; lamp(tiltLamp, "Done!", "on"); }
  }

  // ---------------------------------------------------------------- Flick

  const pushBar = el("i"), pushMark = el("i", { class: "mark" });
  const flickLamp = el("div", { class: "lamp", text: "No flick yet" });
  const needText = el("b");
  const need = el("input", { type: "range", min: "6", max: "30", step: "1", "aria-label": "How hard a flick has to be", oninput: showNeed });
  need.value = String(motion.flickNeeded);
  function showNeed() {
    motion.flickNeeded = Number(need.value);
    needText.textContent = need.value;
    pushMark.style.left = motion.flickNeeded / 40 * 100 + "%";
  }
  showNeed();
  let peak = 0, peakAt = 0;

  // ---------------------------------------------------------------- Cast

  const meter = el("i");
  const castLamp = el("div", { class: "lamp", text: "Hold, flick, let go" });
  const hold = el("button", { class: "hold", text: "Hold to cast" });
  let holding = null, holdStart = 0, cast = null;
  // Up and down again in 2 seconds.
  const power = now => 1 - Math.abs(((now - holdStart) / 1000) % 2 - 1);
  hold.addEventListener("pointerdown", e => {
    if (holding !== null) return;
    e.preventDefault();
    holding = e.pointerId;
    try { hold.setPointerCapture(holding); } catch (error) { /* already gone */ }
    holdStart = performance.now();
    cast = null;
    hold.classList.add("down");
    lamp(castLamp, "Tilt to aim, then flick", "now");
  });
  function release(e) {
    if (e.pointerId !== holding) return;
    holding = null;
    hold.classList.remove("down");
    if (e.type === "pointercancel") { seen.slips++; lamp(castLamp, "The phone took the button away", "bad"); return; }
    if (!cast) { lamp(castLamp, "No flick, so no cast"); return; }
    seen.casts.push(cast);
    lamp(castLamp, "Cast! Power " + Math.round(cast.power * 100) + "%, aimed "
      + Math.abs(Math.round(cast.aim)) + "° " + (cast.aim < 0 ? "left" : "right"), "on");
    beep(520);
  }
  hold.addEventListener("pointerup", release);
  hold.addEventListener("pointercancel", release);

  // A swing twists the phone, so aim with the tilt from just before it.
  const recent = [];
  const aimBefore = now => (recent.find(r => now - r.at <= 250) || { tilt: motion.tilt }).tilt;

  // ---------------------------------------------------------------- Bite

  const biteLamp = el("div", { class: "lamp", text: "Not started" });
  let biteTimer = 0, biteAt = 0;
  const biteButton = el("button", { class: "quiet", text: "Wait for a bite", onclick() {
    clearTimeout(biteTimer);
    biteAt = 0;
    lamp(biteLamp, "Waiting...");
    biteTimer = setTimeout(() => {
      biteAt = performance.now();
      lamp(biteLamp, "FLICK TO HOOK!", "now");
      beep(990);
      biteTimer = setTimeout(() => {
        biteAt = 0;
        seen.bites.push(null);
        lamp(biteLamp, "Too late, it got away", "bad");
      }, BITE_MS);
    }, 2000 + Math.random() * 3000);
  } });

  motion.onflick = strength => {
    const now = performance.now();
    seen.flicks.push(strength);
    lamp(flickLamp, "Flick " + seen.flicks.length + "!", "on");
    if (holding !== null && !cast) {
      cast = { power: power(now), aim: aimBefore(now) };
      lamp(castLamp, "Now let go", "on");
    }
    if (biteAt) {
      clearTimeout(biteTimer);
      seen.bites.push((now - biteAt) / 1000);
      lamp(biteLamp, "Hooked in " + ((now - biteAt) / 1000).toFixed(2) + " s", "on");
      biteAt = 0;
    }
  };

  // ---------------------------------------------------------------- Reel

  const handle = el("i");
  const reel = el("div", { class: "reel" }, handle);
  const reelText = el("b", { text: "0.0" }), turnsText = el("b", { text: "0" });
  const circles = J.circles(reel);

  // ---------------------------------------------------------------- Results

  const report = el("p", { id: "report" });
  const numbers = (list, digits) => list.length ? list.map(n => n === null ? "missed" : n.toFixed(digits)).join(", ") : "none";
  function reportText() {
    return [
      "Jessebox sensor test (" + window.JESSEBOX_BUILD + ")",
      "Phone: " + navigator.userAgent,
      "Sensors: " + motion.state + ", tilt from " + motion.tiltSource + ", " + seen.perSecond + " readings per second",
      "Tilt reached: " + Math.round(seen.left) + "° to " + Math.round(seen.right) + "°",
      "Time to tilt: " + numbers(seen.tiltTimes || [], 1),
      "Flick needs " + motion.flickNeeded + ", flicks: " + numbers(seen.flicks.slice(-12), 0),
      "Casts: " + seen.casts.length + ", button lost: " + seen.slips,
      "Hook times: " + numbers(seen.bites, 2),
      "Fastest circles: " + seen.reel.toFixed(1) + " per second",
      "Screen stays on: " + seen.lock,
      "Vibration: " + (navigator.vibrate ? "available" : "not supported")
    ].join("\n");
  }
  const copy = el("button", { text: "Copy results", async onclick() {
    try { await navigator.clipboard.writeText(reportText()); J.toast("Copied! Paste it to your host."); }
    catch (e) { J.toast("Couldn't copy. Select the text instead."); }
  } });

  // ---------------------------------------------------------------- Page

  const line = (...parts) => el("p", {}, ...parts);
  document.getElementById("screen").append(
    el("h1", { text: "Fishing rod test" }),
    el("p", { class: "soft", text: "Turn on rotation lock first, and hold your phone upright. Nothing is sent anywhere." }),
    enable, status,
    el("section", {}, el("h2", { text: "1. Tilt" }),
      line("Tilt left and right like a steering wheel: ", tiltText),
      el("div", { class: "bar tilt" }, tiltGoal, tiltDot), tiltLamp, tiltButton),
    el("section", {}, el("h2", { text: "2. Flick" }),
      line("Flick your phone like casting a rod. The bar has to pass the line."),
      el("div", { class: "bar" }, pushBar, pushMark), flickLamp,
      line("Flick needed: ", needText), need,
      el("p", { class: "soft", text: "Move it to the left if your flicks don't count. Move it to the right if normal moves do." })),
    el("section", {}, el("h2", { text: "3. Cast" }),
      line("Hold the button, tilt to aim, flick, then let go."),
      el("div", { class: "bar" }, meter), castLamp, hold),
    el("section", {}, el("h2", { text: "4. Bite" }),
      line("Tap, wait for the sound, then flick within 1.5 seconds."), biteLamp, biteButton),
    el("section", {}, el("h2", { text: "5. Reel" }),
      line("Trace circles with your thumb or finger."), reel,
      line("Circles per second: ", reelText, el("br"), "Circles: ", turnsText)),
    el("section", {}, el("h2", { text: "Results" }), report, copy),
    el("p", { class: "soft", text: "Version " + window.JESSEBOX_VERSION + " (" + window.JESSEBOX_BUILD + ")" }));

  window.addEventListener("devicemotion", () => { seen.readings++; });
  setInterval(() => {
    seen.perSecond = seen.readings;
    seen.readings = 0;
    // Leave it alone while someone selects it.
    if (!String(getSelection())) report.textContent = reportText();
  }, 1000);

  function frame() {
    const now = performance.now(), tilt = motion.tilt;
    recent.push({ at: now, tilt });
    while (now - recent[0].at > 400) recent.shift();
    seen.left = Math.min(seen.left, tilt);
    seen.right = Math.max(seen.right, tilt);
    tiltText.textContent = Math.abs(Math.round(tilt)) + "°" + (tilt < -.5 ? " left" : tilt > .5 ? " right" : "");
    tiltDot.style.left = 50 + tilt / 1.8 + "%";
    checkGoal(now);

    // Show the hardest push for a moment, or a flick is over before anyone sees it.
    if (motion.push > peak || now - peakAt > 500) { peak = motion.push; peakAt = now; }
    pushBar.style.transform = "scaleX(" + Math.min(1, peak / 40) + ")";
    if (holding !== null && !cast) meter.style.transform = "scaleX(" + power(now) + ")";

    seen.reel = Math.max(seen.reel, circles.speed);
    handle.style.transform = "rotate(" + circles.angle + "rad)";
    reelText.textContent = circles.speed.toFixed(1);
    turnsText.textContent = Math.abs(circles.turns).toFixed(1);
    requestAnimationFrame(frame);
  }
  frame();
})(window.Jessebox);
