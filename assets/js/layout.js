// هيكل متجر مَزيج المشترك: هيدر، فوتر، سلة، مودال تفاصيل، إتمام طلب.
// القوالب هنا ثابتة تمامًا (بدون بيانات ديناميكية)؛ كل بيانات المنتجات والطلبات
// تُبنى بـcreateElement وtextContent فقط.
(function () {
  'use strict';
  var settings = MazijStore.getSettings();
  var cart = MazijStore.getCart();
  function originalOf(c) {
    if (c.original != null && Number(c.original) >= Number(c.price)) return Number(c.original);
    var guess = Math.round(Number(c.price) / 0.9);
    for (var d = -2; d <= 2; d++) if (MazijSale(guess + d) === Number(c.price)) return guess + d;
    return guess;
  }
  function repriceCart() {
    cart.forEach(function (c) {
      if (!c.saleApplied) { c.original = Number(c.price); c.saleApplied = true; }
      else if (c.original == null) c.original = originalOf(c);
      c.price = MazijSale(c.original);
    });
    MazijStore.saveCart(cart);
  }
  repriceCart();
  function priceBlock(host, original) {
    host.textContent = '';
    var offer = window.MazijOffer ? MazijOffer() : { enabled: true, percent: 10, label: 'خصم الافتتاح' };
    if (!offer.enabled) {
      host.appendChild(el('span', 'price-now', money(original)));
      return;
    }
    var old = el('span', 'price-old', money(original));
    var now = el('span', 'price-now', money(MazijSale(original)));
    var off = el('span', 'price-off', 'خصم ' + offer.percent + '%');
    host.appendChild(old); host.appendChild(now); host.appendChild(off);
  }
  var proofData = '';
  var orderJustPlaced = false;
  var WA = 'https://wa.me/' + window.MAZIJ_CONFIG.whatsapp;
  // ساعات بدون معاينة على الإيد بطلب محمد: شي إن مستطيلة بفصوص، روليكس ضهر شفاف، ترند ذهبية تايجر
  var NO_ONHAND = { 'watch-142': 1, 'watch-83': 1, 'watch-144': 1 };
  var GOVERNORATES = ['القاهرة','الجيزة','الإسكندرية','الدقهلية','الشرقية','الغربية','المنوفية','القليوبية','البحيرة','كفر الشيخ','دمياط','بورسعيد','الإسماعيلية','السويس','الفيوم','بني سويف','المنيا','أسيوط','سوهاج','قنا','الأقصر','أسوان','البحر الأحمر','الوادي الجديد','مطروح','شمال سيناء','جنوب سيناء'];
  var NAV = [
    { page: 'home', href: 'index.html', label: 'الرئيسية' },
    { page: 'perfumes', href: 'perfumes.html', label: 'العطور' },
    { page: 'watches', href: 'watches.html', label: 'الساعات' },
    { page: 'glasses', href: 'glasses.html', label: 'النظارات' },
    { page: 'wallets', href: 'wallets.html', label: 'المحافظ' },
    { page: 'guide', href: 'perfume-guide.html', label: 'دليل العطور' },
    { page: 'contact', href: 'contact.html', label: 'تواصل معنا', short: 'تواصل' }
  ];

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function icon(cls) {
    var i = el('i', cls); i.setAttribute('aria-hidden', 'true'); return i;
  }
  function money(n) { return Number(n).toLocaleString('ar-EG') + ' جنيه'; }
  function normalize(s) {
    return String(s || '').replace(/[ً-ٰٟ]/g, '')
      .replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim().toLowerCase();
  }
  var toastEl;
  function toast(msg) {
    if (!toastEl) return;
    clearTimeout(toastEl._h);
    toastEl.classList.remove('show');
    toastEl.textContent = msg;
    void toastEl.offsetWidth;
    toastEl.classList.add('show');
    toastEl._h = setTimeout(function () { toastEl.classList.remove('show'); }, 2000);
  }

  // ---------- الهيكل الثابت ----------
  var page = document.body.dataset.page || '';
  var headerHost = el('div', 'header-host');
  headerHost.innerHTML =
    '<div class="topbar" id="topbar"></div>' +
    '<header class="site"><div class="wrap header-in">' +
      '<button class="icon-btn menu-btn" id="menuBtn" type="button" aria-label="فتح القائمة الرئيسية" aria-haspopup="dialog">' +
        '<span></span><span></span><span></span>' +
      '</button>' +
      '<a class="brand" href="' + window.MAZIJ_BASE + 'index.html" aria-label="مَزيج — الرئيسية">' +
        '<img src="' + MazijImg('assets/img/mazij-logo.webp') + '" alt="لوجو مَزيج">' +
        '<span><span class="bname">مَزيج</span><span class="bslogan">اختياراتك في مكان واحد</span></span>' +
      '</a>' +
      '<nav class="main" aria-label="أقسام المتجر"></nav>' +
      '<button class="icon-btn search-btn" id="searchBtn" type="button" aria-label="البحث في المتجر">' +
        '<i class="ri-search-line" aria-hidden="true"></i>' +
      '</button>' +
      '<button class="icon-btn notif-btn" id="notifBtn" type="button" aria-label="إشعاراتي">' +
        '<i class="ri-notification-3-line" aria-hidden="true"></i>' +
        '<span class="notif-count" id="notifCount" hidden>0</span>' +
      '</button>' +
      '<button class="icon-btn account-btn" id="accountBtn" type="button" aria-label="تسجيل الدخول أو حسابي">' +
        '<i class="ri-user-line" aria-hidden="true"></i>' +
      '</button>' +
      '<button class="cart-btn" id="cartBtn" type="button" aria-label="فتح سلة التسوق">' +
        '<i class="ri-shopping-bag-line" aria-hidden="true"></i><span class="cart-label">السلة</span>' +
        '<span class="cart-count" id="cartCount">0</span>' +
      '</button>' +
    '</div></header>';
  document.body.insertBefore(headerHost, document.body.firstChild);

  NAV.forEach(function (item) {
    var a = el('a', item.page === page ? 'active' : null, item.label);
    a.href = window.MAZIJ_BASE + item.href;
    if (item.page === page) a.setAttribute('aria-current', 'page');
    headerHost.querySelector('nav.main').appendChild(a);
  });

  // ---------- القائمة الرئيسية المنزلقة ----------
  var MENU = [
    { page: 'home', href: 'index.html', label: 'الصفحة الرئيسية', img: 'assets/img/mazij-logo.webp' },
    { page: 'perfumes', href: 'perfumes.html', label: 'العطور', img: 'assets/img/bottle-100ml.webp' },
    { page: 'perfumes', href: 'perfumes.html#women-perfume', label: 'العطور الحريمي', img: 'assets/img/bottle-50ml.webp' },
    { page: 'perfumes', href: 'perfumes.html#fresh', label: 'العطور الرجالي', img: 'assets/img/bottle-30ml.webp' },
    { page: 'watches', href: 'watches.html', label: 'الساعات', img: 'assets/img/watch-16-rolex-metal-black.webp' },
    { page: 'glasses', href: 'glasses.html', label: 'النظارات', img: 'assets/img/glasses-06-aviator-gold-green.webp' },
    { page: 'wallets', href: 'wallets.html', label: 'المحافظ', img: 'assets/img/wallet-imported-02-black.webp' },
    { page: 'perfumes', href: 'perfumes.html#tester-package', label: 'باكدج التيستر', img: 'assets/img/testers-5-10ml.webp' },
    { page: 'guide', href: 'perfume-guide.html', label: 'دليل العطور', img: 'assets/img/bilya-raw.webp' },
    { page: 'account', href: 'account.html', label: 'حسابي وطلباتي', img: 'assets/img/mazij-logo.webp' },
    { page: 'notifications', href: 'notifications.html', label: 'إشعاراتي', img: 'assets/img/mazij-logo.webp' },
    { page: 'contact', href: 'contact.html', label: 'تواصل معنا', img: 'assets/img/mazij-logo.webp' }
  ];
  var menuHost = el('div');
  menuHost.innerHTML =
    '<div class="menu-drawer" id="menuDrawer" role="dialog" aria-modal="true" aria-label="القائمة الرئيسية">' +
      '<div class="scrim" data-close-menu></div>' +
      '<aside class="panel-menu">' +
        '<div class="menu-head"><h2>القائمة الرئيسية</h2>' +
          '<button class="close-x" type="button" data-close-menu aria-label="إغلاق القائمة">' +
            '<i class="ri-close-line" aria-hidden="true"></i></button></div>' +
        '<form class="menu-search" id="menuSearchForm" role="search">' +
          '<i class="ri-search-line" aria-hidden="true"></i>' +
          '<input type="search" id="menuSearchInput" name="mazij-search" autocomplete="off" maxlength="80" ' +
            'placeholder="ابحث عن عطر أو ساعة أو نظارة…" aria-label="البحث في المتجر">' +
        '</form>' +
        '<nav class="menu-cards" id="menuCards" aria-label="أقسام المتجر"></nav>' +
        '<div class="menu-foot" id="menuFoot"></div>' +
      '</aside>' +
    '</div>';
  document.body.appendChild(menuHost);
  var menuDrawer = menuHost.querySelector('#menuDrawer');
  var menuCards = menuHost.querySelector('#menuCards');
  MENU.forEach(function (item) {
    var a = el('a', 'menu-card' + (item.page === page ? ' active' : ''));
    a.href = window.MAZIJ_BASE + item.href;
    if (item.page === page) a.setAttribute('aria-current', 'page');
    var img = el('img'); img.src = MazijImg(item.img); img.alt = ''; img.loading = 'lazy';
    a.appendChild(img);
    a.appendChild(el('span', 'menu-card-label', item.label));
    if (item.page === page) a.appendChild(el('span', 'menu-here', 'أنت هنا'));
    a.appendChild(icon('ri-arrow-left-line'));
    menuCards.appendChild(a);
  });
  function openMenu(focusSearch) {
    menuDrawer.classList.add('open');
    document.body.style.overflow = 'hidden';
    if (focusSearch) {
      setTimeout(function () { menuHost.querySelector('#menuSearchInput').focus(); }, 80);
    }
  }
  function closeMenu() {
    menuDrawer.classList.remove('open');
    document.body.style.overflow = '';
  }
  document.getElementById('menuBtn').addEventListener('click', function () { openMenu(false); });
  document.getElementById('searchBtn').addEventListener('click', function () { openMenu(true); });
  menuDrawer.querySelectorAll('[data-close-menu]').forEach(function (n) {
    n.addEventListener('click', closeMenu);
  });
  menuHost.querySelector('#menuSearchForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var q = MazijSecurity.cap(menuHost.querySelector('#menuSearchInput').value.trim(), MazijSecurity.limits.search);
    var target = { perfumes: 'perfumes.html', watches: 'watches.html',
      glasses: 'glasses.html', wallets: 'wallets.html' }[page] || 'perfumes.html';
    window.location.href = window.MAZIJ_BASE + target + (q ? '?q=' + encodeURIComponent(q) : '');
  });

  var offerBanner = el('div', 'offer-banner');
  headerHost.appendChild(offerBanner);
  function refreshOfferChrome() {
    settings = MazijStore.getSettings();
    var offer = MazijOffer();
    var top = document.getElementById('topbar');
    if (top) {
      top.hidden = settings.announcementEnabled === false;
      top.textContent = settings.announcementText || ((offer.enabled
        ? 'خصم ' + offer.percent + '% محسوب في أسعار كل المنتجات — '
        : '') + 'التوصيل ' + settings.deliveryDaysText + '، داخل ميت سلسيل ' +
        settings.shippingMitSalsil + ' جنيهات، وداخل الدقهلية ' + settings.shippingDakahlia +
        '، وخارجها ' + settings.shippingOutside + '، ومجاني فوق ' + settings.freeAbove + ' جنيه');
    }
    var text = offer.enabled ? (settings.offerText || '') : '';
    if (text && offer.enabled) text = text.replace(/خصم\s*\d+%/, 'خصم ' + offer.percent + '%');
    offerBanner.textContent = text;
    offerBanner.hidden = !text;
    var waNum = String(settings.whatsappNumber || '201093159368').replace(/[^0-9]/g, '');
    WA = 'https://wa.me/' + waNum;
    var setText = function (id, v) { var n = document.getElementById(id); if (n) n.textContent = v; };
    var setHref = function (id, v) { var n = document.getElementById(id); var safe = MazijSecurity.safeHttpsUrl(v); if (n && safe) n.href = safe; };
    var menuFoot = document.getElementById('menuFoot');
    if (menuFoot) menuFoot.textContent = settings.shopAddress + ' — ' + settings.shopHours;
    setText('footerAbout', settings.shopName + ' — ' + settings.slogan +
      '. عطور وساعات ونظارات ومحافظ مختارة بعناية، وتوصيل لكل محافظات مصر.');
    setHref('socialFb', settings.facebookUrl);
    setHref('socialIg', settings.instagramUrl);
    setHref('socialTt', settings.tiktokUrl);
    setHref('socialWa', WA);
    var waFloat = document.getElementById('waFloat');
    if (waFloat) waFloat.href = WA + '?text=' + encodeURIComponent('أهلًا ' + settings.shopName + '، عندي استفسار');
    var fp = document.getElementById('footerPhone');
    if (fp) { fp.textContent = settings.shopPhone; fp.href = 'tel:+2' + String(settings.shopPhone).replace(/[^0-9]/g, '').replace(/^2/, ''); }
    var fa = document.getElementById('footerAddress');
    if (fa) {
      fa.textContent = settings.shopAddress + ' — افتح الخريطة';
      fa.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(settings.shopAddress);
    }
    setText('footerHours', settings.shopHours);
    setText('policyFooter', 'سياسة الاستبدال والاسترجاع: ' + settings.policyText);
    // خيارات الشحن والاستلام والدفع في فورم الطلب
    var zone = document.getElementById('zoneSelect');
    if (zone) {
      var labels = { 'mit-salsil': 'داخل ميت سلسيل — ' + settings.shippingMitSalsil + ' جنيهات',
        'dakahlia': 'داخل الدقهلية — ' + settings.shippingDakahlia + ' جنيهًا',
        'outside': 'خارج الدقهلية — ' + settings.shippingOutside + ' جنيهًا',
        'pickup': 'استلام من المحل — بدون شحن وبدون ديبوزيت' };
      Array.prototype.forEach.call(zone.options, function (o) {
        if (labels[o.value]) o.textContent = labels[o.value];
        if (o.value === 'pickup') o.hidden = settings.pickupEnabled === false;
      });
    }
    var pickupOpt = document.querySelector('.pickup-option');
    if (pickupOpt) pickupOpt.hidden = settings.pickupEnabled === false;
    setText('pickupInfo', 'استلام من المحل: ' + settings.shopAddress + '. ' + settings.shopHours +
      '. بدون شحن وبدون ديبوزيت، والدفع عند الاستلام.');
    var depChoice = document.getElementById('depositChoiceFieldset');
    if (depChoice && settings.depositEnabled === false) depChoice.hidden = true;
    var payMap = { payCodOpt: settings.payCod, payWalletOpt: settings.payWallet, payInstapayOpt: settings.payInstapay };
    Object.keys(payMap).forEach(function (id) {
      var n = document.getElementById(id);
      if (n) n.hidden = payMap[id] === false;
    });
    var hero = document.querySelector('.video-hero');
    if (hero) hero.hidden = settings.heroVideoEnabled === false;
  }
  refreshOfferChrome();
  document.addEventListener('mazij:settings', function () {
    refreshOfferChrome(); repriceCart();
    if (typeof renderCart === 'function') renderCart();
  });

  var footerHost = el('div');
  footerHost.innerHTML =
    '<footer class="site"><div class="wrap">' +
      '<div class="footer-grid">' +
        '<div><img class="logo" src="' + MazijImg('assets/img/mazij-logo.webp') + '" alt="لوجو مَزيج">' +
          '<p id="footerAbout"></p>' +
          '<div class="footer-social">' +
            '<a id="socialFb" href="https://www.facebook.com/share/1br5ugRSxT/" target="_blank" rel="noopener noreferrer" aria-label="فيسبوك مَزيج"><i class="ri-facebook-fill" aria-hidden="true"></i></a>' +
            '<a id="socialIg" href="https://www.instagram.com/mazeej56" target="_blank" rel="noopener noreferrer" aria-label="إنستجرام مَزيج"><i class="ri-instagram-line" aria-hidden="true"></i></a>' +
            '<a id="socialTt" href="https://www.tiktok.com/@mazzeg6" target="_blank" rel="noopener noreferrer" aria-label="تيك توك مَزيج"><i class="ri-tiktok-fill" aria-hidden="true"></i></a>' +
            '<a id="socialWa" href="' + WA + '" target="_blank" rel="noopener noreferrer" aria-label="واتساب مَزيج"><i class="ri-whatsapp-line" aria-hidden="true"></i></a>' +
          '</div></div>' +
        '<div><h4>أقسام المتجر</h4><ul>' +
          '<li><a href="' + window.MAZIJ_BASE + 'perfumes.html">العطور</a></li>' +
          '<li><a href="' + window.MAZIJ_BASE + 'watches.html">الساعات</a></li>' +
          '<li><a href="' + window.MAZIJ_BASE + 'glasses.html">النظارات</a></li>' +
          '<li><a href="' + window.MAZIJ_BASE + 'wallets.html">المحافظ</a></li>' +
        '</ul></div>' +
        '<div><h4>روابط سريعة</h4><ul>' +
          '<li><a href="' + window.MAZIJ_BASE + 'index.html">الرئيسية</a></li>' +
          '<li><a href="' + window.MAZIJ_BASE + 'perfumes.html#tester-package">باكدج التيستر</a></li>' +
          '<li><a href="' + window.MAZIJ_BASE + 'perfume-guide.html">دليل العطور</a></li>' +
          '<li><a href="' + window.MAZIJ_BASE + 'contact.html">تواصل معنا</a></li>' +
        '</ul></div>' +
        '<div><h4>تواصل معنا</h4><ul>' +
          '<li><a id="footerPhone" href="tel:+201093159368">01093159368</a></li>' +
          '<li><a id="footerAddress" href="#" target="_blank" rel="noopener noreferrer"></a></li>' +
          '<li id="footerHours"></li>' +
          '<li><button class="footer-link-btn" id="policyBtn" type="button">سياسة الاستبدال والاسترجاع</button></li>' +
        '</ul></div>' +
      '</div>' +
      '<div class="footer-bottom"><span id="policyFooter"></span><span>مَزيج © <span id="yearNow"></span></span></div>' +
    '</div></footer>' +
    '<a class="wa-float" id="waFloat" href="' + WA + '?text=' + encodeURIComponent('أهلًا مَزيج، عندي استفسار') +
      '" target="_blank" rel="noopener noreferrer" aria-label="تواصل معنا واتساب"><i class="ri-whatsapp-line" aria-hidden="true"></i></a>';
  document.body.appendChild(footerHost);
  footerHost.querySelector('#policyFooter').textContent =
    'سياسة الاستبدال والاسترجاع: ' + settings.policyText;
  footerHost.querySelector('#yearNow').textContent = new Date().getFullYear();
  footerHost.querySelector('#policyBtn').addEventListener('click', function () {
    var m = document.getElementById('productModal'), box = document.getElementById('modalBox');
    if (!m || !box) return;
    box.textContent = '';
    var x = el('button', 'close-x'); x.type = 'button'; x.setAttribute('aria-label', 'إغلاق');
    x.appendChild(icon('ri-close-line'));
    x.addEventListener('click', function () { m.classList.remove('open'); document.body.style.overflow = ''; });
    box.appendChild(x);
    box.appendChild(el('h3', null, 'سياسة الاستبدال والاسترجاع'));
    box.appendChild(el('p', null, settings.policyText));
    box.appendChild(el('p', null, 'الديبوزيت اختياري: تقدر تدفعه دلوقتي لتأكيد أسرع، أو تأكد طلبك بالتليفون وتدفع كله عند الاستلام. التوصيل من يوم إلى 3 أيام لكل المحافظات.'));
    m.classList.add('open'); document.body.style.overflow = 'hidden';
  });

  // درج السلة + مودال + توست
  var overlays = el('div');
  overlays.innerHTML =
    '<div class="drawer" id="cartDrawer" role="dialog" aria-modal="true" aria-label="سلة التسوق وإتمام الطلب">' +
      '<div class="scrim" data-close-cart></div>' +
      '<aside class="panel-cart">' +
        '<button class="close-x" type="button" data-close-cart aria-label="إغلاق السلة"><i class="ri-close-line" aria-hidden="true"></i></button>' +
        '<h2>سلة التسوق</h2><div class="sub">راجع طلبك وأكمل بياناتك، وطلبك هيتسجل عندنا على طول.</div>' +
        '<div id="freeShipProgress"></div><div id="cartItems"></div>' +
        '<div class="cart-empty" id="cartEmpty"><i class="ri-shopping-bag-line" aria-hidden="true"></i>' +
          'سلتك فارغة.<br><a href="' + window.MAZIJ_BASE + 'index.html" style="color:var(--gold2);font-weight:800">تسوق الآن</a></div>' +
        '<div id="checkoutArea" hidden>' +
          '<p style="margin:10px 0"><a class="btn ghost small" href="' + window.MAZIJ_BASE + 'index.html">تسوق الآن</a></p>' +
          '<div id="cartUpsell"></div>' +
          '<div class="totals" id="totals"></div>' +
          '<form class="checkout" id="checkoutForm">' +
            '<h3>بيانات التوصيل</h3>' +
            '<label class="field">الاسم<input type="text" name="name" autocomplete="name" maxlength="80" required></label>' +
            '<label class="field">رقم التلفون<input type="tel" name="phone" autocomplete="tel" inputmode="tel" maxlength="20" required placeholder="01xxxxxxxxx"></label>' +
            '<fieldset class="delivery-method"><legend>طريقة الاستلام</legend><div class="delivery-options">' +
              '<label class="delivery-option"><input type="radio" name="deliveryMethod" value="delivery" checked><span><strong>توصيل لحد البيت</strong><small>الشحن حسب المنطقة، والديبوزيت اختياري</small></span></label>' +
              '<label class="delivery-option pickup-option"><input type="radio" name="deliveryMethod" value="pickup"><span><strong>استلام من المحل</strong><small>بدون شحن وبدون ديبوزيت — الدفع عند الاستلام</small></span></label>' +
            '</div></fieldset>' +
            '<label class="field" id="zoneField">منطقة التوصيل<select name="zone" id="zoneSelect" required>' +
              '<option value="">اختر منطقة التوصيل</option>' +
              '<option value="mit-salsil">داخل ميت سلسيل — 10 جنيهات</option>' +
              '<option value="dakahlia">داخل الدقهلية — 60 جنيهًا</option>' +
              '<option value="outside">خارج الدقهلية — 120 جنيهًا</option>' +
              '<option value="pickup">استلام من المحل — بدون شحن وبدون ديبوزيت</option>' +
            '</select></label>' +
            '<p class="pickup-info" id="pickupInfo" hidden>استلام من المحل: ميت سلسيل، ميدان المحطة، خلف قهوة السعيد حمزة. يوميًا من 3 عصرًا إلى 12 مساءً. بدون شحن وبدون ديبوزيت، والدفع عند الاستلام.</p>' +
            '<label class="field" id="govField">المحافظة<select name="governorate" required></select></label>' +
            '<label class="field" id="addressField">العنوان بالتفصيل<textarea name="address" rows="2" maxlength="300" required></textarea></label>' +
            '<label class="field">ملاحظات (اختياري)<textarea name="notes" rows="2" maxlength="500"></textarea></label>' +
            '<fieldset><legend>طريقة دفع الباقي عند الاستلام</legend><div class="radio-row">' +
              '<label id="payCodOpt"><input type="radio" name="pay" value="عند الاستلام" checked><span>عند الاستلام</span></label>' +
              '<label id="payWalletOpt"><input type="radio" name="pay" value="محفظة إلكترونية"><span>محفظة إلكترونية</span></label>' +
              '<label id="payInstapayOpt"><input type="radio" name="pay" value="إنستا باي"><span>إنستا باي</span></label>' +
            '</div></fieldset>' +
            '<fieldset id="depositChoiceFieldset"><legend>الديبوزيت (اختياري)</legend><div class="delivery-options">' +
              '<label class="delivery-option"><input type="radio" name="depositChoice" value="phone" checked><span><strong>أكد الطلب بالتليفون</strong><small>من غير ديبوزيت دلوقتي، والدفع كله عند الاستلام</small></span></label>' +
              '<label class="delivery-option"><input type="radio" name="depositChoice" value="pay"><span><strong>ادفع ديبوزيت دلوقتي</strong><small>لتأكيد أسرع للطلب</small></span></label>' +
            '</div></fieldset>' +
            '<fieldset id="depositFieldset" hidden><legend id="depositLegend">دفع الديبوزيت</legend><div class="radio-row">' +
              '<label><input type="radio" name="depositPay" value="محفظة إلكترونية" checked><span>محفظة إلكترونية</span></label>' +
              '<label><input type="radio" name="depositPay" value="إنستا باي"><span>إنستا باي</span></label>' +
            '</div></fieldset>' +
            '<label class="field" id="proofField" hidden>صورة إثبات تحويل الديبوزيت (اختياري)<input type="file" id="proofInput" accept="image/jpeg,image/png,image/webp,image/gif"></label>' +
            '<img class="proof-preview" id="proofPreview" alt="معاينة إثبات الديبوزيت" hidden>' +
            '<button class="btn" type="submit" id="submitOrderBtn">تأكيد الطلب</button>' +
          '</form>' +
        '</div>' +
        '<div class="order-done" id="orderDone" hidden>' +
          '<p id="orderDoneText"></p>' +
          '<p style="color:var(--muted)" id="orderDoneNote"></p>' +
          '<p id="orderDoneActions" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px"></p>' +
          '<p style="margin-top:14px"><a class="btn ghost" href="' + window.MAZIJ_BASE + 'index.html">تسوق الآن</a></p>' +
        '</div>' +
      '</aside>' +
    '</div>' +
    '<div class="modal" id="productModal" role="dialog" aria-modal="true" aria-label="تفاصيل المنتج">' +
      '<div class="scrim" data-close-modal></div><div class="box" id="modalBox"></div>' +
    '</div>' +
    '<div class="toast" id="toast" role="status" aria-live="polite"></div>';
  document.body.appendChild(overlays);
  toastEl = overlays.querySelector('#toast');
  refreshOfferChrome();

  var govSelect = overlays.querySelector('select[name="governorate"]');
  var govPlaceholder = el('option', null, 'اختر المحافظة'); govPlaceholder.value = '';
  govSelect.appendChild(govPlaceholder);
  GOVERNORATES.forEach(function (g) {
    var o = el('option', null, g); o.value = g; govSelect.appendChild(o);
  });

  // ---------- السلة ----------
  var drawer = overlays.querySelector('#cartDrawer');
  function renderCartCount() {
    overlays.ownerDocument.getElementById('cartCount').textContent =
      cart.reduce(function (s, c) { return s + c.qty; }, 0);
  }
  function customerDiscount(sub) {
    var prof = (window.MazijCloud && MazijCloud.profile()) || {};
    var pct = Number(prof.discountPercent) || 0;
    return pct > 0 ? Math.round(sub * pct / 100) : 0;
  }
  function subtotal() { return cart.reduce(function (s, c) { return s + c.price * c.qty; }, 0); }
  function grossTotal() { return cart.reduce(function (s, c) { return s + originalOf(c) * c.qty; }, 0); }
  function addToCart(item) {
    document.dispatchEvent(new CustomEvent('mazij:add-to-cart', { detail: item }));
    if (item.original == null) item.original = originalOf(item);
    var found = cart.find(function (c) { return c.id === item.id; });
    if (found) { found.qty = Math.min(99, found.qty + 1); found.price = item.price; found.original = item.original; }
    else { item.qty = 1; cart.push(item); }
    item.saleApplied = true;
    orderJustPlaced = false;
    MazijStore.saveCart(cart);

  renderCartCount(); renderCart();
    toast('اتضاف للسلة: ' + item.name);
  }
  function openCart() {
    if (cart.length) document.dispatchEvent(new CustomEvent('mazij:checkout-start'));
    drawer.classList.add('open');
    document.body.style.overflow = 'hidden';
    renderCart();
  }
  function closeCart() {
    drawer.classList.remove('open');
    document.body.style.overflow = '';
  }
  document.getElementById('cartBtn').addEventListener('click', openCart);
  drawer.querySelectorAll('[data-close-cart]').forEach(function (n) {
    n.addEventListener('click', closeCart);
  });

  function renderUpsell() {
    var host = overlays.querySelector('#cartUpsell');
    if (!host) return;
    host.textContent = '';
    var hasGlasses = cart.some(function (c) { return String(c.productId || '').indexOf('glasses-') === 0; });
    var hasCase = cart.some(function (c) { return c.id === 'upsell-case' || /علبة ومنديل/.test(c.variant || ''); });
    var hasPerfume = cart.some(function (c) { return String(c.productId || '').indexOf('pf-') === 0; });
    var hasTester = cart.some(function (c) { return String(c.id).indexOf('pkg-') === 0 || c.id === 'upsell-tester'; });
    var offers = [];
    if (hasGlasses && !hasCase) offers.push({ id: 'upsell-case', productId: 'glasses-case', name: 'علبة ومنديل نظارة', variant: 'إضافة مكملة', price: MazijSale(50), original: 50, image: 'assets/img/glasses-case-black.webp', label: 'ضيف علبة ومنديل لنظارتك' });
    if (hasPerfume && !hasTester) offers.push({ id: 'upsell-tester', name: 'باكدج تيستر 5 مل (6 أنواع)', variant: 'اختيار الأنواع من صفحة العطور أو كلمنا واتساب', price: MazijSale(150), original: 150, image: 'assets/img/testers-5-10ml.webp', label: 'جرّب 6 أنواع تانية بباكدج التيستر' });
    if (!offers.length) return;
    var box = el('div', 'cart-upsell');
    box.appendChild(el('h3', null, 'يكمل طلبك'));
    offers.forEach(function (o) {
      var row = el('div', 'upsell-row');
      var img = el('img'); img.src = MazijImg(o.image); img.alt = ''; img.loading = 'lazy'; row.appendChild(img);
      var meta = el('div', 'meta');
      meta.appendChild(el('strong', null, o.label));
      var pr = el('div', 'price'); priceBlock(pr, o.original); meta.appendChild(pr);
      row.appendChild(meta);
      var b = el('button', 'btn small', 'ضيف'); b.type = 'button';
      b.setAttribute('aria-label', 'إضافة ' + o.name + ' للسلة');
      b.addEventListener('click', function () { addToCart(Object.assign({}, o)); });
      row.appendChild(b);
      box.appendChild(row);
    });
    host.appendChild(box);
  }
  function renderCart() {
    var host = overlays.querySelector('#cartItems');
    host.textContent = '';
    var doneNote = overlays.querySelector('#orderDoneNote');
    if (doneNote) doneNote.textContent = settings.orderDoneText || '';
    var done = overlays.querySelector('#orderDone');
    done.hidden = !orderJustPlaced;
    overlays.querySelector('#cartEmpty').hidden = cart.length > 0 || orderJustPlaced;
    overlays.querySelector('#checkoutArea').hidden = cart.length === 0;
    if (!cart.length) overlays.querySelector('#freeShipProgress').textContent = '';
    cart.forEach(function (c, idx) {
      var row = el('div', 'cart-item');
      var img = el('img'); img.src = MazijImg(c.image); img.alt = ''; row.appendChild(img);
      var meta = el('div', 'meta');
      meta.appendChild(el('strong', null, c.name));
      if (c.variant) meta.appendChild(el('div', 'variant', c.variant));
      var lp = el('div', 'line-price');
      if (originalOf(c) > c.price) {
        var lo = el('span', 'price-old', money(originalOf(c) * c.qty));
        var ln = el('span', 'price-now', money(c.price * c.qty));
        lp.appendChild(lo); lp.appendChild(document.createTextNode(' ')); lp.appendChild(ln);
      } else lp.textContent = money(c.price * c.qty);
      meta.appendChild(lp);
      var qty = el('span', 'qty');
      var minus = el('button', null, '−'); minus.type = 'button';
      minus.setAttribute('aria-label', 'تقليل كمية ' + c.name);
      var plus = el('button', null, '+'); plus.type = 'button';
      plus.setAttribute('aria-label', 'زيادة كمية ' + c.name);
      minus.addEventListener('click', function () {
        c.qty--; if (c.qty <= 0) cart.splice(idx, 1);
        MazijStore.saveCart(cart); renderCartCount(); renderCart();
      });
      plus.addEventListener('click', function () {
        c.qty = Math.min(99, c.qty + 1); MazijStore.saveCart(cart); renderCartCount(); renderCart();
      });
      qty.appendChild(minus);
      qty.appendChild(el('span', null, String(c.qty)));
      qty.appendChild(plus);
      meta.appendChild(qty);
      row.appendChild(meta);
      host.appendChild(row);
    });
    if (cart.length) {
      var zoneEl = overlays.querySelector('#zoneSelect');
      var custDisc = customerDiscount(subtotal());
      var payDep = (overlays.querySelector('input[name="depositChoice"]:checked') || {}).value === 'pay';
      var t = MazijStore.calcTotals(subtotal(), custDisc, zoneEl ? zoneEl.value : 'outside', payDep);
      var totals = overlays.querySelector('#totals');
      totals.textContent = '';
      [['إجمالي المبلغ', money(grossTotal()), false],
       ...(MazijOffer().enabled ? [['خصم ' + MazijOffer().percent + '%', '−' + money(grossTotal() - t.subtotal), false],
       ['إجمالي المبلغ بعد الخصم ' + MazijOffer().percent + '%', money(t.subtotal), false]] : []),
       ...(custDisc ? [['خصمك الخاص', '−' + money(custDisc), false]] : []),
       ['الشحن', t.pickup ? 'استلام من المحل — بدون شحن' : (t.freeShipping ? 'مجاني' : money(t.shipping)), false],
       ['الديبوزيت', t.pickup ? 'بدون ديبوزيت' : (t.deposit ? money(t.deposit) : 'اختياري — تأكيد بالتليفون'), false],
       [t.pickup ? 'الإجمالي عند الاستلام من المحل' : 'الباقي عند الاستلام', money(t.remaining), true]].forEach(function (r) {
        var d = el('div', 'trow' + (r[2] ? ' grand' : ''));
        d.appendChild(el('span', null, r[0]));
        d.appendChild(el('b', null, r[1]));
        totals.appendChild(d);
      });
      var note;
      if (t.pickup) {
        note = 'استلام من المحل: ' + settings.shopAddress + '، ' + settings.shopHours + '. بدون شحن وبدون ديبوزيت.';
      } else if (t.freeShipping) {
        note = 'طلبك فوق ' + money(settings.freeAbove) + ': الشحن مجاني. الديبوزيت اختياري (' +
          settings.depositPercent + '% لو حبيت تدفعه دلوقتي).';
      } else {
        note = 'الديبوزيت اختياري بقيمة الشحن لو حبيت تأكيد أسرع، أو أكد بالتليفون وادفع كله عند الاستلام. ' +
          'أضف ' + money(settings.freeAbove + 1 - t.net) + ' ويصبح الشحن مجانيًا.';
      }
      totals.appendChild(el('p', 'tnote', note));
      totals.appendChild(el('p', 'tnote delivery-note', t.pickup ? 'جاهز للاستلام من المحل بعد تأكيد الطلب بالتليفون.' : 'مدة التوصيل: ' + settings.deliveryDaysText + ' لكل المحافظات.'));
      totals.appendChild(el('p', 'tnote policy-note', 'الاستبدال والاسترجاع خلال ' + settings.returnDays + ' يوم للمنتج المقفول، واستبدال فوري للمعيب.'));
      renderUpsell();
      var prog = overlays.querySelector('#freeShipProgress');
      prog.textContent = '';
      var pct = Math.min(100, Math.round(t.net / (settings.freeAbove + 1) * 100));
      var box = el('div', 'free-ship');
      box.appendChild(el('p', null, t.freeShipping ? 'مبروك، الشحن مجاني لطلبك' :
        'فاضل لك ' + money(settings.freeAbove + 1 - t.net) + ' ويبقى الشحن مجاني'));
      var bar = el('div', 'free-ship-bar'); var fill = el('span');
      fill.style.width = pct + '%'; bar.appendChild(fill); box.appendChild(bar);
      if (!t.pickup) prog.appendChild(box);
      overlays.querySelector('#depositLegend').textContent =
        'دفع الديبوزيت (' + money(t.deposit) + ') على ' + ((overlays.querySelector('input[name="depositPay"]:checked') || {}).value === 'إنستا باي' ? settings.depositInstapayNumber : settings.depositWalletNumber);
    }
  }

  function syncDeliveryUI() {
    var z = overlays.querySelector('#zoneSelect');
    var pickup = z.value === 'pickup';
    overlays.querySelectorAll('input[name="deliveryMethod"]').forEach(function (r) {
      r.checked = pickup ? r.value === 'pickup' : r.value === 'delivery';
    });
    overlays.querySelector('#zoneField').hidden = pickup;
    z.required = !pickup;
  }
  overlays.querySelectorAll('input[name="deliveryMethod"]').forEach(function (r) {
    r.addEventListener('change', function () {
      var z = overlays.querySelector('#zoneSelect');
      if (r.value === 'pickup') z.value = 'pickup';
      else if (z.value === 'pickup') z.value = '';
      z.dispatchEvent(new Event('change'));
    });
  });
  overlays.querySelector('#zoneSelect').addEventListener('change', function (e) {
    var gov = overlays.querySelector('select[name="governorate"]');
    var pickup = e.target.value === 'pickup';
    syncDeliveryUI();
    if (e.target.value === 'mit-salsil' || e.target.value === 'dakahlia' || pickup) gov.value = 'الدقهلية';
    overlays.querySelector('#pickupInfo').hidden = !pickup;
    overlays.querySelector('#govField').hidden = pickup;
    overlays.querySelector('#addressField').hidden = pickup;
    overlays.querySelector('#depositChoiceFieldset').hidden = pickup;
    syncDepositUI();
    gov.required = !pickup;
    overlays.querySelector('[name="address"]').required = !pickup;
    renderCart();
  });

  function syncDepositUI() {
    var pickup = overlays.querySelector('#zoneSelect').value === 'pickup';
    var pay = (overlays.querySelector('input[name="depositChoice"]:checked') || {}).value === 'pay';
    overlays.querySelector('#depositFieldset').hidden = pickup || !pay;
    overlays.querySelector('#proofField').hidden = pickup || !pay;
  }
  overlays.querySelectorAll('input[name="depositChoice"]').forEach(function (r) {
    r.addEventListener('change', function () { syncDepositUI(); renderCart(); });
  });
  // إثبات الديبوزيت: معاينة وضغط قبل الحفظ
  overlays.querySelector('#proofInput').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    // فحص بالمحتوى الفعلي: صورة راستر فقط وبحد أقصى 10 ميجا (لا SVG/سكربتات)
    MazijSecurity.validateImageFile(file).then(function (check) {
      if (!check.ok) {
        proofData = ''; e.target.value = '';
        overlays.querySelector('#proofPreview').hidden = true;
        toast(MazijSecurity.imageErrorAr(check.error));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          if (img.width * img.height > 40000000) {
            proofData = ''; e.target.value = '';
            toast('الصورة أبعادها كبيرة أوي، اختار صورة أصغر');
            return;
          }
          var scale = Math.min(1, 800 / img.width);
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          proofData = canvas.toDataURL('image/jpeg', 0.72);
          var prev = overlays.querySelector('#proofPreview');
          prev.src = proofData; prev.hidden = false;
          toast('تم رفع صورة إثبات الديبوزيت');
        };
        img.onerror = function () {
          proofData = ''; e.target.value = '';
          toast('الصورة مكملتش، جرّب صورة تانية');
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  });

  // إتمام الطلب وتسجيله في الداتا بيز
  overlays.querySelector('#checkoutForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!cart.length) return;
    var form = e.target;
    var fd = new FormData(form);
    if (!MazijStore.validFullName(fd.get('name'))) {
      toast('اكتب اسمك عشان نقدر نأكد الطلب');
      form.querySelector('[name="name"]').focus();
      return;
    }
    var phone = String(fd.get('phone')).replace(/[\s-]/g, '');
    if (!MazijRisk.validEgyptianMobile(phone)) {
      toast('اكتب رقم موبايل مصري صحيح من 11 رقم يبدأ 010 أو 011 أو 012 أو 015');
      return;
    }
    // تحقق صارم قبل الإرسال: قيم القوائم من قوائم ثابتة، وأطوال محدودة.
    // (الحماية الحقيقية في قاعدة البيانات؛ ده يمنع العبث والأخطاء بدري.)
    var zoneVal = String(fd.get('zone') || '');
    if (['mit-salsil', 'dakahlia', 'outside', 'pickup'].indexOf(zoneVal) === -1) {
      toast('اختار منطقة التوصيل'); return;
    }
    if (zoneVal !== 'pickup') {
      var govVal = String(fd.get('governorate') || '');
      if (GOVERNORATES.indexOf(govVal) === -1) { toast('اختار المحافظة'); return; }
      var addrVal = String(fd.get('address') || '').trim();
      if (addrVal.length < 10 || addrVal.length > MazijSecurity.limits.address) {
        toast('اكتب عنوانك بالتفصيل (من 10 لـ300 حرف)');
        form.querySelector('[name="address"]').focus();
        return;
      }
    }
    if (String(fd.get('notes') || '').length > MazijSecurity.limits.notes) {
      toast('الملاحظات طويلة أوي، اختصرها شوية'); return;
    }
    if (['عند الاستلام', 'محفظة إلكترونية', 'إنستا باي'].indexOf(String(fd.get('pay') || '')) === -1 ||
        ['phone', 'pay'].indexOf(String(fd.get('depositChoice') || 'phone')) === -1) {
      toast('راجع اختيارات الدفع'); return;
    }
    if (cart.length > 50 || cart.some(function (c) { return !(c.qty >= 1 && c.qty <= 99); })) {
      toast('راجع سلة التسوق'); return;
    }
    var risk = MazijRisk.assess({ name: fd.get('name'), phone: phone,
      address: fd.get('zone') === 'pickup' ? '' : fd.get('address') });
    var custDisc = customerDiscount(subtotal());
    var payDep = fd.get('zone') !== 'pickup' && fd.get('depositChoice') === 'pay';
    var t = MazijStore.calcTotals(subtotal(), custDisc, fd.get('zone'), payDep);
    t.grossTotal = grossTotal(); t.saleDiscount = t.grossTotal - t.subtotal; t.afterSaleTotal = t.subtotal;
    var orderId = 'MZ-' + Date.now().toString(36).toUpperCase().slice(-6);
    // مفتاح منع التكرار: ثابت لنفس محاولة الشراء (نفس السلة والتلفون)
    // حتى ينجح الطلب، عشان إعادة المحاولة بعد قطع نت ما تعملش طلب مكرر.
    var idemKey = (function () {
      var fp = phone + '|' + cart.map(function (c) {
        return c.id + 'x' + c.qty;
      }).join(',') + '|' + t.net + '|' + zoneVal;
      try {
        var saved = JSON.parse(sessionStorage.getItem('mazij_checkout_idem_v1') || 'null');
        if (saved && saved.key && saved.fp === fp) return saved.key;
        var key = MazijSecurity.randomId();
        sessionStorage.setItem('mazij_checkout_idem_v1',
          JSON.stringify({ key: key, fp: fp }));
        return key;
      } catch (err) { return MazijSecurity.randomId(); }
    })();
    var order = {
      id: orderId, createdAt: new Date().toISOString(), status: 'تم طلبه',
      customer: { name: fd.get('name'), phone: phone, zone: fd.get('zone'),
        deliveryMethod: fd.get('zone') === 'pickup' ? 'استلام من المحل' : 'توصيل',
        governorate: fd.get('zone') === 'pickup' ? 'الدقهلية' : fd.get('governorate'),
        address: fd.get('zone') === 'pickup' ? 'استلام من المحل: ' + settings.shopAddress : fd.get('address'),
        notes: fd.get('notes') || '' },
      items: JSON.parse(JSON.stringify(cart)), totals: t,
      coupon: null,
      customerDiscount: custDisc,
      depositChoice: fd.get('zone') === 'pickup' ? 'استلام من المحل' : (payDep ? 'دفع ديبوزيت دلوقتي' : 'تأكيد بالتليفون بدون ديبوزيت'),
      payMethod: fd.get('pay'),
      depositMethod: fd.get('zone') === 'pickup' ? 'بدون ديبوزيت — استلام من المحل' : (payDep ? fd.get('depositPay') : 'بدون ديبوزيت — تأكيد بالتليفون'),
      proof: payDep ? (proofData || '') : '',
      idempotency_key: idemKey
    };
    var btn = overlays.querySelector('#submitOrderBtn');
    btn.disabled = true; btn.textContent = 'بنبعت طلبك…';
    // نص طلب واتساب كامل — شبكة أمان لو تسجيل الطلب فشل لأي سبب
    function orderWaText(failed) {
      return (failed
        ? 'أهلًا مَزيج، حاولت أطلب من الموقع والتسجيل مكملش، فببعت طلبي هنا:\n'
        : 'أهلًا مَزيج، أنا ' + order.customer.name + ' ولسه عامل طلب رقم ' + orderId + ':\n') +
        (failed ? 'رقم الطلب: ' + orderId + '\nالاسم: ' + order.customer.name +
          '\nرقم التلفون: ' + order.customer.phone +
          '\nطريقة الاستلام: ' + order.customer.deliveryMethod +
          (order.customer.deliveryMethod === 'توصيل'
            ? '\nالمحافظة: ' + order.customer.governorate + '\nالعنوان: ' + order.customer.address : '') +
          (order.customer.notes ? '\nملاحظات: ' + order.customer.notes : '') + '\n' : '') +
        order.items.map(function (i) {
          return '• ' + i.name + (i.variant ? ' (' + i.variant + ')' : '') + ' × ' + i.qty +
            (failed ? ' — ' + (i.price * i.qty) + ' جنيه' : '');
        }).join('\n') +
        (MazijOffer().enabled ? '\nإجمالي المبلغ: ' + t.grossTotal + ' جنيه\nخصم ' + MazijOffer().percent + '%: −' + t.saleDiscount +
        ' جنيه\nإجمالي المبلغ بعد الخصم ' + MazijOffer().percent + '%: ' + t.afterSaleTotal : '\nإجمالي المبلغ: ' + t.afterSaleTotal) +
        ' جنيه\nالشحن: ' + (t.shipping ? t.shipping + ' جنيه' : 'مجاني/بدون شحن') +
        '\nالإجمالي مع الشحن: ' + (t.net + t.shipping) + ' جنيه' +
        '\nالديبوزيت: ' + (t.deposit ? t.deposit + ' جنيه' : 'بدون ديبوزيت — تأكيد بالتليفون') +
        '\nالباقي عند الاستلام: ' + t.remaining + ' جنيه' +
        (risk.flagged ? '\n⚠️ تنبيه بيانات: ' + risk.level + ' — ' + risk.reasons.join('؛ ') : '');
    }
    // إشعار بريدي لصاحب المتجر — يتبعت حتى لو تسجيل الطلب فشل
    var emailSent = false;
    function notifyEmail(failed) {
      if (emailSent) return;
      emailSent = true;
      try {
        fetch('https://formsubmit.co/ajax/' + window.MAZIJ_CONFIG.adminEmail, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({
            _subject: (failed ? 'طلب مَزيج مكملش تسجيله في الموقع ' : 'طلب جديد في مَزيج ') + orderId,
            _cc: (!failed && window.MazijCloud && MazijCloud.user() && /@/.test(MazijCloud.user().email || '') &&
              !/@customers\.mazij-store\.app$/.test(MazijCloud.user().email)) ? MazijCloud.user().email : undefined,
            _template: 'table',
            'حالة التسجيل': failed ? 'فشل التسجيل في قاعدة البيانات — العميل اتعرض عليه إرسال الطلب واتساب' : 'اتسجل في الداشبورد',
            'رقم الطلب': orderId,
            'العميل': order.customer.name,
            'التلفون': order.customer.phone,
            'طريقة الاستلام': order.customer.deliveryMethod,
            'المحافظة': order.customer.governorate,
            'العنوان': order.customer.address,
            'ملاحظات': order.customer.notes || '',
            'المنتجات': order.items.map(function (i) {
              return i.name + (i.variant ? ' (' + i.variant + ')' : '') + ' × ' + i.qty;
            }).join('، '),
            'إجمالي المبلغ': t.grossTotal + ' جنيه',
            ...(MazijOffer().enabled ? { ['خصم ' + MazijOffer().percent + '%']: '−' + t.saleDiscount + ' جنيه',
            ['إجمالي المبلغ بعد الخصم ' + MazijOffer().percent + '%']: t.afterSaleTotal + ' جنيه' } : {}),
            'الإجمالي مع الشحن': (t.net + t.shipping) + ' جنيه',
            'الديبوزيت': t.deposit + ' جنيه',
            'الباقي عند الاستلام': t.remaining + ' جنيه',
            'تنبيه البيانات': risk.flagged ? risk.level + ' — ' + risk.reasons.join('؛ ') : 'سليمة',
            'الداشبورد': location.origin + location.pathname.replace(/[^/]*$/, '') + 'admin.html'
          })
        }).catch(function () {});
      } catch (e) {}
    }
    function done() {
      overlays.querySelector('#orderDoneText').textContent =
        'تم تسجيل طلبك برقم ' + orderId + ' بنجاح.';
      var acts = overlays.querySelector('#orderDoneActions');
      acts.textContent = '';
      var waBtn = el('a', 'btn small', 'أكد طلبك واتساب');
      waBtn.target = '_blank'; waBtn.rel = 'noopener noreferrer';
      waBtn.href = WA + '?text=' + encodeURIComponent(orderWaText(false));
      acts.appendChild(waBtn);
      var trackBtn = el('a', 'btn small ghost', 'تابع طلبك');
      trackBtn.href = window.MAZIJ_BASE + 'account.html#track';
      acts.appendChild(trackBtn);
      if (!(window.MazijCloud && MazijCloud.user())) {
        var accBtn = el('a', 'btn small ghost', 'اعمل حساب وتابع طلبك');
        accBtn.href = window.MAZIJ_BASE + 'account.html';
        acts.appendChild(accBtn);
      }
      cart = []; proofData = ''; orderJustPlaced = true;
      try { sessionStorage.removeItem('mazij_checkout_idem_v1'); } catch (e) {}
      MazijStore.saveCart(cart);
      renderCartCount(); renderCart();
      form.reset();
      overlays.querySelector('#proofPreview').hidden = true;
      btn.disabled = false; btn.textContent = 'تأكيد الطلب';
      toast('تم تسجيل الطلب ' + orderId);
      notifyEmail(false);
      // حفظ العنوان في بروفايل العميل المسجل
      if (window.MazijCloud && MazijCloud.user()) {
        var prof = MazijCloud.profile() || {};
        var addresses = (prof.addresses || []).slice();
        var addr = { governorate: order.customer.governorate, address: order.customer.address };
        var exists = addresses.some(function (a) {
          return a.governorate === addr.governorate && a.address === addr.address;
        });
        if (!exists) addresses.push(addr);
        MazijCloud.saveProfile({ phone: phone, addresses: addresses }).catch(function () {});
      }
    }
    function fail(err) {
      btn.disabled = false; btn.textContent = 'تأكيد الطلب';
      var raw = String((err && (err.code || err.message)) || '');
      var msg;
      if (/resource-exhausted|quota/i.test(raw)) {
        msg = 'تسجيل الطلب في الموقع واقف مؤقتًا دلوقتي، بس طلبك محفوظ عندنا في السلة. ابعته واتساب بضغطة واحدة وهنأكده معاك على طول، أو حاول تاني بعد شوية.';
      } else if (/permission-denied/i.test(raw)) {
        msg = 'تسجيل الطلب مكملش. ابعت طلبك واتساب بضغطة واحدة وهنأكده معاك على طول.';
      } else if (/unavailable|network|offline|failed to fetch/i.test(raw)) {
        msg = 'الاتصال قطع أثناء تسجيل الطلب. اتأكد من النت وحاول تاني، أو ابعت طلبك واتساب بضغطة واحدة.';
      } else if (/[\u0621-\u064A]/.test(raw)) {
        msg = raw;
      } else {
        msg = 'حصلت مشكلة في تسجيل الطلب. ابعته واتساب بضغطة واحدة وهنأكده معاك على طول، أو حاول تاني.';
      }
      // شبكة أمان: الطلب يتبعت للإدارة بريديًا ويتعرض للعميل زر واتساب
      // جاهز بتفاصيل الطلب كاملة، والسلة تفضل زي ما هي للمحاولة تاني
      notifyEmail(true);
      try { MazijStore.addOrder(order); } catch (e) {}
      var doneBox = overlays.querySelector('#orderDone');
      overlays.querySelector('#orderDoneText').textContent = msg;
      var acts = overlays.querySelector('#orderDoneActions');
      acts.textContent = '';
      var waBtn = el('a', 'btn small', 'ابعت طلبك واتساب');
      waBtn.target = '_blank'; waBtn.rel = 'noopener noreferrer';
      waBtn.href = WA + '?text=' + encodeURIComponent(orderWaText(true));
      acts.appendChild(waBtn);
      var callBtn = el('a', 'btn small ghost', 'كلمنا تليفون');
      callBtn.href = 'tel:+20' + String(window.MAZIJ_CONFIG.whatsapp || '').replace(/^20/, '');
      acts.appendChild(callBtn);
      doneBox.hidden = false;
      doneBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      toast('تسجيل الطلب مكملش — ابعته واتساب');
    }
    if (window.MazijCloud && MazijCloud.configured) {
      MazijCloud.ready.then(function () { return MazijCloud.placeOrder(order); }).then(function () { orderId = order.id; document.dispatchEvent(new CustomEvent('mazij:order-placed', { detail: { id: order.id, name: order.customer.name, phone: order.customer.phone } })); })
        .then(done).catch(fail);
    } else {
      MazijStore.addOrder(order);
      done();
    }
  });

  // ---------- مودال تفاصيل المنتج ----------
  var modal = overlays.querySelector('#productModal');
  var modalBox = overlays.querySelector('#modalBox');
  function closeModal() {
    modal.classList.remove('open');
    document.body.style.overflow = '';
  }
  modal.querySelector('[data-close-modal]').addEventListener('click', closeModal);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeModal(); closeCart(); closeMenu(); }
  });

  // قسم مكونات العطر (نوتات) — يظهر للعطور والمسكات التي لها notes في الكتالوج
  function perfumeNotesSection(p) {
    var n = p && p.notes;
    if (!n || typeof n !== 'object') return null;
    var layers = [
      ['top', 'مكونات افتتاحية'],
      ['heart', 'قلب العطر'],
      ['base', 'قاعدة العطر']
    ].filter(function (l) { return Array.isArray(n[l[0]]) && n[l[0]].length; });
    if (!layers.length && !n.description && !n.inspiredBy) return null;

    var sec = el('section', 'perfume-notes');
    sec.setAttribute('aria-label', 'مكونات عطر ' + p.name);
    var head = el('div', 'pn-head');
    head.appendChild(icon('ri-drop-line'));
    head.appendChild(el('h4', null, 'مكونات العطر'));
    sec.appendChild(head);

    if (n.inspiredBy) {
      var insp = el('p', 'pn-inspired');
      insp.appendChild(el('span', 'pn-inspired-label', 'مستوحى من: '));
      var inspName = el('bdi', 'pn-inspired-name', n.inspiredBy);
      insp.appendChild(inspName);
      sec.appendChild(insp);
    }
    if (n.description) sec.appendChild(el('p', 'pn-desc', n.description));

    layers.forEach(function (l) {
      var row = el('div', 'pn-layer pn-' + l[0]);
      row.appendChild(el('span', 'pn-layer-label', l[1]));
      var chips = el('div', 'pn-chips');
      n[l[0]].forEach(function (note) {
        if (note) chips.appendChild(el('span', 'pn-chip', String(note)));
      });
      row.appendChild(chips);
      sec.appendChild(row);
    });

    var meta = [
      ['الثبات', n.longevity],
      ['الفوحان', n.sillage],
      ['الموسم', n.season],
      ['المناسبة', n.occasion]
    ].filter(function (m) { return m[1]; });
    if (meta.length) {
      var grid = el('dl', 'pn-meta');
      meta.forEach(function (m) {
        var cell = el('div', 'pn-meta-cell');
        cell.appendChild(el('dt', null, m[0]));
        cell.appendChild(el('dd', null, String(m[1])));
        grid.appendChild(cell);
      });
      sec.appendChild(grid);
    }
    return sec;
  }

  function openProductModal(p, startView) {
    document.dispatchEvent(new CustomEvent('mazij:product-view', { detail: { id: p.id, name: p.name } }));
    try {
      var rv = JSON.parse(localStorage.getItem('mazij_recent_v1') || '[]').filter(function (x) { return x !== p.id; });
      rv.unshift(p.id); localStorage.setItem('mazij_recent_v1', JSON.stringify(rv.slice(0, 12)));
    } catch (e) {}
    modalBox.textContent = '';
    var close = el('button', 'close-x'); close.type = 'button';
    close.setAttribute('aria-label', 'إغلاق التفاصيل');
    close.appendChild(icon('ri-close-line'));
    close.addEventListener('click', closeModal);
    modalBox.appendChild(close);

    var grid = el('div', 'modal-grid');
    var media = el('div');
    var main = el('img', 'main-img');
    var currentSrc = (p.options && p.options.length && p.options[0].image) ||
      (p.images && p.images[0]) || 'assets/img/bottle-100ml.webp';
    var viewMode = startView === 'onhand' ? 'onhand' : 'normal';
    function onhandSrc(src) {
      if (p.type !== 'watch' || NO_ONHAND[p.id] || !src || /-(back|rear|side|box|close)\.webp$/.test(src)) return null;
      return src.replace(/\.webp$/, '-onhand.webp');
    }
    function renderMain() {
      var oh = viewMode === 'onhand' ? onhandSrc(currentSrc) : null;
      main.src = MazijImg(oh || currentSrc);
      main.alt = p.name + (oh ? ' على الإيد' : '');
    }
    renderMain();
    media.appendChild(main);
    if (p.type === 'watch' && onhandSrc(currentSrc)) {
      var viewToggle = el('div', 'view-toggle');
      [['normal', 'صورة الساعة'], ['onhand', 'على الإيد']].forEach(function (v) {
        var b = el('button', 'chip', v[1]); b.type = 'button';
        b.setAttribute('aria-pressed', viewMode === v[0] ? 'true' : 'false');
        b.addEventListener('click', function () {
          viewMode = v[0]; renderMain();
          viewToggle.querySelectorAll('.chip').forEach(function (x) {
            x.setAttribute('aria-pressed', 'false');
          });
          b.setAttribute('aria-pressed', 'true');
        });
        viewToggle.appendChild(b);
      });
      media.appendChild(viewToggle);
    }
    if (p.images && p.images.length > 1) {
      var thumbs = el('div', 'thumbs');
      p.images.forEach(function (src, i) {
        var b = el('button'); b.type = 'button';
        b.setAttribute('aria-label', 'صورة ' + (i + 1) + ' لـ' + p.name);
        b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
        var t = el('img'); t.src = MazijImg(src); t.alt = ''; b.appendChild(t);
        b.addEventListener('click', function () {
          currentSrc = src; renderMain();
          thumbs.querySelectorAll('button').forEach(function (x) {
            x.setAttribute('aria-pressed', 'false');
          });
          b.setAttribute('aria-pressed', 'true');
          if (p.options && p.options.length) {
            var match = -1;
            p.options.forEach(function (o, oi) { if (o.image === src) match = oi; });
            if (match >= 0) {
              chosenOption = p.options[match];
              modalBox.querySelectorAll('.opt-chips .chip').forEach(function (x, xi) {
                x.setAttribute('aria-pressed', xi === match ? 'true' : 'false');
              });
            }
          }
        });
        thumbs.appendChild(b);
      });
      media.appendChild(thumbs);
    }
    grid.appendChild(media);

    var info = el('div', 'modal-info');
    info.appendChild(el('h3', null, p.name));
    var badges = el('div', 'badges');
    if (p.details && p.details.indexOf('ضد الماء') !== -1) {
      var wb = el('span', 'badge'); wb.appendChild(icon('ri-drop-line'));
      wb.appendChild(document.createTextNode('ضد الماء')); badges.appendChild(wb);
    }
    if (p.caseIncluded) badges.appendChild(el('span', 'badge', 'مع العلبة والمنديل'));
    if (p.type === 'musk') badges.appendChild(el('span', 'badge', 'بليه 7 جرام خام'));
    if (badges.children.length) info.appendChild(badges);
    var isPerfume = p.type === 'perfume' && p.prices;
    var PV = [
      { key: '100', label: '100 مل', img: 'assets/img/bottle-100ml.webp' },
      { key: '50', label: '50 مل', img: 'assets/img/bottle-50ml.webp' },
      { key: '30', label: '30 مل', img: 'assets/img/bottle-30ml.webp' },
      { key: 'plain30', label: 'زجاجة عادية 30 مل', price: 150, img: 'assets/img/plain-bottle-30ml.webp' },
      { key: 'plain50', label: 'زجاجة عادية 50 مل', price: 200, img: 'assets/img/plain-bottle-50ml.webp' },
      { key: 'tester10', label: 'تيستر 10 مل', price: 60, img: 'assets/img/testers-5-10ml.webp' },
      { key: 'tester5', label: 'تيستر 5 مل', price: 30, img: 'assets/img/testers-5-10ml.webp' }
    ];
    function pvPrice(v) { return v.price != null ? v.price : p.prices[v.key]; }
    var priceEl = el('div', 'price');
    priceBlock(priceEl, isPerfume ? pvPrice(PV[0]) : p.price);
    if (p.stock != null && p.stock > 0 && p.stock <= 3) {
      info.appendChild(el('p', 'stock-low', 'باقي ' + p.stock + ' بس في المخزون'));
    }
    info.appendChild(priceEl);
    if (p.details) info.appendChild(el('p', 'details', p.details));
    var sizeSelect = null;
    if (isPerfume) {
      info.appendChild(el('div', 'opt-label', 'اختر الحجم:'));
      sizeSelect = el('select', 'size-select');
      sizeSelect.setAttribute('aria-label', 'اختيار حجم ' + p.name);
      PV.forEach(function (v, i) {
        var o = el('option', null, v.label + ' — ' + money(MazijSale(pvPrice(v))) + ' بدل ' + money(pvPrice(v)));
        o.value = String(i);
        sizeSelect.appendChild(o);
      });
      sizeSelect.addEventListener('change', function () {
        var v = PV[+sizeSelect.value];
        priceBlock(priceEl, pvPrice(v));
        currentSrc = v.img; renderMain();
      });
      info.appendChild(sizeSelect);
    }

    var chosenOption = p.options && p.options.length ? p.options[0] : null;
    if (chosenOption) {
      info.appendChild(el('div', 'opt-label', 'اختر اللون:'));
      var chips = el('div', 'opt-chips');
      p.options.forEach(function (o, i) {
        var c = el('button', 'chip', o.label); c.type = 'button';
        c.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
        c.addEventListener('click', function () {
          chosenOption = o; currentSrc = o.image; renderMain();
          chips.querySelectorAll('.chip').forEach(function (x) {
            x.setAttribute('aria-pressed', 'false');
          });
          c.setAttribute('aria-pressed', 'true');
          modalBox.querySelectorAll('.thumbs button').forEach(function (x, xi) {
            x.setAttribute('aria-pressed',
              p.images && p.images[xi] === o.image ? 'true' : 'false');
          });
        });
        chips.appendChild(c);
      });
      info.appendChild(chips);
    }

    var caseCb = null;
    if (p.type === 'glasses') {
      if (p.caseIncluded) {
        info.appendChild(el('p', 'details', 'العلبة والمنديل مع النظارة أصلًا دون زيادة.'));
        var caseImgs = el('div', 'thumbs');
        ['assets/img/glasses-case-black.webp', 'assets/img/glasses-cleaning-cloth.webp']
          .forEach(function (src) {
            var t = el('img'); t.src = MazijImg(src); t.alt = 'العلبة والمنديل';
            caseImgs.appendChild(t);
          });
        info.appendChild(caseImgs);
      } else {
        var lbl = el('label', 'case-check');
        lbl.style.marginTop = '16px';
        caseCb = el('input'); caseCb.type = 'checkbox';
        lbl.appendChild(caseCb);
        lbl.appendChild(el('span', null, 'إضافة علبة ومنديل (+' + money(MazijSale(50)) + ' بدل ' + money(50) + ')'));
        info.appendChild(lbl);
      }
    }

    var add = el('button', 'btn', p.available ? 'أضف للسلة' : 'نفدت الكمية');
    add.type = 'button'; add.disabled = !p.available;
    add.style.marginTop = '22px'; add.style.width = '100%';
    add.setAttribute('aria-label', 'إضافة ' + p.name + ' للسلة');
    add.addEventListener('click', function () {
      if (isPerfume && sizeSelect) {
        var v = PV[+sizeSelect.value];
        addToCart({ id: p.id + '-' + v.key, productId: p.id, name: p.name,
          variant: v.label, price: MazijSale(pvPrice(v)), original: pvPrice(v), image: v.img });
        closeModal();
        return;
      }
      var extra = caseCb && caseCb.checked ? MazijSale(50) : 0;
      var variant = (chosenOption ? chosenOption.label : '') +
        (extra ? (chosenOption ? ' — ' : '') + 'مع علبة ومنديل' : '');
      addToCart({
        id: p.id + (chosenOption ? '-' + chosenOption.label : '') + (extra ? '-case' : ''),
        productId: p.id,
        name: p.name, variant: variant, price: MazijSale(p.price) + extra, original: p.price + (extra ? 50 : 0),
        image: chosenOption ? chosenOption.image : ((p.images && p.images[0]) || 'assets/img/bottle-100ml.webp')
      });
      closeModal();
    });
    info.appendChild(add);
    var ask = el('a', 'btn ghost ask-wa', 'اسأل عن المنتج ده واتساب');
    ask.target = '_blank'; ask.rel = 'noopener noreferrer';
    ask.href = WA + '?text=' + encodeURIComponent('أهلًا مَزيج، عايز أسأل عن: ' + p.name +
      ' — سعره بعد الخصم ' + money(MazijSale(isPerfume ? pvPrice(PV[0]) : p.price)));
    info.appendChild(ask);
    var plink = el('a', 'product-page-link', 'صفحة المنتج والمشاركة');
    plink.href = window.MAZIJ_BASE + 'product/' + encodeURIComponent(p.id) + '.html';
    info.appendChild(plink);
    info.appendChild(el('p', 'tnote', 'التوصيل ' + settings.deliveryDaysText + ' لكل المحافظات' + (settings.depositEnabled === false ? '.' : '، والديبوزيت اختياري.') + ' الاستبدال خلال ' + settings.returnDays + ' يوم للمقفول واستبدال فوري للمعيب.'));
    grid.appendChild(info);
    modalBox.appendChild(grid);
    var notesSec = perfumeNotesSection(p);
    if (notesSec) modalBox.appendChild(notesSec);
    var rel = MazijStore.getProducts().filter(function (x) {
      return x.id !== p.id && x.available && (x.section === p.section || x.type === p.type);
    }).slice(0, 4);
    if (rel.length) {
      var relSec = el('section', 'related-products');
      relSec.appendChild(el('h4', null, 'منتجات شبيهة'));
      var relGrid = el('div', 'related-grid');
      rel.forEach(function (x) {
        var a = el('a', 'related-card');
        a.href = window.MAZIJ_BASE + 'product/' + encodeURIComponent(x.id) + '.html';
        var im = el('img'); im.loading = 'lazy'; im.alt = x.name;
        im.src = MazijImg((x.images && x.images[0]) || 'assets/img/bottle-100ml.webp');
        a.appendChild(im);
        a.appendChild(el('span', null, x.name));
        var rp = el('span', 'price'); priceBlock(rp, x.type === 'perfume' && x.prices ? x.prices['100'] : x.price);
        a.appendChild(rp);
        relGrid.appendChild(a);
      });
      relSec.appendChild(relGrid);
      modalBox.appendChild(relSec);
    }
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    close.focus();
  }

    // ---------- زر الرجوع لفوق ----------
  var topBtn = el('button', 'back-top');
  topBtn.type = 'button';
  topBtn.setAttribute('aria-label', 'الرجوع لأعلى الصفحة');
  topBtn.appendChild(icon('ri-arrow-left-line'));
  document.body.appendChild(topBtn);
  function syncTopBtn() {
    topBtn.classList.toggle('show', window.scrollY > 600);
  }
  window.addEventListener('scroll', syncTopBtn, { passive: true });
  syncTopBtn();
  topBtn.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // ---------- ثلج خفيف في الموقع كله ----------
  (function snow() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var canvas = el('canvas', 'snow-canvas');
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    var ctx = canvas.getContext('2d');
    var flakes = [];
    function resize() {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      var count = Math.min(130, Math.round(canvas.width / 11));
      flakes = [];
      for (var i = 0; i < count; i++) {
        flakes.push({
          x: Math.random() * canvas.width,
          y: Math.random() * canvas.height,
          r: 0.8 + Math.random() * 2.4,
          speed: 22 + Math.random() * 48,
          sway: Math.random() * Math.PI * 2,
          alpha: 0.25 + Math.random() * 0.6
        });
      }
    }
    resize();
    window.addEventListener('resize', resize);
    var last = performance.now();
    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!document.hidden) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#fffdf6';
        flakes.forEach(function (f) {
          f.y += f.speed * dt;
          f.sway += dt * 0.8;
          f.x += Math.sin(f.sway) * 14 * dt;
          if (f.y > canvas.height + 6) { f.y = -6; f.x = Math.random() * canvas.width; }
          if (f.x > canvas.width + 6) f.x = -6;
          if (f.x < -6) f.x = canvas.width + 6;
          ctx.globalAlpha = f.alpha;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalAlpha = 1;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  })();

  // ---------- فيديو الواجهة: يتحمّل بعد فتح الصفحة لتسريعها ----------
  (function heroVideo() {
    var video = document.getElementById('winterHeroVideo');
    var btn = document.getElementById('soundBtn');
    if (!video) return;
    function start(src) {
      video.src = src;
      var p = video.play();
      if (p && p.catch) p.catch(function () {});
    }
    var meta = document.querySelector('meta[name="mazij-video-chunks"]');
    var chunks = meta ? parseInt(meta.content, 10) : 0;
    if (chunks > 0) {
      var load = function () {
        var i = 1;
        (function next() {
          if (i > chunks) { if (window.MAZIJ_VIDEO) start(window.MAZIJ_VIDEO); return; }
          var s = document.createElement('script');
          s.src = 'assets/js/video-' + i + '.js';
          i++;
          s.onload = next;
          s.onerror = next;
          document.body.appendChild(s);
        })();
      };
      if (document.readyState === 'complete') load();
      else window.addEventListener('load', load);
    } else {
      start('assets/video/mazij-homepage-hero.mp4');
    }
    if (btn) btn.addEventListener('click', function () {
      video.muted = !video.muted;
      var waves = btn.querySelector('.sound-waves'), x = btn.querySelector('.sound-x'), lbl = btn.querySelector('#soundLabel');
      if (waves) waves.hidden = video.muted;
      if (x) x.hidden = !video.muted;
      if (lbl) lbl.textContent = video.muted ? 'تشغيل الصوت' : 'كتم الصوت';
      btn.setAttribute('aria-label', video.muted ? 'تشغيل الصوت' : 'كتم الصوت');
      btn.title = video.muted ? 'تشغيل الصوت' : 'كتم الصوت';
      btn.setAttribute('aria-pressed', video.muted ? 'false' : 'true');
      if (!video.muted) { var p = video.play(); if (p && p.catch) p.catch(function () {}); }
    });
  })();

  // ---------- زر الحساب وتعبئة بيانات العميل المسجل ----------
  (function account() {
    var btn = document.getElementById('accountBtn');
    if (!btn) return;
    function sync() {
      var u = window.MazijCloud && MazijCloud.user();
      btn.classList.toggle('signed', Boolean(u));
      btn.setAttribute('aria-label', u ? 'حسابي وطلباتي' : 'تسجيل الدخول');
      btn.title = u ? (u.displayName || 'حسابي') : 'تسجيل الدخول';
      if (u) {
        var prof = MazijCloud.profile() || {};
        var form = overlays.querySelector('#checkoutForm');
        var nameInput = form.querySelector('[name="name"]');
        var phoneInput = form.querySelector('[name="phone"]');
        if (!nameInput.value) nameInput.value = prof.name || u.displayName || '';
        if (!phoneInput.value && prof.phone) phoneInput.value = prof.phone;
        var addr = (prof.addresses || [])[0];
        if (addr) {
          var gov = form.querySelector('[name="governorate"]');
          var address = form.querySelector('[name="address"]');
          if (!gov.value) gov.value = addr.governorate || '';
          if (!address.value) address.value = addr.address || '';
        }
      }
    }
    btn.addEventListener('click', function () { location.href = window.MAZIJ_BASE + 'account.html'; });
    if (window.MazijCloud) MazijCloud.onAuth(sync);
    sync();
    var bell = document.getElementById('notifBtn');
    var badge = document.getElementById('notifCount');
    if (bell) {
      bell.addEventListener('click', function () {
        location.href = window.MAZIJ_BASE + 'notifications.html';
      });
      if (window.MazijCloud) {
        var stopWatch = null;
        MazijCloud.onAuth(function () {
          if (stopWatch) { stopWatch(); stopWatch = null; }
          if (!MazijCloud.user()) { if (badge) badge.hidden = true; return; }
          stopWatch = MazijCloud.watchNotifications(function (list) {
            var unread = (list || []).filter(function (n) { return !n.read; }).length;
            if (badge) {
              badge.textContent = unread > 99 ? '99+' : String(unread);
              badge.hidden = unread === 0;
            }
            bell.setAttribute('aria-label', unread ? 'إشعاراتي، عندك ' + unread + ' غير مقروء' : 'إشعاراتي');
          });
        });
      }
    }
  })();

  renderCartCount();
  (function waOverHero() {
    var hero = document.querySelector('.video-hero');
    var wa = document.querySelector('.wa-float');
    if (!hero || !wa || !window.IntersectionObserver) return;
    new IntersectionObserver(function (en) {
      wa.classList.toggle('wa-hidden-hero', en[0].isIntersecting);
    }, { threshold: 0.25 }).observe(hero);
  })();
  (function pwa() {
    var link = document.createElement('link');
    link.rel = 'manifest'; link.href = window.MAZIJ_BASE + 'manifest.webmanifest';
    document.head.appendChild(link);
    var meta = document.createElement('meta');
    meta.name = 'theme-color'; meta.content = '#0b0b0d';
    document.head.appendChild(meta);
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register(window.MAZIJ_BASE + 'sw.js').catch(function () {});
      });
    }
  })();

  // وضع الصيانة: يظهر للزوار، والأدمن المسجل يتجاوزه
  (function maintenance() {
    if (page === 'admin') return;
    var overlay = el('div', 'maintenance-overlay');
    overlay.hidden = true;
    overlay.innerHTML = '<div class="maintenance-box">' +
      '<img src="' + MazijImg('assets/img/mazij-logo.webp') + '" alt="لوجو مَزيج">' +
      '<h2>الموقع دلوقتي فيه صيانة</h2>' +
      '<p>بيحصل فيه تغييرات، جرّب تاني بعدين.</p>' +
      '<a class="btn" href="' + WA + '" target="_blank" rel="noopener noreferrer">كلمنا واتساب</a></div>';
    document.body.appendChild(overlay);
    var maintOn = false;
    function syncMaint() {
      var bypass = window.MazijCloud && MazijCloud.isAdmin && MazijCloud.isAdmin();
      overlay.hidden = !(maintOn && !bypass);
      document.body.style.overflow = overlay.hidden ? '' : 'hidden';
    }
    if (window.MazijCloud) {
      MazijCloud.ready.then(function () {
        if (MazijCloud.watchMaintenance) MazijCloud.watchMaintenance(function (on) { maintOn = on; syncMaint(); });
      });
      MazijCloud.onAuth(syncMaint);
    }
  })();

  window.MazijUI = {
    el: el, icon: icon, money: money, toast: toast, normalize: normalize,
    addToCart: addToCart, openCart: openCart, openProductModal: openProductModal, priceBlock: priceBlock,
    settings: settings, whatsapp: WA
  };
})();
