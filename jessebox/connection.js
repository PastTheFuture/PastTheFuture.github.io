// The link to the server. Reconnects forever and makes sure submissions arrive exactly once.
(function (J) {
  "use strict";

  const RETRY_MS = [300, 1000, 2000, 3000]; // then every 3 seconds, without giving up
  const SHOW_LOST_MS = 3000;
  const GIVE_UP_ON_SOCKET_MS = 6000;

  function randomId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  }

  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), ms);
      promise.then(resolve, reject).finally(() => clearTimeout(timer));
    });
  }

  // Turns whatever was pasted into "https://name.trycloudflare.com", or null.
  // Some tunnels have an extra part, like name.z1.trycloudflare.com.
  // The random words alone are enough: "four random words here" or "four-random-words-here".
  J.parseAddress = function (input) {
    let text = (input || "").trim().replace(/^<|>$/g, "");
    if (!text) return null;
    const typed = text.toLowerCase().replace(/\s*\.\s*/g, ".").replace(/[\s-]+/g, "-").replace(/^-|-$/g, "");
    if (/^[a-z0-9]+(-[a-z0-9]+)+(\.z\d+)?$/.test(typed)) text = typed + ".trycloudflare.com";
    else if (/^[a-z0-9.-]+\.trycloudflare\.com$/.test(typed)) text = typed;
    if (!/^[a-z]+:\/\//i.test(text)) text = "https://" + text;
    let url;
    try { url = new URL(text); } catch (e) { return null; }

    // Someone pasted the whole join link.
    const inner = url.searchParams.get("server");
    if (inner && !inner.includes("server=")) return J.parseAddress(inner);

    if (/^(?:[a-z0-9-]+\.)+trycloudflare\.com$/.test(url.hostname) && !url.port) return "https://" + url.hostname;
    const local = name => name === "localhost" || name === "127.0.0.1";
    if (local(url.hostname) && local(location.hostname)) return "http://" + url.host;
    return null;
  };

  // events: onSnapshot(snapshot), onOnline(bool), onOutdated(), onReplaced(), onKicked(), onPending()
  J.Connection = class {
    constructor(address, events) {
      this.address = address;
      this.events = events;
      this.hub = null;
      this.online = false;
      this.stopped = false;
      this.heartbeatMs = 1000;
      this.lastPong = 0;
      this.lastCheck = 0;
      this.beating = false;
      this.revision = 0;
      this.latestDraft = null;
      this.lastDraftSent = 0;
      this.onResult = new Map();
      this.wake = () => {};
      this.wakeUp = this.wakeUp.bind(this);
      this.visibility = () => {
        // Tell the server first, so a locked phone isn't mistaken for a dropped one.
        if (document.hidden) this.beat();
        else this.wakeUp();
      };
      document.addEventListener("visibilitychange", this.visibility);
      window.addEventListener("online", this.wakeUp);
      window.addEventListener("pageshow", this.wakeUp);
      this.heart = setInterval(() => this.checkHeart(), 1000);
      this.run();
    }

    stop() {
      this.stopped = true;
      clearInterval(this.heart);
      document.removeEventListener("visibilitychange", this.visibility);
      window.removeEventListener("online", this.wakeUp);
      window.removeEventListener("pageshow", this.wakeUp);
      if (this.hub) this.hub.stop();
      this.wake();
    }

    // ------------------------------------------------------------ Connecting

    async run() {
      let failures = 0;
      while (!this.stopped) {
        const hub = new signalR.HubConnectionBuilder()
          .withUrl(this.address + "/hub/player", {
            skipNegotiation: true, transport: signalR.HttpTransportType.WebSockets
          })
          .configureLogging(signalR.LogLevel.None)
          .build();
        hub.serverTimeoutInMilliseconds = 15000; // checkHeart notices much sooner
        const closed = new Promise(resolve => { hub.onclose(resolve); this.dropSocket = resolve; });
        hub.on("Snapshot", s => {
          if (hub !== this.hub || s.revision <= this.revision) return;
          this.revision = s.revision;
          this.events.onSnapshot(s);
        });
        hub.on("Replaced", () => { if (hub === this.hub) { this.stop(); this.events.onReplaced(); } });
        hub.on("Kicked", () => { if (hub === this.hub) { this.stop(); this.forgetPlayer(); this.events.onKicked(); } });

        try {
          this.hub = hub;
          this.revision = 0;
          await withTimeout(hub.start(), 8000);
          const hello = await withTimeout(hub.invoke("Hello", {
            token: J.store.get("token"), version: window.JESSEBOX_VERSION
          }), 5000);
          if (this.stopped) break;
          if (!hello.versionOk) { this.stop(); this.events.onOutdated(); return; }

          failures = 0;
          this.heartbeatMs = hello.heartbeatMs;
          this.nameMaxLength = hello.nameMaxLength;
          this.beating = false;
          this.lastPong = this.lastCheck = performance.now();
          if (hello.roomId !== J.store.get("room") || !hello.recognized) {
            J.store.set("room", hello.roomId);
            J.store.set("outbox", null);
          }
          this.setOnline(true);
          this.outbox().forEach(action => this.send(action));
          if (this.latestDraft) this.sendDraft();
          await closed;
        } catch (e) {
          failures++;
        }

        this.setOnline(false);
        hub.stop().catch(() => {});
        if (this.stopped) break;
        const delay = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
        await new Promise(resolve => { this.wake = resolve; setTimeout(resolve, delay); });
      }
    }

    setOnline(online) {
      if (this.online === online) return;
      this.online = online;
      this.events.onOnline(online);
    }

    // The phone was unlocked or got its network back: don't sit out the retry delay,
    // and find out quickly whether the old socket still works.
    wakeUp() {
      this.wake();
      this.expectAnswerSoon();
    }

    expectAnswerSoon() {
      const now = performance.now();
      this.lastCheck = now;
      this.lastPong = Math.max(this.lastPong, now - (GIVE_UP_ON_SOCKET_MS - 2500));
      this.beating = false;
      this.beat();
    }

    checkHeart() {
      if (!this.hub || this.hub.state !== "Connected" || !this.lastPong) return;
      const now = performance.now();
      const wasFrozen = now - this.lastCheck > 4000;
      this.lastCheck = now;
      if (wasFrozen) { this.expectAnswerSoon(); return; }

      const silence = now - this.lastPong;
      if (silence > GIVE_UP_ON_SOCKET_MS) { this.lastPong = 0; this.dropSocket(); return; }
      if (silence > SHOW_LOST_MS) this.setOnline(false);
      this.beat();
    }

    async beat() {
      const hub = this.hub;
      if (this.beating || !hub || hub.state !== "Connected" || !this.lastPong) return;
      this.beating = true;
      try {
        await hub.invoke("Beat", !document.hidden);
        if (hub === this.hub) {
          this.lastPong = performance.now();
          this.setOnline(true);
        }
      } catch (e) { /* the run loop handles lost connections */ }
      if (hub === this.hub) this.beating = false;
    }

    // ------------------------------------------------------------ Joining

    async join(name, iconId, color) {
      // Made here and saved first, so a lost reply can't leave a player without their token.
      if (!J.store.get("token")) J.store.set("token", randomId());
      try {
        return await withTimeout(this.hub.invoke("Join", { token: J.store.get("token"), name, iconId, color }), 8000);
      } catch (e) {
        return { ok: false, error: "Lost the connection. Try again in a moment." };
      }
    }

    async leave() {
      try {
        const result = await this.hub.invoke("Leave");
        if (result.ok) this.forgetPlayer();
        else J.toast(result.error);
      } catch (e) { J.toast("Lost the connection. Try again in a moment."); }
    }

    forgetPlayer() {
      J.store.set("token", null);
      J.store.set("outbox", null);
    }

    // ------------------------------------------------------------ Past games

    // Their names, newest first.
    pastGames() { return withTimeout(this.hub.invoke("PastGames"), 8000); }

    // The text of one of them, or null if it's gone.
    pastGame(name) { return withTimeout(this.hub.invoke("PastGame", name), 8000); }

    // The best results of one game, best first.
    leaderboard(boardId) { return withTimeout(this.hub.invoke("Leaderboard", boardId), 8000); }

    // ------------------------------------------------------------ Actions

    outbox() { return J.store.get("outbox") || []; }

    pending(phaseId, type) {
      return this.outbox().find(a => a.phaseId === phaseId && a.type === type) || null;
    }

    // Saved before sending and only removed once the server answers. onResult(result) is optional,
    // and doesn't survive a reload. An action normally replaces the draft before it, unless keepDraft.
    act(phaseId, type, data, onResult, keepDraft) {
      if (this.pending(phaseId, type)) return;
      const action = { actionId: randomId(), phaseId, type, data };
      J.store.set("outbox", this.outbox().concat(action));
      if (!keepDraft) this.latestDraft = null;
      if (onResult) this.onResult.set(action.actionId, onResult);
      this.events.onPending();
      this.send(action);
    }

    async send(action) {
      const hub = this.hub;
      if (!hub || hub.state !== "Connected") return; // sent after reconnecting
      let result;
      try {
        result = await hub.invoke("Act", action);
      } catch (e) {
        if (hub !== this.hub || hub.state !== "Connected") return;
        result = { ok: false, error: "Something went wrong. Try again." };
      }
      J.store.set("outbox", this.outbox().filter(a => a.actionId !== action.actionId));
      if (!result.ok) J.toast(result.error);
      const onResult = this.onResult.get(action.actionId);
      this.onResult.delete(action.actionId);
      if (onResult) onResult(result);
      this.events.onPending();
    }

    // Sends the latest data at most once per gapMs.
    draft(phaseId, data, gapMs) {
      this.latestDraft = { actionId: "draft", phaseId, type: "draft", data };
      if (this.draftTimer) return;
      const wait = Math.max(0, (gapMs || 400) - (performance.now() - this.lastDraftSent));
      this.draftTimer = setTimeout(() => { this.draftTimer = null; this.sendDraft(); }, wait);
    }

    sendDraft() {
      this.lastDraftSent = performance.now();
      // latestDraft stays, to be repeated after a reconnect.
      if (this.latestDraft && this.hub && this.hub.state === "Connected")
        this.hub.invoke("Act", this.latestDraft).catch(() => {});
    }
  };
})(window.Jessebox);
