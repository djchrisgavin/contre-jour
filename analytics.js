/* CONTREJOUR — consent-first GA4. No Google tag is loaded before opt-in. */
(() => {
  'use strict';

  const script = document.currentScript;
  const measurementId = script && script.getAttribute('data-measurement-id');
  const productionHost = /^(www\.)?contre-jour\.club$/i.test(location.hostname);
  if (!/^G-[A-Z0-9]+$/.test(measurementId || '') || !productionHost || location.protocol !== 'https:') {
    document.documentElement.setAttribute('data-analytics-state', 'unconfigured');
    return;
  }

  const STORAGE_KEY = 'contrejour.analytics-consent.v1';
  const SESSION_DENIAL = 'contrejour.analytics-denied.v1';
  const CHOICE_LIFETIME = 180 * 24 * 60 * 60 * 1000;
  const COOKIE_LIFETIME = CHOICE_LIFETIME / 1000;
  const canonicalOrigin = 'https://contre-jour.club';
  const knownPaths = new Set(['/', '/index.html', '/confidentialite.html']);
  const pagePath = knownPaths.has(location.pathname) && location.pathname !== '/index.html' ? location.pathname : '/';
  const pageLocation = canonicalOrigin + pagePath;
  const pageTitle = pagePath === '/confidentialite.html' ? 'CONTREJOUR · Confidentialité' : 'CONTREJOUR · After party Marseille';
  const disableKey = 'ga-disable-' + measurementId;
  const seenEvents = new Set();
  let choice = null;
  let expiresAt = 0;
  let active = false;
  let configured = false;
  let pageViewSent = false;
  let googleScript = null;
  let eventObserver = null;
  let radioObserver = null;
  let expiryTimer = null;
  let banner = null;
  let previousFocus = null;
  let radioWasPlaying = false;

  function setState(value) {
    document.documentElement.setAttribute('data-analytics-state', value);
  }

  function getStoredChoice() {
    // A session denial also protects against a stale grant when persistent storage fails.
    try {
      const denialExpiry = Number(sessionStorage.getItem(SESSION_DENIAL));
      if (denialExpiry > Date.now() && denialExpiry <= Date.now() + CHOICE_LIFETIME) return { choice: 'denied', expiresAt: denialExpiry };
    } catch (_) { /* Persistent storage can still be available. */ }
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      const now = Date.now();
      if (saved && saved.version === 1 && (saved.choice === 'granted' || saved.choice === 'denied') &&
          Number.isFinite(saved.decidedAt) && Number.isFinite(saved.expiresAt) &&
          saved.decidedAt <= now && saved.expiresAt > now &&
          saved.expiresAt - saved.decidedAt === CHOICE_LIFETIME) return saved;
    } catch (_) { /* No stored permission means no tracking. */ }
    return null;
  }

  function storeChoice(value) {
    const decidedAt = Date.now();
    const saved = { version: 1, choice: value, decidedAt, expiresAt: decidedAt + CHOICE_LIFETIME };
    let persisted = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      persisted = localStorage.getItem(STORAGE_KEY) === JSON.stringify(saved);
    } catch (_) { /* The choice remains valid in memory for this page. */ }
    try {
      if (value === 'denied') sessionStorage.setItem(SESSION_DENIAL, String(saved.expiresAt));
      else sessionStorage.removeItem(SESSION_DENIAL);
    } catch (_) { /* Do not require storage to refuse. */ }
    choice = value;
    expiresAt = saved.expiresAt;
    return persisted;
  }

  function clearGoogleCookies() {
    let names = [];
    try {
      names = document.cookie.split(';').map(part => part.trim().split('=')[0])
        .filter(name => /^_ga(?:_|$)/.test(name));
    } catch (_) { return; }
    const host = location.hostname.toLowerCase();
    const domains = ['', host, '.' + host, 'contre-jour.club', '.contre-jour.club'];
    const paths = new Set(['/']);
    // GA is configured with path=/; also remove any previous path-specific cookie.
    const segments = location.pathname.split('/').filter(Boolean);
    let path = '';
    for (let i = 0; i < segments.length; i += 1) {
      path += '/' + segments[i];
      paths.add(path);
      paths.add(path + '/');
    }
    names.forEach(name => {
      domains.forEach(domain => {
        paths.forEach(cookiePath => {
          document.cookie = name + '=; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=' + cookiePath +
            (domain ? '; domain=' + domain : '') + '; SameSite=Lax; Secure';
        });
      });
    });
  }

  function stopObservers() {
    if (eventObserver) eventObserver.disconnect();
    if (radioObserver) radioObserver.disconnect();
    eventObserver = null;
    radioObserver = null;
    if (expiryTimer) clearTimeout(expiryTimer);
    expiryTimer = null;
  }

  function stopAnalytics() {
    active = false;
    window[disableKey] = true;
    stopObservers();
    if (googleScript) googleScript.remove();
    googleScript = null;
    // No consent-update command here: it could produce a cookieless consent ping.
    clearGoogleCookies();
  }

  function reloadIsSafe() {
    try {
      if (Number(sessionStorage.getItem(SESSION_DENIAL)) > Date.now()) return true;
    } catch (_) { /* Check persistent storage instead. */ }
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!saved || saved.choice !== 'granted' || saved.expiresAt <= Date.now()) return true;
      localStorage.removeItem(STORAGE_KEY);
      return localStorage.getItem(STORAGE_KEY) === null;
    } catch (_) { return false; }
  }

  function expireConsent() {
    if (choice !== 'granted' || expiresAt > Date.now()) return;
    stopAnalytics();
    choice = null;
    expiresAt = 0;
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) { /* Expired grants are ignored on reload. */ }
    setState('waiting');
    showBanner(false);
    // Unload the already-executed Google runtime; the expired grant cannot reactivate it.
    if (configured && reloadIsSafe()) location.reload();
  }

  function hasConsent() {
    if (choice === 'granted' && expiresAt <= Date.now()) expireConsent();
    return active && choice === 'granted' && expiresAt > Date.now();
  }

  function scheduleExpiry() {
    if (expiryTimer) clearTimeout(expiryTimer);
    const remaining = expiresAt - Date.now();
    expiryTimer = setTimeout(() => {
      if (expiresAt <= Date.now()) expireConsent();
      else scheduleExpiry();
    }, Math.min(Math.max(remaining, 1), 2147483647));
  }

  function sanitizedReferrer() {
    try {
      const referrer = new URL(document.referrer);
      return /^https?:$/.test(referrer.protocol) ? referrer.origin : '';
    } catch (_) { return ''; }
  }

  function campaignFields() {
    const parameters = new URLSearchParams(location.search);
    const lists = {
      campaign_source: ['utm_source', ['qr', 'flyer', 'instagram', 'facebook', 'shotgun', 'newsletter', 'danceteria']],
      campaign_medium: ['utm_medium', ['qr', 'print', 'social', 'email', 'referral', 'paid_social']],
      campaign_name: ['utm_campaign', ['permanent', 'lancement_2027', 'contrejour_2027', '2027-01-23', '2027-01-31', '2027-02-07', '2027-02-21']],
      campaign_content: ['utm_content', ['flyer_a6', 'affiche_a3', 'affiche_a2', 'story', 'bio', 'newsletter', 'shotgun']]
    };
    // Empty overrides prevent arbitrary incoming UTM values from becoming campaign data.
    const fields = { campaign_id: '', campaign_term: '' };
    Object.keys(lists).forEach(field => {
      const [parameter, allowed] = lists[field];
      const candidate = parameters.get(parameter);
      fields[field] = allowed.includes(candidate) ? candidate : '';
    });
    return fields;
  }

  function sendEvent(name, parameters) {
    if (!hasConsent()) return;
    // Callers supply only fixed event names, enum surfaces/modes and validated dates.
    window.gtag('event', name, Object.assign({ send_to: measurementId }, parameters));
  }

  function eventDate(element) {
    const section = element && element.closest ? element.closest('.event') : null;
    const time = (section || document.getElementById('next'))?.querySelector('time[datetime]');
    const date = time && time.getAttribute('datetime');
    return /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : null;
  }

  function withDate(element, parameters) {
    const date = eventDate(element);
    return date ? Object.assign({ event_date: date }, parameters) : parameters;
  }

  function visible(element) {
    return element && !element.closest('[hidden]');
  }

  function startObservers() {
    if ('IntersectionObserver' in window) {
      eventObserver = new IntersectionObserver(entries => {
        if (!hasConsent()) return;
        entries.forEach(entry => {
          const date = eventDate(entry.target);
          if (entry.isIntersecting && entry.intersectionRatio >= 0.35 && visible(entry.target) && date && !seenEvents.has(date)) {
            seenEvents.add(date);
            sendEvent('event_view', { event_date: date, surface: 'programme' });
          }
        });
      }, { threshold: [0.35] });
      document.querySelectorAll('.event').forEach(section => eventObserver.observe(section));
    }
    const radio = document.getElementById('radio-play');
    if (radio && 'MutationObserver' in window) {
      radioWasPlaying = radio.getAttribute('aria-pressed') === 'true';
      radioObserver = new MutationObserver(() => {
        const playing = radio.getAttribute('aria-pressed') === 'true';
        if (hasConsent() && playing && !radioWasPlaying) sendEvent('radio_start', { surface: 'radio' });
        radioWasPlaying = playing;
      });
      radioObserver.observe(radio, { attributes: true, attributeFilter: ['aria-pressed'] });
    }
  }

  function activateAnalytics() {
    if (active || choice !== 'granted' || expiresAt <= Date.now()) return;
    window[disableKey] = false;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    if (!configured) {
      window.gtag('consent', 'default', {
        analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'
      });
      window.gtag('set', 'ads_data_redaction', true);
      window.gtag('set', 'url_passthrough', false);
      window.gtag('set', {
        page_location: pageLocation,
        page_referrer: sanitizedReferrer(),
        page_title: pageTitle,
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
    }
    window.gtag('consent', 'update', {
      analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied'
    });
    if (!configured) {
      window.gtag('js', new Date());
      window.gtag('config', measurementId, Object.assign({
        send_page_view: false,
        page_location: pageLocation,
        page_referrer: sanitizedReferrer(),
        page_title: pageTitle,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_expires: COOKIE_LIFETIME,
        cookie_update: false,
        cookie_path: '/',
        cookie_flags: 'SameSite=Lax;Secure'
      }, campaignFields()));
      configured = true;
      googleScript = document.createElement('script');
      googleScript.async = true;
      googleScript.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(measurementId);
      googleScript.referrerPolicy = 'origin';
      googleScript.setAttribute('data-contrejour-analytics', '');
      googleScript.addEventListener('error', () => { if (active) setState('blocked'); });
      document.head.appendChild(googleScript);
    }
    active = true;
    setState('active');
    if (!pageViewSent) {
      pageViewSent = true;
      sendEvent('page_view', { page_location: pageLocation, page_referrer: sanitizedReferrer(), page_title: pageTitle });
    }
    startObservers();
    scheduleExpiry();
  }

  function choose(value) {
    const hadRuntime = configured;
    storeChoice(value);
    hideBanner(true);
    if (value === 'granted') activateAnalytics();
    else {
      stopAnalytics();
      setState('denied');
      // Reload removes the runtime as well as preventing all future gtag events.
      // If storage is unavailable and a stale grant cannot be cleared, keep this page disabled.
      if (hadRuntime && reloadIsSafe()) location.reload();
    }
  }

  function showBanner(focus) {
    if (!banner) return;
    previousFocus = focus ? document.activeElement : null;
    banner.hidden = false;
    document.querySelectorAll('[data-analytics-settings]').forEach(button => button.setAttribute('aria-expanded', 'true'));
    if (focus) banner.querySelector('p').focus({ preventScroll: true });
  }

  function hideBanner(restoreFocus) {
    if (!banner) return;
    banner.hidden = true;
    document.querySelectorAll('[data-analytics-settings]').forEach(button => button.setAttribute('aria-expanded', 'false'));
    if (restoreFocus && previousFocus && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    previousFocus = null;
  }

  function buildUI() {
    let privacyURL = '/confidentialite.html#statistiques';
    try {
      const supplied = new URL(script.getAttribute('data-privacy-url') || privacyURL, location.origin);
      if (supplied.origin === location.origin && supplied.pathname === '/confidentialite.html') privacyURL = supplied.pathname + supplied.hash;
    } catch (_) { /* Use the local privacy page. */ }
    banner = document.createElement('section');
    banner.id = 'analytics-consent';
    banner.className = 'analytics-consent';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Choix des statistiques');
    banner.hidden = true;
    banner.innerHTML = '<p tabindex="-1">Google Analytics mesure les visites et les clics uniquement avec ton accord.</p>' +
      '<div class="analytics-consent-actions"><button type="button" data-analytics-choice="granted">Accepter</button>' +
      '<button type="button" data-analytics-choice="denied">Refuser</button><a class="analytics-consent-info">Infos</a></div>';
    banner.querySelector('a').setAttribute('href', privacyURL);
    document.body.appendChild(banner);
    document.querySelectorAll('[data-analytics-settings]').forEach(button => {
      button.hidden = false;
      button.setAttribute('aria-controls', banner.id);
      button.setAttribute('aria-expanded', 'false');
    });
  }

  function transportMode(link) {
    const allowed = ['walking', 'transit', 'bicycle', 'scooter', 'uber'];
    const explicit = link.getAttribute('data-analytics-transport');
    if (allowed.includes(explicit)) return explicit;
    if (link.id === 'route-uber') return 'uber';
    const mode = link.getAttribute('data-route-mode');
    if (mode === 'walking' || mode === 'transit') return mode;
    if (mode === 'bicycling') {
      // Existing markup has bicycle, then scooter; explicit attrs keep this stable if reordered.
      const cycling = Array.from(document.querySelectorAll('.route-option[data-route-mode="bicycling"]'));
      return cycling.indexOf(link) === 1 ? 'scooter' : 'bicycle';
    }
    return null;
  }

  document.addEventListener('click', event => {
    const target = event.target && event.target.closest ? event.target : event.target?.parentElement;
    if (!target || !target.closest) return;
    const settings = target.closest('[data-analytics-settings]');
    if (settings) { event.preventDefault(); showBanner(true); return; }
    const decision = target.closest('[data-analytics-choice]');
    if (decision && banner.contains(decision)) { choose(decision.getAttribute('data-analytics-choice')); return; }
    if (!hasConsent()) return;
    const ticket = target.closest('.ticket, #route-ticket');
    if (ticket && visible(ticket) && ticket.hasAttribute('href')) {
      sendEvent('ticket_click', withDate(ticket, { surface: ticket.id === 'route-ticket' ? 'directions' : 'event' }));
      return;
    }
    const route = target.closest('[data-route-open]');
    if (route) {
      const surface = route.closest('.site-footer') ? 'footer' : 'event';
      // The site's own click handler opens the dialog first; a failed opening is not counted.
      setTimeout(() => {
        const dialog = document.getElementById('route-dialog');
        if (hasConsent() && dialog && dialog.hasAttribute('open')) sendEvent('directions_open', withDate(route, { surface }));
      }, 0);
      return;
    }
    const transport = target.closest('.route-option, #route-uber');
    if (transport && visible(transport) && transport.hasAttribute('href')) {
      const mode = transportMode(transport);
      if (mode) sendEvent('transport_select', withDate(transport, { surface: 'directions', transport_mode: mode }));
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && banner && !banner.hidden) hideBanner(true);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) expireConsent(); });
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY) return;
    const saved = getStoredChoice();
    if (active && (!saved || saved.choice !== 'granted')) {
      stopAnalytics();
      choice = saved ? saved.choice : null;
      expiresAt = saved ? saved.expiresAt : 0;
      setState(choice === 'denied' ? 'denied' : 'waiting');
      if (choice === null) showBanner(false);
      if (configured && reloadIsSafe()) location.reload();
    }
  });

  buildUI();
  const saved = getStoredChoice();
  choice = saved ? saved.choice : null;
  expiresAt = saved ? saved.expiresAt : 0;
  if (choice === 'granted') activateAnalytics();
  else {
    window[disableKey] = true;
    clearGoogleCookies();
    setState(choice === 'denied' ? 'denied' : 'waiting');
    if (!choice) showBanner(false);
  }
})();
