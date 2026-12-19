// طبقة البيانات — منفصلة عن DOM. تعمل محليًا، وجاهزة للربط بـSupabase من config.js
(function () {
  var K = { products: 'mazij_products_v1', sections: 'mazij_sections_v1', settings: 'mazij_settings_v1', orders: 'mazij_orders_v1', cart: 'mazij_cart_v1' };
  var DEFAULT_SETTINGS = {
    shipping: 120, shippingMitSalsil: 10, shippingDakahlia: 60, shippingOutside: 120,
    freeAbove: 3000, depositNormal: 120, depositPercent: 20,
    offerEnabled: true, offerPercent: 10, offerLabel: 'خصم الافتتاح',
    offerText: 'خصم 10% محسوب في أسعار كل المنتجات — التوصيل من يوم إلى 3 أيام لكل المحافظات',
    announcementEnabled: true, announcementText: '',
    shopName: 'مَزيج', slogan: 'اختياراتك في مكان واحد',
    shopAddress: 'ميت سلسيل، ميدان المحطة، خلف قهوة السعيد حمزة',
    shopHours: 'يوميًا من 3 عصرًا إلى 12 مساءً',
    shopPhone: '01093159368', whatsappNumber: '201093159368',
    facebookUrl: 'https://www.facebook.com/share/1br5ugRSxT/',
    instagramUrl: 'https://www.instagram.com/mazeej56',
    tiktokUrl: 'https://www.tiktok.com/@mazzeg6',
    deliveryDaysText: 'من يوم إلى 3 أيام', returnDays: 14,
    pickupEnabled: true, depositEnabled: true,
    depositWalletNumber: '01093159368', depositInstapayNumber: '01093159368',
    payCod: true, payWallet: true, payInstapay: true,
    testerPackEnabled: true, testerPack5Price: 150, testerPack10Price: 300, testerPackCount: 6,
    lowStockThreshold: 3, heroVideoEnabled: true,
    orderDoneText: 'هنأكد طلبك معاك على رقم تلفونك. تقدر تتابع حالة طلبك برقم الطلب ورقم موبايلك من صفحة حسابي، أو تبعتلنا تأكيد واتساب.',
    policyText: 'الاستبدال والاسترجاع خلال 14 يوم من الاستلام للمنتج المقفول بحالته الأصلية، واستبدال فوري للمنتج المعيب، بالتواصل معنا على واتساب.'
  };
  function read(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  // حلّ مسار الصورة: في النسخة المنشورة تُضمّن الصور كـdata URI في MAZIJ_IMAGES
  window.MAZIJ_BASE = /\/product\//.test(location.pathname) ? '../' : '';

  // ---------- أمان الواجهة: تحقق مشترك من الروابط والصور والمدخلات ----------
  // كل بيانات قاعدة البيانات/الإعدادات/العملاء تُعامل كغير موثوقة عند العرض:
  // النصوص تروح textContent، والروابط والصور تعدي من هنا قبل ما تبقى href/src.
  var SEC_LIMITS = { name: 80, phone: 20, email: 254, password: 128,
    address: 300, governorate: 60, notes: 500, search: 80, coupon: 32,
    orderId: 32, reviewName: 80, reviewText: 1000, productName: 160,
    details: 2000, url: 500, imageBytes: 10 * 1024 * 1024 };
  function secCap(v, max) { return String(v == null ? '' : v).slice(0, max); }
  function safeHttpsUrl(v) {
    var raw = secCap(v, SEC_LIMITS.url).trim();
    if (!raw) return '';
    try {
      var u = new URL(raw);
      return u.protocol === 'https:' ? u.href : '';
    } catch (e) { return ''; }
  }
  // صورة آمنة للعرض في <img>: https أو data راستر فقط (لا SVG ولا سكربتات)
  // أو blob محلي أو مسار نسبي داخل الموقع. غير كده ترجع ''.
  function safeImageUrl(v) {
    var raw = String(v == null ? '' : v).trim();
    if (!raw || /[\u0000-\u0020\\]/.test(raw)) return '';
    if (/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(raw)) return raw;
    if (/^blob:/.test(raw)) return raw;
    if (/^https:/i.test(raw)) return safeHttpsUrl(raw);
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.indexOf('//') === 0) return '';
    return raw;
  }
  function randomId() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
      var b = new Uint8Array(16);
      crypto.getRandomValues(b);
      return Array.prototype.map.call(b, function (x) {
        return ('0' + x.toString(16)).slice(-2);
      }).join('');
    } catch (e) {
      return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 14);
    }
  }
  // فحص ملف صورة بالمحتوى الفعلي (magic bytes) مش بالامتداد ولا نوع المتصفح:
  // JPEG/PNG/WebP/GIF فقط؛ SVG وأي ملف تنفيذي/سكربت مرفوض مهما كان اسمه.
  function validateImageFile(file, maxBytes) {
    maxBytes = maxBytes || SEC_LIMITS.imageBytes;
    if (!file || !file.size) return Promise.resolve({ ok: false, error: 'empty' });
    if (file.size > maxBytes) return Promise.resolve({ ok: false, error: 'too-large' });
    return file.slice(0, 16).arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf);
      var mime = '';
      if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) mime = 'image/jpeg';
      else if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) mime = 'image/png';
      else if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) mime = 'image/gif';
      else if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
               b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) mime = 'image/webp';
      return mime ? { ok: true, mime: mime } : { ok: false, error: 'bad-type' };
    }).catch(function () { return { ok: false, error: 'unreadable' }; });
  }
  window.MazijSecurity = {
    limits: SEC_LIMITS, cap: secCap, safeHttpsUrl: safeHttpsUrl,
    safeImageUrl: safeImageUrl, randomId: randomId,
    validateImageFile: validateImageFile,
    imageErrorAr: function (err) {
      return err === 'too-large'
        ? 'الصورة كبيرة أوي، اختار صورة أصغر من 10 ميجا'
        : 'الصورة دي مش صورة صالحة — اختار صورة JPG أو PNG أو WebP';
    }
  };
  window.MazijImg = function (path) {
    var safe = safeImageUrl(path);
    if (!safe) return window.MAZIJ_BASE + 'assets/img/mazij-logo.svg';
    if (/^(https:|data:|blob:|\/)/.test(safe)) return safe;
    return window.MAZIJ_BASE + safe.replace(/\.webp$/, '.svg');
  };
  window.MazijOffer = function () {
    var st = {};
    try { st = JSON.parse(localStorage.getItem(K.settings) || '{}'); } catch (e) {}
    var enabled = st.offerEnabled !== false;
    var percent = Number(st.offerPercent);
    if (!isFinite(percent)) percent = 10;
    percent = Math.max(0, Math.min(90, percent));
    if (percent === 0) enabled = false;
    return { enabled: enabled, percent: percent,
      label: String(st.offerLabel || 'خصم الافتتاح') };
  };
  window.MazijSale = function (price) {
    var o = window.MazijOffer();
    return o.enabled ? Math.round(Number(price) * (100 - o.percent) / 100) : Math.round(Number(price));
  };
  window.MazijStore = {
    keys: K,
    validFullName: function (name) {
      var v = String(name || '').trim();
      return v.length >= 2 && v.length <= SEC_LIMITS.name &&
        /[\u0621-\u064A-Za-z]/.test(v) && !/[<>{}\u0000-\u001F]/.test(v);
    },
    supabaseConfigured: function () {
      var f = (window.MAZIJ_CONFIG || {}).supabase || {};
      return Boolean(f.url && f.publishableKey);
    },
    firebaseConfigured: function () { return this.supabaseConfigured(); },
    getProducts: function () {
      var list = read(K.products, null) || JSON.parse(JSON.stringify(window.MAZIJ_SEED.products));
      // نوتات العطور من الكتالوج دائمًا، حتى لو الكاش المحلي أقدم منها
      var seedNotes = {};
      window.MAZIJ_SEED.products.forEach(function (sp) {
        if (sp.notes) seedNotes[sp.id] = sp.notes;
      });
      list.forEach(function (p) { if (seedNotes[p.id]) p.notes = seedNotes[p.id]; });
      return list;
    },
    saveProducts: function (p) { return write(K.products, p); },
    getSections: function () { return read(K.sections, null) || JSON.parse(JSON.stringify(window.MAZIJ_SEED.sections)); },
    saveSections: function (s) { return write(K.sections, s); },
    getSettings: function () {
      var s = Object.assign({}, DEFAULT_SETTINGS, read(K.settings, {}));
      if (/MAZIJ10/.test(s.offerText || '')) s.offerText = DEFAULT_SETTINGS.offerText;
      if (/24 ساعة/.test(s.policyText || '')) s.policyText = DEFAULT_SETTINGS.policyText;
      return s;
    },
    saveSettings: function (s) { return write(K.settings, s); },
    getOrders: function () { return read(K.orders, []); },
    saveOrders: function (o) { return write(K.orders, o); },
    addOrder: function (order) { var o = this.getOrders(); o.unshift(order); return write(K.orders, o); },
    getCart: function () { return read(K.cart, []); },
    saveCart: function (c) { return write(K.cart, c); },
    shippingFor: function (zone) {
      var s = this.getSettings();
      if (zone === 'mit-salsil') return s.shippingMitSalsil != null ? s.shippingMitSalsil : 10;
      if (zone === 'dakahlia') return s.shippingDakahlia != null ? s.shippingDakahlia : 60;
      return s.shippingOutside != null ? s.shippingOutside : (s.shipping || 120);
    },
    calcTotals: function (subtotal, discount, zone, payDeposit) {
      var s = this.getSettings();
      if (s.depositEnabled === false) payDeposit = false;
      discount = Math.min(discount || 0, subtotal);
      var net = subtotal - discount;
      if (zone === 'pickup') {
        return { subtotal: subtotal, discount: discount, net: net, shipping: 0, deposit: 0, remaining: net, freeShipping: false, pickup: true };
      }
      if (net > s.freeAbove) {
        var dep = payDeposit === false ? 0 : Math.round(net * s.depositPercent / 100);
        return { subtotal: subtotal, discount: discount, net: net, shipping: 0, deposit: dep, remaining: net - dep, freeShipping: true, depositOptional: payDeposit === false };
      }
      var ship = this.shippingFor(zone);
      var dep2 = payDeposit === false ? 0 : ship;
      return { subtotal: subtotal, discount: discount, net: net, shipping: ship, deposit: dep2, remaining: net + ship - dep2, freeShipping: false, depositOptional: payDeposit === false };
    }
  };
})();

