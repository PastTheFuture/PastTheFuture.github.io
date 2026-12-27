// Reads how the phone moves: tilt left and right, a flick like casting a rod, and circles
// traced with a finger. Used by the fishing game and by sensors.html.
(function (J) {
  "use strict";

  const FLICK_REST_MS = 400;       // One swing counts once.
  const SENSOR_WAIT_MS = 1500;     // How long to wait for the first reading.
  const DEGREES = 180 / Math.PI;

  // iPhones and newer Android browsers have to ask for permission.
  const asks = type => !!type && typeof type.requestPermission === "function";
  // iPhones and iPads turn gravity around in their readings. An iPad calls itself a Mac.
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

  const motion = J.motion = {
    // How hard a swing has to be, in m/s². Low on purpose: swinging harder does nothing extra.
    flickNeeded: 12,
    state: "off",          // off, asking, waiting, on, denied, missing
    tilt: 0,               // Degrees. Below 0 is left, above 0 is right.
    push: 0,               // How hard the phone moves right now, in m/s², without gravity.
    tiltSource: "none",    // orientation, gravity or none
    onflick: null,         // Called with how hard the swing was.
    onstate: null,
    needsTap: asks(window.DeviceMotionEvent) || asks(window.DeviceOrientationEvent),
    start, stop
  };

  let gravity = null;      // For phones that only report gravity and movement together.
  let lastFlick = -Infinity;
  let waiting = 0;

  function setState(state) {
    motion.state = state;
    if (motion.onstate) motion.onstate(state);
  }

  // Has to be called from a tap, or browsers refuse without asking.
  async function start() {
    if (motion.state === "on" || motion.state === "waiting" || motion.state === "asking") return;
    if (!window.DeviceMotionEvent && !window.DeviceOrientationEvent) { setState("missing"); return; }
    setState("asking");
    try {
      // Both at once: after waiting for the first, the tap wouldn't count for the second.
      const answers = await Promise.all([window.DeviceMotionEvent, window.DeviceOrientationEvent]
        .filter(asks).map(type => type.requestPermission()));
      if (answers.some(answer => answer !== "granted")) { setState("denied"); return; }
    } catch (e) { setState("denied"); return; }
    window.addEventListener("devicemotion", onMotion);
    window.addEventListener("deviceorientation", onOrientation);
    setState("waiting");
    // Computers have the events but never send a real reading.
    waiting = setTimeout(() => { stop(); setState("missing"); }, SENSOR_WAIT_MS);
  }

  function stop() {
    clearTimeout(waiting);
    window.removeEventListener("devicemotion", onMotion);
    window.removeEventListener("deviceorientation", onOrientation);
    gravity = null;
    motion.tilt = motion.push = 0;
    motion.tiltSource = "none";
    motion.state = "off";
  }

  function gotReading() {
    if (motion.state !== "waiting") return;
    clearTimeout(waiting);
    setState("on");
  }

  // Which way is up, seen from the phone, tells how far its right side hangs down. That works at
  // any angle someone holds it, and also when the page turned sideways.
  function tiltFrom(upX, upY) {
    const turned = (screen.orientation ? screen.orientation.angle : window.orientation || 0) / DEGREES;
    const up = upX * Math.cos(turned) - upY * Math.sin(turned);
    motion.tilt = -Math.asin(Math.max(-1, Math.min(1, up))) * DEGREES;
  }

  function onOrientation(e) {
    if (e.beta === null || e.gamma === null) return;
    const beta = e.beta / DEGREES, gamma = e.gamma / DEGREES;
    motion.tiltSource = "orientation";
    tiltFrom(-Math.cos(beta) * Math.sin(gamma), Math.sin(beta));
    gotReading();
  }

  function onMotion(e) {
    const total = e.accelerationIncludingGravity;
    let moved = e.acceleration;
    if (total && total.x !== null) {
      if (!gravity) gravity = { x: total.x, y: total.y, z: total.z };
      // Gravity is what's left after averaging the movement away.
      for (const axis of ["x", "y", "z"]) gravity[axis] += (total[axis] - gravity[axis]) * .1;
      if (motion.tiltSource !== "orientation") {
        const size = Math.hypot(gravity.x, gravity.y, gravity.z) * (isApple ? -1 : 1);
        motion.tiltSource = "gravity";
        if (size) tiltFrom(gravity.x / size, gravity.y / size);
      }
      if (!moved || moved.x === null)
        moved = { x: total.x - gravity.x, y: total.y - gravity.y, z: total.z - gravity.z };
    }
    if (!moved || moved.x === null) return;
    gotReading();

    motion.push = Math.hypot(moved.x, moved.y, moved.z);
    const now = performance.now();
    if (motion.push < motion.flickNeeded || now - lastFlick < FLICK_REST_MS) return;
    lastFlick = now;
    if (motion.onflick) motion.onflick(motion.push);
  }

  // Follows a finger going around the middle of an area.
  // speed is in circles per second. Both directions count, but going back and forth cancels out.
  J.circles = function (area) {
    const DEAD = .15;       // Near the middle a tiny move is a big angle, so nothing counts there.
    const SMOOTH_MS = 200;
    const circles = { speed: 0, turns: 0, angle: 0, touching: false, reset, stop };
    let pointer = null, last = null, moved = 0, checked = performance.now(), smooth = 0;

    function angleOf(e) {
      const box = area.getBoundingClientRect();
      const x = e.clientX - box.left - box.width / 2, y = e.clientY - box.top - box.height / 2;
      return Math.hypot(x, y) < box.width * DEAD ? null : Math.atan2(y, x);
    }
    function down(e) {
      if (pointer !== null) return;
      e.preventDefault();
      pointer = e.pointerId;
      try { area.setPointerCapture(pointer); } catch (error) { /* already gone */ }
      last = angleOf(e);
      if (last !== null) circles.angle = last;
      circles.touching = true;
    }
    function move(e) {
      if (e.pointerId !== pointer) return;
      const angle = angleOf(e);
      if (angle !== null && last !== null) {
        const step = Math.atan2(Math.sin(angle - last), Math.cos(angle - last)) / (2 * Math.PI);
        moved += step;
        circles.turns += step;
        circles.angle = angle;
      }
      last = angle;
    }
    function up(e) {
      if (e.pointerId !== pointer) return;
      pointer = last = null;
      circles.touching = false;
    }
    const timer = setInterval(() => {
      const now = performance.now(), passed = now - checked;
      if (passed <= 0) return;
      smooth += (moved * 1000 / passed - smooth) * (1 - Math.exp(-passed / SMOOTH_MS));
      circles.speed = Math.abs(smooth);
      moved = 0;
      checked = now;
    }, 33);

    function reset() { moved = smooth = circles.speed = circles.turns = 0; }
    function stop() {
      clearInterval(timer);
      area.removeEventListener("pointerdown", down);
      area.removeEventListener("pointermove", move);
      for (const type of ["pointerup", "pointercancel"]) area.removeEventListener(type, up);
    }
    area.addEventListener("pointerdown", down);
    area.addEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel"]) area.addEventListener(type, up);
    return circles;
  };
})(window.Jessebox);
