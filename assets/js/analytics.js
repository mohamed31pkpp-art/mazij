// إحصائيات مَزيج: زيارات وحضور لحظي وGA4 اختياري. معرّفات مجهولة فقط.
(function () {
  'use strict';
  if (/admin\.html/.test(location.pathname)) return;
  function rid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }
  var visitorId, sessionId;
  try {
    visitorId = localStorage.getItem('mazij_visitor_id') || rid();
    localStorage.setItem('mazij_visitor_id', visitorId);
    sessionId = sessionStorage.getItem('mazij_session_id') || rid();
    sessionStorage.setItem('mazij_session_id', sessionId);
  } catch (e) { visitorId = rid(); sessionId = rid(); }
  var page = (location.pathname.split('/').pop() || 'index.html');
  var params = new URLSearchParams(location.search);
  var source = params.get('utm_source') || '';
  if (!source && document.referrer) {
    try { source = new URL(document.referrer).hostname; } catch (e) {}
  }
  if (!source) source = 'direct';
  var base = { visitorId: visitorId, sessionId: sessionId, page: page, source: source,
    utmMedium: params.get('utm_medium') || '', utmCampaign: params.get('utm_campaign') || '' };
  function track(type, extra) {
    var ev = Object.assign({}, base, extra || {}, { type: type });
    if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.trackEvent(ev); });
    if (window.gtag) gtag('event', type, extra || {});
  }
  // GA4 عند ملء Measurement ID في config.js
  var ga4 = (window.MAZIJ_CONFIG || {}).ga4MeasurementId;
  if (ga4) {
    var s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ga4;
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { dataLayer.push(arguments); };
    gtag('js', new Date()); gtag('config', ga4);
  }
  track('pageview');
  document.addEventListener('mazij:product-view', function (e) {
    track('product_view', { productId: e.detail.id, productName: e.detail.name });
    if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.logActivity(e.detail.id); });
  });
  document.addEventListener('mazij:add-to-cart', function (e) {
    track('add_to_cart', { productId: e.detail.productId || e.detail.id, productName: e.detail.name });
  });
  document.addEventListener('mazij:order-placed', function (e) {
    track('order', { orderId: e.detail.id });
  });
  function beat() {
    if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.heartbeat(sessionId, page); });
  }
  beat();
  setInterval(function () { if (!document.hidden) beat(); }, 25000);
  if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.logActivity(null); });
})();