// كشف البيانات الوهمية: علامات خطر بأسباب عربية، من غير منع إلا المستحيل.
(function () {
  var DISPOSABLE = ['tempmail.com','temp-mail.org','10minutemail.com','guerrillamail.com',
    'mailinator.com','yopmail.com','throwawaymail.com','fakeinbox.com','sharklasers.com'];
  function phoneReasons(phone) {
    var p = String(phone || '').replace(/[^0-9]/g, '');
    var reasons = [];
    if (!p) return reasons;
    if (!/^01[0125][0-9]{8}$/.test(p)) reasons.push('رقم الموبايل مش رقم مصري صحيح (لازم 11 رقم يبدأ 010 أو 011 أو 012 أو 015)');
    var tail = p.slice(3);
    if (/^(.)\1{7}$/.test(tail) || /0{6,}$/.test(p)) reasons.push('رقم الموبايل شكله وهمي (أرقام مكررة)');
    if (/012345678|12345678|98765432/.test(p)) reasons.push('رقم الموبايل تسلسلي شكله وهمي');
    return reasons;
  }
  function nameReasons(name) {
    var n = String(name || '').trim();
    var reasons = [];
    if (!n) return reasons;
    if (n.length < 3) reasons.push('الاسم قصير جدًا');
    if (/^[0-9\s]+$/.test(n)) reasons.push('الاسم أرقام بس');
    if (/(.)\1{3,}/.test(n.replace(/\s/g, ''))) reasons.push('الاسم فيه حروف مكررة شكله وهمي');
    if (/تجريب|test|xxx|asdf|qwerty|مجهول|بدون اسم/i.test(n)) reasons.push('الاسم شكله تجريبي/وهمي');
    if (n.split(/\s+/).length < 2) reasons.push('الاسم كلمة واحدة (مش اسم كامل)');
    return reasons;
  }
  function emailReasons(email) {
    var e = String(email || '').trim().toLowerCase();
    var reasons = [];
    if (!e || /@customers\.mazij-store\.app$/.test(e)) return reasons;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) reasons.push('الإيميل شكله مش صحيح');
    var domain = e.split('@')[1] || '';
    if (DISPOSABLE.indexOf(domain) !== -1) reasons.push('الإيميل من خدمة إيميلات مؤقتة');
    if (/test|fake|xxx|asdf/.test(e.split('@')[0])) reasons.push('الإيميل شكله تجريبي');
    return reasons;
  }
  function addressReasons(address) {
    var a = String(address || '').trim();
    var reasons = [];
    if (a && a.length < 10) reasons.push('العنوان قصير/غير واضح');
    if (/تجريب|test|xxx|asdf/i.test(a)) reasons.push('العنوان شكله تجريبي');
    return reasons;
  }
  window.MazijRisk = {
    validEgyptianMobile: function (phone) {
      return /^01[0125][0-9]{8}$/.test(String(phone || '').replace(/[\s-]/g, ''));
    },
    assess: function (d) {
      d = d || {};
      var reasons = [].concat(
        phoneReasons(d.phone), nameReasons(d.name),
        emailReasons(d.email), addressReasons(d.address));
      if (d.extraReasons) reasons = reasons.concat(d.extraReasons);
      var hard = reasons.some(function (r) { return /مش رقم مصري صحيح/.test(r); });
      var level = reasons.length === 0 ? 'سليم'
        : (hard || reasons.length >= 3 ? 'بيانات وهمية غالبًا' : 'مشكوك فيه');
      return { level: level, reasons: reasons, flagged: reasons.length > 0 };
    }
  };
})();
