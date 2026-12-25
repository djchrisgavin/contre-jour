/* CONTREJOUR — audience tracking disabled; remove the previous local choices and GA cookies. */
(() => {
  'use strict';
  window['ga-disable-G-Q73DC83HMQ'] = true;
  document.documentElement.setAttribute('data-analytics-state', 'disabled');
  try { localStorage.removeItem('contrejour.analytics-consent.v1'); } catch (_) {}
  try { sessionStorage.removeItem('contrejour.analytics-denied.v1'); } catch (_) {}
  const domains = ['', location.hostname, '.' + location.hostname, 'contre-jour.club', '.contre-jour.club'];
  document.cookie.split(';').map(part => part.trim().split('=')[0]).filter(name => /^_ga(?:_|$)/.test(name)).forEach(name => {
    domains.forEach(domain => {
      document.cookie = name + '=; Max-Age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/' +
        (domain ? '; domain=' + domain : '') + '; SameSite=Lax; Secure';
    });
  });
  document.getElementById('analytics-consent')?.remove();
  document.querySelectorAll('[data-analytics-settings]').forEach(button => button.hidden = true);
})();
