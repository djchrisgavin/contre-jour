(() => {
  "use strict";

  const mixes = [
    {
      title: "Yanamaste · Intercell ADE 2026",
      url: "https://soundcloud.com/intercell/yanamaste-at-intercell-ade-2026"
    }
  ];
  const playButton = document.querySelector("#radio-play");
  const titleLink = document.querySelector("#radio-title");
  const moreButton = document.querySelector("#radio-more");
  const panel = document.querySelector("#radio-panel");
  const frame = document.querySelector("#radio-frame");
  const volumeControl = document.querySelector("#radio-volume");
  const nextButton = document.querySelector("#radio-next");
  const status = document.querySelector("#radio-status");

  if (!playButton || !titleLink || !moreButton || !panel || !frame ||
      !volumeControl || !nextButton || !status) return;

  const pauseKey = "contrejour-radio-paused";
  let rememberedPause = false;
  try {
    rememberedPause = sessionStorage.getItem(pauseKey) === "true";
  } catch {
    // Playback remains available when session storage is disabled.
  }

  let widget = null;
  let ready = false;
  let loading = true;
  let failed = false;
  let playing = false;
  let wantsPlayback = !rememberedPause;
  let currentIndex = 0;
  let loadVersion = 0;
  let actionVersion = 0;
  let pendingPlay = null;
  let loadTimer;
  let playTimer;

  function rememberPause(paused) {
    try {
      sessionStorage.setItem(pauseKey, String(paused));
    } catch {
      // Storage is optional, including in private browsing.
    }
  }

  function setPanel(open) {
    panel.hidden = !open;
    moreButton.setAttribute("aria-expanded", String(open));
    moreButton.setAttribute("aria-label", open ? "Masquer le lecteur et le volume" : "Afficher le lecteur et le volume");
  }

  function render() {
    playButton.disabled = false;
    playButton.textContent = playing ? "Son on" : "Son off";
    playButton.setAttribute("aria-pressed", String(playing));
    playButton.setAttribute("aria-label", playing ? "Mettre le son en pause" : "Activer le son");
    if (failed) playButton.setAttribute("aria-label", widget ? "Réessayer la lecture" : "Ouvrir le lecteur SoundCloud");
    if (loading && wantsPlayback) playButton.setAttribute("aria-label", "Annuler le démarrage du son");
    volumeControl.disabled = !ready;
    nextButton.hidden = mixes.length < 2;
    nextButton.disabled = !widget;
  }

  function updateTitle() {
    titleLink.textContent = mixes[currentIndex].title;
    titleLink.href = mixes[currentIndex].url;
  }

  function unavailable() {
    clearTimeout(loadTimer);
    clearTimeout(playTimer);
    actionVersion += 1;
    pendingPlay = null;
    ready = false;
    loading = false;
    failed = true;
    playing = false;
    status.textContent = "Le lecteur est indisponible. Réessayez ou ouvrez le mix sur SoundCloud avec son titre.";
    render();
  }

  function requestPlay() {
    if (!ready) return;
    clearTimeout(playTimer);
    const version = ++actionVersion;
    const sourceVersion = loadVersion;
    pendingPlay = { cancelled: false };
    wantsPlayback = true;
    status.textContent = "Démarrage du son…";
    try {
      widget.play();
      playTimer = setTimeout(() => {
        if (version !== actionVersion || sourceVersion !== loadVersion || !ready) return;
        try {
          widget.isPaused((paused) => {
            if (version !== actionVersion || sourceVersion !== loadVersion || !ready) return;
            pendingPlay = null;
            if (paused) {
              wantsPlayback = false;
              status.textContent = "Activez le son pour écouter. Le lecteur SoundCloud est aussi accessible via « Lecteur ».";
              render();
            }
          });
        } catch {
          unavailable();
        }
      }, 1800);
    } catch {
      unavailable();
    }
    render();
  }

  function sourceReady(version) {
    if (version !== loadVersion) return;
    clearTimeout(loadTimer);
    ready = true;
    loading = false;
    failed = false;
    try {
      widget.setVolume(Number(volumeControl.value));
      status.textContent = "Mix prêt à écouter.";
      if (wantsPlayback) requestPlay();
      else render();
    } catch {
      unavailable();
    }
  }

  function loadMix(index, shouldPlay) {
    const version = ++loadVersion;
    actionVersion += 1;
    clearTimeout(playTimer);
    clearTimeout(loadTimer);
    pendingPlay = null;
    currentIndex = index;
    wantsPlayback = shouldPlay;
    ready = false;
    loading = true;
    failed = false;
    playing = false;
    updateTitle();
    status.textContent = "Chargement du mix…";
    render();
    loadTimer = setTimeout(() => {
      if (version === loadVersion) unavailable();
    }, 12000);
    try {
      widget.load(mixes[index].url, {
        auto_play: false,
        callback: () => sourceReady(version)
      });
    } catch {
      unavailable();
    }
  }

  moreButton.addEventListener("click", () => setPanel(panel.hidden));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      setPanel(false);
      moreButton.focus();
    }
  });

  playButton.addEventListener("click", () => {
    if (!widget) {
      setPanel(true);
      return;
    }
    if (playing || (pendingPlay && !pendingPlay.cancelled) || (loading && wantsPlayback)) {
      wantsPlayback = false;
      actionVersion += 1;
      clearTimeout(playTimer);
      if (pendingPlay) pendingPlay.cancelled = true;
      const version = actionVersion;
      playTimer = setTimeout(() => {
        if (version !== actionVersion) return;
        pendingPlay = null;
        render();
      }, 1200);
      rememberPause(true);
      try {
        widget.pause();
      } catch {
        unavailable();
      }
      status.textContent = "Son en pause.";
      render();
      return;
    }
    rememberPause(false);
    wantsPlayback = true;
    if (failed) loadMix(currentIndex, true);
    else if (ready) requestPlay();
    else render();
  });

  volumeControl.addEventListener("input", () => {
    if (!ready) return;
    try {
      widget.setVolume(Number(volumeControl.value));
    } catch {
      unavailable();
    }
  });

  nextButton.addEventListener("click", () => {
    if (!widget || mixes.length < 2) return;
    rememberPause(false);
    loadMix((currentIndex + 1) % mixes.length, true);
  });

  updateTitle();
  if (!window.SC || typeof window.SC.Widget !== "function") {
    unavailable();
    return;
  }

  try {
    widget = window.SC.Widget(frame);
    const events = window.SC.Widget.Events;
    let firstReady = true;
    widget.bind(events.READY, () => {
      if (!firstReady) return;
      firstReady = false;
      if (loadVersion === 0) sourceReady(0);
    });
    widget.bind(events.PLAY, () => {
      const cancelled = pendingPlay && pendingPlay.cancelled;
      clearTimeout(playTimer);
      actionVersion += 1;
      pendingPlay = null;
      playing = true;
      failed = false;
      if (cancelled) {
        // Cancel only an outstanding parent play, while native controls remain usable.
        try {
          widget.pause();
        } catch {
          unavailable();
        }
      } else {
        wantsPlayback = true;
        rememberPause(false);
        status.textContent = "Lecture du mix.";
      }
      render();
    });
    widget.bind(events.PAUSE, () => {
      playing = false;
      if (pendingPlay && pendingPlay.cancelled) pendingPlay = null;
      // A natural track ending can emit PAUSE before FINISH.
      status.textContent = loading ? "Chargement du mix…" : "Son en pause.";
      render();
    });
    widget.bind(events.FINISH, () => {
      playing = false;
      if (!wantsPlayback) {
        render();
        return;
      }
      if (mixes.length > 1) loadMix((currentIndex + 1) % mixes.length, true);
      else {
        try {
          widget.seekTo(0);
          requestPlay();
        } catch {
          unavailable();
        }
      }
    });
    widget.bind(events.ERROR, unavailable);
    loadTimer = setTimeout(unavailable, 12000);
    render();
  } catch {
    unavailable();
  }
})();
