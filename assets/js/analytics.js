// إحصائيات مَزيج: نشاط مفصّل بأسماء عربية وحضور لحظي وGA4.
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
  var TITLES = {'index.html':'الصفحة الرئيسية','perfumes.html':'العطور','watches.html':'الساعات',
    'glasses.html':'النظارات','wallets.html':'المحافظ','perfume-guide.html':'دليل العطور',
    'account.html':'حسابي وطلباتي','contact.html':'تواصل معنا','admin.html':'لوحة التحكم'};
  var HASH = {'#women-perfume':'العطور الحريمي','#fresh':'العطور الرجالي الفريش',
    '#tester-package':'باكدج التيستر','#winter':'الاستوك الشتوي'};
  function pageTitle() { return HASH[location.hash] || TITLES[page] || document.title.split('|')[0].trim() || page; }
  var ua = navigator.userAgent || '';
  function deviceInfo() {
    var os = /iPhone|iPad|iPod/i.test(ua) ? 'iOS' : /Android/i.test(ua) ? 'أندرويد' :
      /Windows/i.test(ua) ? 'ويندوز' : /Macintosh/i.test(ua) ? 'ماك' : /Linux/i.test(ua) ? 'لينكس' : 'غير معروف';
    var browser = /Edg\//i.test(ua) ? 'Edge' : /OPR\//i.test(ua) ? 'Opera' :
      /SamsungBrowser/i.test(ua) ? 'Samsung Internet' : /Chrome\//i.test(ua) ? 'Chrome' :
      /Firefox\//i.test(ua) ? 'Firefox' : /Safari\//i.test(ua) ? 'Safari' : 'متصفح';
    var model = '';
    var m = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|\))/i);
    if (m && !/^(K|wv)$/i.test(m[1].trim())) model = m[1].trim();
    if (/iPhone/i.test(ua)) model = 'iPhone';
    if (/iPad/i.test(ua)) model = 'iPad';
    var type = /iPhone|Android.*Mobile|Mobile/i.test(ua) ? 'موبايل' :
      /iPad|Tablet/i.test(ua) ? 'تابلت' : 'كمبيوتر';
    return { type: type, os: os, browser: browser, model: model,
      screen: (screen.width || '') + '×' + (screen.height || ''),
      label: [model || type, os, browser].filter(Boolean).join(' · ') };
  }
  var dev = deviceInfo();
  var device = dev.label;
  // موقع تقريبي من الـIP (مدينة/محافظة بس، مش عنوان بيت) — خدمة مجانية
  var geo = null;
  try { geo = JSON.parse(sessionStorage.getItem('mazij_geo') || 'null'); } catch (e) {}
  if (!geo) {
    fetch('https://ipapi.co/json/').then(function (r) { return r.json(); }).then(function (g) {
      if (!g || g.error) return;
      geo = { city: g.city || '', region: g.region || '', country: g.country_name || '',
        isp: g.org || '', ip: g.ip || '' };
      try { sessionStorage.setItem('mazij_geo', JSON.stringify(geo)); } catch (e) {}
      beat();
    }).catch(function () {});
  }
  var sessionStart = Date.now(), pagesViewed = 1, currentAction = 'بيتصفح ' + pageTitle();
  try {
    sessionStart = Number(sessionStorage.getItem('mazij_session_start') || Date.now());
    sessionStorage.setItem('mazij_session_start', String(sessionStart));
    pagesViewed = Number(sessionStorage.getItem('mazij_pages_viewed') || 0) + 1;
    sessionStorage.setItem('mazij_pages_viewed', String(pagesViewed));
  } catch (e) {}
  var params = new URLSearchParams(location.search);
  var source = String(params.get('utm_source') || '').slice(0, 100);
  if (!source && document.referrer) { try { source = new URL(document.referrer).hostname; } catch (e) {} }
  if (!source) source = 'direct';
  var sourceLabel = {'direct':'دخول مباشر','facebook.com':'فيسبوك','www.facebook.com':'فيسبوك',
    'instagram.com':'إنستجرام','www.instagram.com':'إنستجرام','google.com':'بحث جوجل',
    'www.google.com':'بحث جوجل','wa.me':'واتساب','tiktok.com':'تيك توك','www.tiktok.com':'تيك توك'}[source] || source;
  function identity() {
    var u = window.MazijCloud && MazijCloud.user();
    var p = (window.MazijCloud && MazijCloud.profile()) || {};
    if (!u) return { personName: 'زائر', personPhone: '', personEmail: '' };
    return { personName: p.name || u.displayName || 'عميل مسجل',
      personPhone: p.phone || MazijCloud.syntheticPhone(u.email) || '',
      personEmail: p.email || (/customers\.mazij-store\.app$/.test(u.email||'') ? '' : (u.email || '')) };
  }
  function baseNow() {
    return { visitorId: visitorId, sessionId: sessionId, page: page, pageTitle: pageTitle(),
      device: device, deviceInfo: dev, geo: geo, action: currentAction,
      sessionStart: new Date(sessionStart).toISOString(), pagesViewed: pagesViewed,
      referrer: document.referrer || '',
      source: source, sourceLabel: sourceLabel,
      utmMedium: String(params.get('utm_medium') || '').slice(0, 100),
      utmCampaign: String(params.get('utm_campaign') || '').slice(0, 100) };
  }
  var base = baseNow();
  var sentKeys = {}, lastCartAt = {};
  function track(type, extra) {
    // حماية حصة Firestore: أحداث مكررة في نفس الجلسة لا تُكتب تاني
    var key = type + '|' + page + '|' + ((extra && (extra.productId || extra.orderId)) || '');
    if (type === 'pageview' || type === 'product_view' || type === 'checkout_start' || type === 'login') {
      if (sentKeys[key]) { if (window.gtag) gtag('event', type, extra || {}); return; }
      sentKeys[key] = true;
    }
    if (type === 'add_to_cart') {
      var pid = (extra && extra.productId) || '';
      if (Date.now() - (lastCartAt[pid] || 0) < 60000) return;
      lastCartAt[pid] = Date.now();
    }
    var ev = Object.assign({}, baseNow(), identity(), extra || {}, { type: type, pageTitle: pageTitle() });
    if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.trackEvent(ev); });
    if (window.gtag) gtag('event', type, extra || {});
  }
  window.MazijAnalytics = { track: track, visitorId: visitorId, sessionId: sessionId,
    deviceInfo: function () { return Object.assign({}, dev, { geo: geo }); } };
  var ga4 = (window.MAZIJ_CONFIG || {}).ga4MeasurementId;
  if (ga4) {
    var s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ga4;
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { dataLayer.push(arguments); };
    gtag('js', new Date()); gtag('config', ga4);
  }
  var pvSent = false;
  function pageview() { if (!pvSent) { pvSent = true; track('pageview'); } }
  if (window.MazijCloud) MazijCloud.ready.then(pageview); else pageview();
  setTimeout(pageview, 2500);
  document.addEventListener('mazij:product-view', function (e) {
    currentAction = 'بيشوف منتج: ' + e.detail.name;
    track('product_view', { productId: e.detail.id, productName: e.detail.name });
    beat();
    if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.logActivity(e.detail.id); });
  });
  document.addEventListener('mazij:add-to-cart', function (e) {
    currentAction = 'ضاف للسلة: ' + (e.detail.name || '');
    track('add_to_cart', { productId: e.detail.productId || e.detail.id, productName: e.detail.name });
    beat();
  });
  document.addEventListener('mazij:checkout-start', function () {
    currentAction = 'بيكمل طلب في السلة';
    track('checkout_start'); beat();
  });
  window.addEventListener('hashchange', function () {
    currentAction = 'بيتصفح ' + pageTitle(); beat();
  });
  document.addEventListener('mazij:order-placed', function (e) {
    track('order', { orderId: e.detail.id, personName: e.detail.name || identity().personName,
      personPhone: e.detail.phone || identity().personPhone });
  });
  var wasUser = null;
  if (window.MazijCloud) MazijCloud.onAuth(function (u) {
    if (u && wasUser !== u.uid) { wasUser = u.uid; track('login'); beat(); }
    if (!u) wasUser = null;
  });
  function beat() {
    if (window.MazijCloud) MazijCloud.ready.then(function () {
      MazijCloud.heartbeat(sessionId, page, Object.assign({}, baseNow(), identity(), { pageTitle: pageTitle() }));
    });
  }
  beat(); setInterval(function () { if (!document.hidden) beat(); }, 60000);
  if (window.MazijCloud) MazijCloud.ready.then(function () { MazijCloud.logActivity(null); });
})();
