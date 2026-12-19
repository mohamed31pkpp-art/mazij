// ربط متجر مَزيج بـSupabase (PostgreSQL): تسجيل دخول جوجل/إيميل/موبايل،
// منتجات، طلبات، كوبونات، مفضلة، إشعارات، إحصائيات وحضور، وأدوات الداشبورد.
// نفس واجهة MazijCloud القديمة (Firebase) بنفس أسماء الدوال وأشكال الرجوع،
// عشان layout.js وaccount.js وadmin.js يفضلوا زي ما هما.
// بدون إعدادات Supabase في config.js يعمل الموقع محليًا كما هو.
//
// ملحوظات ترحيل مهمة:
// - إنشاء الطلب يتم فقط عبر RPC create_order (عملية ذرية واحدة في Postgres:
//   طلب + عناصر + كوبون + خصم مخزون + إشعار). رقم الطلب النهائي بييجي من
//   القاعدة وبيتحدث في order.id قبل ما الواجهة تعرضه.
// - شبكة أمان الواتساب/الإيميل في layout.js لم تُلمس: أي فشل هنا يرمي خطأ
//   والواجهة تعرض البديل بدل ما الطلب يضيع.
// - الحضور insert-only حسب سياسات RLS الحالية: كل نبضة صف جديد بمفتاح جلسة
//   مؤقت، والداشبورد بيجمع الأحدث لكل زائر. (الأفضل مستقبلًا RPC حضور
//   upsert — موجود في schema-additions.sql كخيار.)
(function () {
  'use strict';
  var cfg = (window.MAZIJ_CONFIG || {}).supabase || {};
  var configured = Boolean(cfg.url && cfg.publishableKey);
  // إصدار مثبّت بالضبط (كان @2 العائم): تحديثه قرار واعٍ بعد اختبار.
  // SRI غير متاح مع import() الديناميكي لحزمة +esm؛ الحماية هنا CSP
  // بيقصر السكربتات على cdn.jsdelivr.net + تثبيت الإصدار.
  var SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm';
  var sb = null;
  var user = null, profile = null, customerId = null;
  var listeners = [];
  var authSettled = false;
  var resolveReady, resolveProducts;
  var ready = new Promise(function (r) { resolveReady = r; });
  var productsReady = new Promise(function (r) { resolveProducts = r; });

  function emit() { listeners.forEach(function (fn) { try { fn(user, profile); } catch (e) {} }); }
  function favLocal() {
    try { return JSON.parse(localStorage.getItem('mazij_favorites_v1') || '[]'); }
    catch (e) { return []; }
  }
  function favSave(ids) {
    try { localStorage.setItem('mazij_favorites_v1', JSON.stringify(ids)); } catch (e) {}
  }
  function pendingOrders() {
    try { return JSON.parse(localStorage.getItem('mazij_pending_orders_v1') || '[]'); }
    catch (e) { return []; }
  }
  function pendingSave(list) {
    try { localStorage.setItem('mazij_pending_orders_v1', JSON.stringify(list)); } catch (e) {}
  }
  function clean(v) {
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { if (v[k] !== undefined) o[k] = clean(v[k]); });
      return o;
    }
    return v;
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }

  // الأدمنز: الأدمن الرئيسي ثابت في config.js (adminEmail) ومايتشالش،
  // وباقي الأدمنز في جدول admins ويديرهم الرئيسي بس. الصلاحية الفعلية في
  // قاعدة البيانات من is_admin() وRLS، مش من الواجهة.
  var admins = { adminEmails: [], adminPhones: [], adminPhoneEmails: [], adminUids: [] };
  var adminFlag = false; // نتيجة rpc is_admin للحساب الحالي
  function mainAdminEmail() {
    return String((window.MAZIJ_CONFIG || {}).adminEmail || '').trim().toLowerCase();
  }
  function normEmail(v) { return String(v || '').trim().toLowerCase(); }
  function normPhone(v) {
    var d = String(v || '').replace(/[^0-9]/g, '');
    if (d.length === 12 && d.indexOf('20') === 0) d = '0' + d.slice(2);
    return d;
  }
  function syntheticPhone(email) {
    var m = /^([0-9]+)@customers\.mazij-store\.app$/.exec(normEmail(email));
    return m ? m[1] : '';
  }
  function cleanAdmins(data) {
    data = data || {};
    function list(v, fn) {
      var out = [];
      (Array.isArray(v) ? v : []).forEach(function (x) {
        var y = fn(x);
        if (y && out.indexOf(y) === -1) out.push(y);
      });
      return out;
    }
    var emails = list(data.adminEmails, normEmail)
      .filter(function (e) { return e !== mainAdminEmail(); });
    var phones = list(data.adminPhones, normPhone)
      .filter(function (ph) { return /^01[0-9]{9}$/.test(ph); });
    return {
      adminEmails: emails,
      adminPhones: phones,
      adminPhoneEmails: phones.map(function (ph) { return ph + '@customers.mazij-store.app'; }),
      adminUids: list(data.adminUids, function (x) { return String(x || '').trim(); })
    };
  }
  function adminsFromRows(rows) {
    var emails = [], phones = [];
    (rows || []).forEach(function (r) {
      var email = normEmail(r.email);
      var ph = syntheticPhone(email);
      if (ph) { if (phones.indexOf(ph) === -1) phones.push(ph); }
      else if (email && emails.indexOf(email) === -1) emails.push(email);
      var rp = normPhone(r.phone);
      if (/^01[0-9]{9}$/.test(rp) && phones.indexOf(rp) === -1) phones.push(rp);
    });
    return cleanAdmins({ adminEmails: emails, adminPhones: phones, adminUids: [] });
  }
  function refreshAdmins() {
    if (!sb || !user) { admins = cleanAdmins(null); adminFlag = false; return Promise.resolve(admins); }
    return Promise.all([
      sb.rpc('is_admin'),
      sb.from('admins').select('email,phone,role')
    ]).then(function (res) {
      adminFlag = res[0].data === true;
      if (!res[1].error && res[1].data) admins = adminsFromRows(res[1].data);
      return admins;
    }).catch(function () { return admins; });
  }
  var adminsPoll = null;
  function watchAdmins() {
    if (adminsPoll || !sb) return;
    // جدول admins مش في publication الـrealtime، فبنحدّث بالاستطلاع كل دقيقة
    adminsPoll = setInterval(function () {
      if (!user) return;
      refreshAdmins().then(function () { emit(); });
    }, 60000);
  }

  // حالات الطلب الخمسة اللي العميل بيشوفها، بالترتيب اللي حدده محمد.
  var ORDER_STAGES = ['تم طلبه', 'تم استلام الطلب', 'تم الشحن', 'خرج للتوصيل', 'تم التوصيل'];
  var STAGE_MESSAGES = {
    'تم طلبه': 'استلمنا طلبك وهنأكده معاك بالتليفون.',
    'تم استلام الطلب': 'بنجهز طلبك دلوقتي عشان يطلع للشحن.',
    'تم الشحن': 'وصلت الشحنة إلى شركة الشحن.',
    'خرج للتوصيل': 'الشحنة خرجت للتوصيل، خليك قريب من تلفونك.',
    'تم التوصيل': 'تم توصيل طلبك، نورتنا في مَزيج!',
    'ملغي': 'الطلب ده اتلغى.'
  };
  var DONE_STATUSES = ['تم التوصيل', 'ملغي'];
  function statusAr(s) {
    s = String(s || '').trim();
    if (!s || s === 'new' || s === 'جديد' || s === 'تم الطلب') return 'تم طلبه';
    if (s === 'تم تأكيد الديبوزيت' || s === 'جاري التجهيز' || s === 'تم استلام الطلب') return 'تم استلام الطلب';
    if (s === 'تم الشحن' || s === 'وصل لشركة الشحن') return 'تم الشحن';
    if (s === 'خرج للتوصيل') return 'خرج للتوصيل';
    if (s === 'تم التسليم' || s === 'تم التوصيل') return 'تم التوصيل';
    return s;
  }
  function stageIndex(s) { return ORDER_STAGES.indexOf(statusAr(s)); }
  function canCancel(s) { var i = stageIndex(s); return i === 0 || i === 1; }
  function notifText(orderId, status) {
    status = statusAr(status);
    if (status === 'تم طلبه') return 'تم تسجيل طلبك ' + orderId + ' بنجاح، وهنأكده معاك بالتليفون.';
    if (status === 'تم استلام الطلب') return 'استلمنا طلبك ' + orderId + ' وبنجهزه ليك.';
    if (status === 'تم الشحن') return 'طلبك ' + orderId + ' تم شحنه، ووصلت الشحنة إلى شركة الشحن.';
    if (status === 'خرج للتوصيل') return 'طلبك ' + orderId + ' خرج للتوصيل، خليك قريب من تلفونك.';
    if (status === 'تم التوصيل') return 'طلبك ' + orderId + ' خلص وتم توصيله. نورتنا في مَزيج!';
    if (status === 'ملغي') return 'طلبك ' + orderId + ' اتلغى.';
    return 'حالة طلبك ' + orderId + ' بقت: ' + status;
  }

  // ---------- تحويلات الصفوف <-> أشكال الواجهة ----------
  var STOCK_DETAIL_KEYS = ['bottles30', 'bottles50', 'bottles100', 'sample30', 'sample50', 'tester10', 'tester5'];
  function productFromRow(r) {
    var p = {
      id: r.id, name: r.name, section: r.section, type: r.type, sub: r.sub,
      price: r.price != null ? num(r.price) : null,
      available: r.available !== false, sort: r.sort || 0,
      image: r.image || '', images: Array.isArray(r.images) ? r.images : [],
      details: r.details || '', options: r.options || null,
      prices: (r.size_prices && typeof r.size_prices === 'object') ? r.size_prices : undefined,
      caseIncluded: r.case_included,
      notes: r.notes || undefined,
      stock: r.stock != null ? num(r.stock) : null,
      stockRawGrams: r.stock_raw_grams != null ? num(r.stock_raw_grams) : null,
      stockAgingMl: r.stock_aging_ml != null ? num(r.stock_aging_ml) : null
    };
    var detail = (r.stock_detail && typeof r.stock_detail === 'object') ? r.stock_detail : {};
    STOCK_DETAIL_KEYS.forEach(function (k) { p[k] = detail[k] != null ? num(detail[k]) : null; });
    if (!p.images.length && p.image) p.images = [p.image];
    return p;
  }
  function productToRow(p) {
    var detail = {};
    STOCK_DETAIL_KEYS.forEach(function (k) { if (p[k] != null) detail[k] = num(p[k]); });
    return clean({
      id: p.id,
      name: MazijSecurity.cap(p.name, MazijSecurity.limits.productName),
      section: p.section, type: p.type, sub: p.sub || null,
      price: p.price != null ? num(p.price) : null,
      available: p.available !== false, sort: p.sort || 0,
      image: p.image || ((p.images || [])[0] && !/^data:/.test(p.images[0]) ? p.images[0] : null),
      images: (p.images || []).map(function (im) {
        return MazijSecurity.safeImageUrl(im);
      }).filter(Boolean).slice(0, 12),
      details: p.details ? MazijSecurity.cap(p.details, MazijSecurity.limits.details) : null,
      options: p.options || null,
      size_prices: p.prices || null,
      case_included: p.caseIncluded != null ? Boolean(p.caseIncluded) : null,
      notes: p.notes || null,
      stock: p.stock != null ? num(p.stock) : null,
      stock_raw_grams: p.stockRawGrams != null ? num(p.stockRawGrams) : null,
      stock_aging_ml: p.stockAgingMl != null ? num(p.stockAgingMl) : null,
      stock_detail: Object.keys(detail).length ? detail : null
    });
  }
  function orderFromRow(r) {
    // customer_address للطلبات الجديدة JSON فيه تفاصيل التوصيل كاملة؛
    // للطلبات المرحّلة نص عادي (عنوان — محافظة — ملاحظات)
    var cust = { name: r.customer_name || '', phone: r.customer_phone || '',
      address: r.customer_address || '', governorate: '', zone: '',
      deliveryMethod: 'توصيل', notes: '' };
    if (typeof r.customer_address === 'string' && r.customer_address.charAt(0) === '{') {
      try {
        var parsed = JSON.parse(r.customer_address);
        cust.address = parsed.address || '';
        cust.governorate = parsed.governorate || '';
        cust.zone = parsed.zone || '';
        cust.deliveryMethod = parsed.deliveryMethod || cust.deliveryMethod;
        cust.notes = parsed.notes || '';
      } catch (e) {}
    }
    if (cust.zone === 'pickup') cust.deliveryMethod = 'استلام من المحل';
    var depositParts = String(r.deposit_type || '').split('|');
    var subtotal = num(r.subtotal), shipping = num(r.shipping),
      discount = num(r.discount), total = num(r.total),
      deposit = num(r.deposit_amount);
    return {
      id: r.id, docId: r.id, createdAt: r.created_at,
      status: statusAr(r.status), seen: Boolean(r.seen),
      customer: cust,
      customerUid: r.customer_id || r.customer_uid || null,
      customerEmail: r.customer_email || '',
      items: Array.isArray(r.items) ? r.items : [],
      totals: {
        subtotal: subtotal, discount: discount, net: subtotal - discount,
        shipping: shipping, deposit: deposit,
        remaining: Math.max(0, total - deposit),
        freeShipping: shipping === 0 && cust.zone !== 'pickup',
        pickup: cust.zone === 'pickup'
      },
      coupon: r.coupon_code ? { code: r.coupon_code } : null,
      customerDiscount: discount,
      depositChoice: depositParts[0] || '',
      depositMethod: depositParts[1] || '',
      payMethod: r.payment_method || '',
      proof: '', proofPath: r.proof_image_path || '',
      stockItems: r.stock_items || null
    };
  }
  function customerFromRow(r, addresses, favorites) {
    return {
      uid: r.id, authUid: r.auth_user_id || null, firebaseUid: r.firebase_uid || null,
      name: r.name || '', email: r.email || '', phone: r.phone || '',
      discountPercent: num(r.discount_percent), offerNote: r.offer_note || '',
      deleted: Boolean(r.deleted), lastVisit: r.last_visit || null,
      viewedProducts: Array.isArray(r.viewed_products) ? r.viewed_products : [],
      createdAt: r.created_at || '',
      deviceInfo: r.device_info || null,
      addresses: addresses || [], favorites: favorites || []
    };
  }
  function reviewFromRow(r) {
    var image = r.image_path || '';
    if (image && !/^(https?:|data:|\/)/.test(image) && sb) {
      image = sb.storage.from('review-images').getPublicUrl(image).data.publicUrl;
    }
    return {
      id: r.id, name: r.customer_name || '', text: r.text || '',
      image: MazijSecurity.safeImageUrl(image),
      stars: r.stars != null ? num(r.stars) : 5,
      approved: r.approved !== false, createdAt: r.created_at || ''
    };
  }
  function couponFromRow(r) {
    return {
      code: r.code, type: r.type, value: num(r.value),
      active: r.active !== false,
      expiresAt: r.expires_at ? String(r.expires_at).slice(0, 10) : null,
      minOrder: r.min_order != null ? num(r.min_order) : 0,
      usageLimit: r.usage_limit != null ? num(r.usage_limit) : null,
      usedCount: num(r.used_count)
    };
  }
  function eventFromRow(r) {
    var utm = (r.utm && typeof r.utm === 'object') ? r.utm : {};
    return {
      docId: r.id, visitorId: r.visitor_id || '', sessionId: r.session_id || '',
      uid: r.customer_id || null,
      personName: r.user_name || 'زائر',
      personPhone: utm.personPhone || '', personEmail: utm.personEmail || '',
      type: r.event_type || '', page: r.page || '', pageTitle: r.page_name_ar || '',
      productId: r.product_id || '', productName: utm.productName || '',
      orderId: r.order_id || '', device: r.device || '',
      source: r.source || 'direct', sourceLabel: utm.sourceLabel || r.source || '',
      deviceInfo: utm.deviceInfo || null, geo: utm.geo || null,
      action: utm.action || '', sessionStart: utm.sessionStart || '',
      pagesViewed: utm.pagesViewed || 0, referrer: utm.referrer || '',
      day: r.day || String(r.created_at || '').slice(0, 10),
      createdAt: r.created_at || ''
    };
  }
  function notifFromRow(r) {
    var status = statusAr(r.status);
    return {
      id: r.id, orderId: r.order_id, status: status,
      text: notifText(r.order_id, status),
      read: Boolean(r.read), createdAt: r.created_at, updatedAt: r.updated_at || r.created_at
    };
  }
  function throwIf(error) { if (error) throw error; }

  // أخطاء Supabase Auth تتحول لأكواد شبه Firebase عشان رسائل الواجهة
  // العربية الحالية في account.js/admin.js تفضل شغالة زي ما هي
  function authError(err) {
    var m = String((err && err.message) || err || '');
    var code = 'auth/unknown';
    if (/already registered|already exists|user already/i.test(m)) code = 'auth/email-already-in-use';
    else if (/invalid login credentials|invalid.*password|wrong password/i.test(m)) code = 'auth/invalid-credential';
    else if (/password should be|weak|at least \d+ characters/i.test(m)) code = 'auth/weak-password';
    else if (/rate limit|too many/i.test(m)) code = 'auth/too-many-requests';
    else if (/invalid email|unable to validate email/i.test(m)) code = 'auth/invalid-email';
    else if (/provider.*not enabled|unsupported provider|not enabled/i.test(m)) code = 'auth/operation-not-allowed';
    else if (/failed to fetch|network/i.test(m)) code = 'auth/network-request-failed';
    else if (/email not confirmed/i.test(m)) code = 'auth/email-not-confirmed';
    var e = new Error(m || code); e.code = code; return e;
  }
  function mapUser(u) {
    if (!u) return null;
    var meta = u.user_metadata || {};
    return {
      uid: u.id, email: u.email || '',
      displayName: meta.name || meta.full_name || '',
      phone: u.phone || ''
    };
  }

  function needSb() {
    if (!sb) return Promise.reject(new Error('not-configured'));
    return null;
  }
  function signUp(email, password, name) {
    var bad = needSb(); if (bad) return bad;
    email = MazijSecurity.cap(email, MazijSecurity.limits.email);
    name = MazijSecurity.cap(name, MazijSecurity.limits.name);
    if (String(password || '').length > MazijSecurity.limits.password) {
      return Promise.reject(authError(new Error('password should be shorter')));
    }
    return sb.auth.signUp({
      email: email, password: password,
      options: { data: { name: name || '' } }
    }).then(function (res) {
      if (res.error) throw authError(res.error);
      // لو تأكيد الإيميل مفعّل في إعدادات Supabase مش هترجع جلسة؛
      // لحسابات الموبايل الداخلية التأكيد مستحيل، فلازم يتعطّل من اللوحة.
      if (!res.data.session) {
        var e = new Error('email confirmation required');
        e.code = 'auth/email-not-confirmed';
        throw e;
      }
      return { user: mapUser(res.data.user) };
    });
  }
  function signInPassword(email, password) {
    var bad = needSb(); if (bad) return bad;
    email = MazijSecurity.cap(email, MazijSecurity.limits.email);
    if (String(password || '').length > MazijSecurity.limits.password) {
      return Promise.reject(authError(new Error('invalid login credentials')));
    }
    return sb.auth.signInWithPassword({ email: email, password: password })
      .then(function (res) {
        if (res.error) throw authError(res.error);
        return { user: mapUser(res.data.user) };
      });
  }
  function oauth(provider) {
    var bad = needSb(); if (bad) return bad;
    // Supabase OAuth بيحوّل الصفحة كلها (مش popup زي Firebase) ويرجع لنفس الصفحة
    return sb.auth.signInWithOAuth({
      provider: provider,
      options: { redirectTo: location.origin + location.pathname }
    }).then(function (res) {
      if (res.error) throw authError(res.error);
      return res.data;
    });
  }

  function loadProfileExtras(id) {
    return Promise.all([
      sb.from('customer_addresses').select('*').eq('customer_id', id).order('created_at'),
      sb.from('customer_favorites').select('product_id').eq('customer_id', id)
    ]).then(function (res) {
      var addresses = (!res[0].error && res[0].data ? res[0].data : []).map(function (a) {
        return { governorate: a.city || '', address: a.address || '',
          label: a.label || '', name: a.name || '', phone: a.phone || '', area: a.area || '' };
      });
      var favorites = (!res[1].error && res[1].data ? res[1].data : [])
        .map(function (f) { return f.product_id; });
      return { addresses: addresses, favorites: favorites };
    }).catch(function () { return { addresses: [], favorites: [] }; });
  }
  function saveFavoritesRemote(ids) {
    if (!sb || !customerId) return Promise.resolve();
    return sb.from('customer_favorites').delete().eq('customer_id', customerId)
      .then(function () {
        if (!ids.length) return null;
        return sb.from('customer_favorites').insert(
          ids.map(function (pid) { return { customer_id: customerId, product_id: pid }; }));
      }).then(function (res) {
        // منتج اتحذف من الكتالوج ممكن يكسر FK — نعيد الإدخال واحد واحد
        if (res && res.error) {
          return Promise.all(ids.map(function (pid) {
            return sb.from('customer_favorites')
              .insert({ customer_id: customerId, product_id: pid })
              .then(function () {}, function () {});
          }));
        }
        return null;
      }).catch(function () {});
  }
  function saveAddressesRemote(addresses) {
    if (!sb || !customerId) return Promise.resolve();
    return sb.from('customer_addresses').delete().eq('customer_id', customerId)
      .then(function () {
        if (!addresses.length) return null;
        return sb.from('customer_addresses').insert(addresses.map(function (a, i) {
          return {
            customer_id: customerId, label: a.label || null, name: a.name || null,
            phone: a.phone || null, city: a.governorate || a.city || null,
            area: a.area || null, address: a.address || '', is_default: i === 0
          };
        }));
      }).then(function (res) { throwIf(res && res.error); });
  }

  var api = {
    configured: configured,
    orderStages: ORDER_STAGES,
    stageMessages: STAGE_MESSAGES,
    stageInfo: function (status) {
      var title = statusAr(status);
      return { title: title, message: STAGE_MESSAGES[title] || '',
        index: ORDER_STAGES.indexOf(title) };
    },
    statusAr: statusAr,
    canCancelOrder: canCancel,
    ready: ready,
    productsReady: productsReady,
    user: function () { return user; },
    profile: function () { return profile; },
    isMainAdmin: function () {
      return Boolean(user && normEmail(user.email) &&
        normEmail(user.email) === mainAdminEmail());
    },
    isAdmin: function () {
      if (!user) return false;
      if (api.isMainAdmin() || adminFlag) return true;
      var email = normEmail(user.email);
      var phone = syntheticPhone(email);
      return (email && admins.adminEmails.indexOf(email) !== -1)
        || (email && admins.adminPhoneEmails.indexOf(email) !== -1)
        || (phone && admins.adminPhones.indexOf(phone) !== -1);
    },
    admins: function () { return cleanAdmins(admins); },
    mainAdminEmail: mainAdminEmail,
    normPhone: normPhone,
    syntheticPhone: syntheticPhone,
    onAuth: function (fn) { listeners.push(fn); if (authSettled) fn(user, profile); },
    signIn: function () { return oauth('google'); },
    signOut: function () {
      // supabase-js بيمسح توكن الجلسة من localStorage؛ وإحنا نمسح أي
      // بيانات شخصية محلية (طلبات معلقة/محلية) عشان جهاز مشترك ما يسرّبهاش.
      var clearLocal = function () {
        try {
          localStorage.removeItem('mazij_pending_orders_v1');
          localStorage.removeItem('mazij_orders_v1');
          sessionStorage.removeItem('mazij_checkout_idem_v1');
          sessionStorage.removeItem('mazij_geo');
        } catch (e) {}
      };
      if (!sb) { clearLocal(); return Promise.resolve(); }
      return sb.auth.signOut().then(clearLocal, function (err) {
        clearLocal(); throw err;
      });
    },
    signInFacebook: function () { return oauth('facebook'); },
    // دخول برقم الموبايل وكلمة سر دون رسائل تأكيد (حساب داخلي مربوط بالرقم)
    phoneEmail: function (phone) { return phone + '@customers.mazij-store.app'; },
    registerPhone: function (name, phone, password) {
      return signUp(api.phoneEmail(phone), password, name);
    },
    signInPhone: function (phone, password) {
      return signInPassword(api.phoneEmail(phone), password);
    },
    registerEmail: function (name, email, password) {
      return signUp(normEmail(email), password, name);
    },
    signInEmail: function (email, password) {
      return signInPassword(normEmail(email), password);
    },
    adminSignInPhone: function (phone, password) {
      return api.signInPhone(normPhone(phone), password);
    },
    adminRegisterPhone: function (name, phone, password) {
      return api.registerPhone(name || '', normPhone(phone), password);
    },
    adminSignInEmail: function (email, password) {
      return api.signInEmail(normEmail(email), password);
    },
    adminRegisterEmail: function (name, email, password) {
      return api.registerEmail(name || '', normEmail(email), password);
    },
    deleteMyOrder: function (order) {
      if (!sb || !user) return Promise.reject(new Error('not-signed-in'));
      // حذف العميل لطلبه محتاج RPC customer_delete_order (schema-additions.sql)
      // لأن RLS ما بتسمحش بحذف مباشر من جدول orders.
      return sb.rpc('customer_delete_order', { p_order_id: order.id })
        .then(function (res) { throwIf(res.error); });
    },
    favorites: function () {
      return (profile && profile.favorites) || favLocal();
    },
    isFavorite: function (id) { return api.favorites().indexOf(id) !== -1; },
    toggleFavorite: function (id) {
      var ids = api.favorites().slice();
      var i = ids.indexOf(id);
      if (i === -1) ids.push(id); else ids.splice(i, 1);
      favSave(ids);
      if (profile) profile.favorites = ids;
      if (sb && customerId && !(profile && profile.deleted)) {
        var job = i === -1
          ? sb.from('customer_favorites').insert({ customer_id: customerId, product_id: id })
          : sb.from('customer_favorites').delete()
              .eq('customer_id', customerId).eq('product_id', id);
        job.then(function () {}, function () {});
      }
      document.dispatchEvent(new CustomEvent('mazij:favorites', { detail: ids }));
      return i === -1;
    },
    saveProfile: function (patch) {
      if (!sb || !user || !customerId || (profile && profile.deleted)) {
        return Promise.reject(new Error('not-signed-in'));
      }
      if (patch.name != null) patch.name = MazijSecurity.cap(patch.name, MazijSecurity.limits.name);
      if (patch.phone != null) patch.phone = MazijSecurity.cap(patch.phone, MazijSecurity.limits.phone);
      if (patch.email != null) patch.email = MazijSecurity.cap(patch.email, MazijSecurity.limits.email);
      if (patch.addresses != null) {
        patch.addresses = (patch.addresses || []).slice(0, 10).map(function (a) {
          return Object.assign({}, a, {
            governorate: MazijSecurity.cap(a.governorate, MazijSecurity.limits.governorate),
            address: MazijSecurity.cap(a.address, MazijSecurity.limits.address)
          });
        });
      }
      profile = Object.assign({}, profile, patch);
      var row = {};
      if (patch.name != null) row.name = patch.name;
      if (patch.phone != null) row.phone = patch.phone;
      if (patch.email != null) row.email = patch.email;
      if (patch.viewedProducts != null) row.viewed_products = patch.viewedProducts;
      if (patch.lastVisit != null) row.last_visit = patch.lastVisit;
      var jobs = [];
      if (Object.keys(row).length) {
        jobs.push(sb.from('customers').update(row).eq('id', customerId)
          .then(function (res) { throwIf(res.error); }));
      }
      if (patch.addresses != null) jobs.push(saveAddressesRemote(patch.addresses));
      if (patch.favorites != null) jobs.push(saveFavoritesRemote(patch.favorites));
      return Promise.all(jobs).then(function () {});
    },
    myOrders: function () {
      if (!sb || !customerId) return Promise.resolve([]);
      return sb.from('orders').select('*').eq('customer_id', customerId)
        .order('created_at', { ascending: false }).limit(200)
        .then(function (res) {
          throwIf(res.error);
          return (res.data || []).map(orderFromRow);
        });
    },
    watchMyOrders: function (fn) {
      if (!sb || !customerId) { fn([]); return function () {}; }
      var alive = true;
      function load() {
        api.myOrders().then(function (list) { if (alive) fn(list); })
          .catch(function () { if (alive) fn([]); });
      }
      load();
      var channel = sb.channel('mazij-my-orders-' + customerId)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'orders',
            filter: 'customer_id=eq.' + customerId },
          load)
        .subscribe();
      var poll = setInterval(load, 60000);
      return function () {
        alive = false; clearInterval(poll);
        sb.removeChannel(channel);
      };
    },
    trackOrder: function (orderId, phone) {
      if (!sb) return Promise.reject(new Error('not-configured'));
      var oid = MazijSecurity.cap(String(orderId || '').trim().toUpperCase(),
        MazijSecurity.limits.orderId);
      var ph = String(phone || '').replace(/[^0-9]/g, '').slice(0, 15);
      if (!/^[A-Z0-9-]{3,32}$/.test(oid) || ph.length < 10) {
        return Promise.reject(new Error('رقم الطلب مش موجود أو رقم الموبايل مش مطابق لرقم الطلب'));
      }
      return sb.rpc('track_order', { p_order_id: oid, p_phone: ph }).then(function (res) {
        throwIf(res.error);
        var d = res.data;
        if (!d) throw new Error('رقم الطلب مش موجود أو رقم الموبايل مش مطابق لرقم الطلب');
        var items = Array.isArray(d.items) ? d.items : [];
        return {
          id: d.id, status: statusAr(d.status), createdAt: d.created_at,
          items: items.map(function (i) {
            return { name: i.name, variant: i.variant || '', qty: i.qty, price: i.price };
          }),
          total: num(d.total), deposit: num(d.deposit_amount),
          remaining: d.remaining != null ? num(d.remaining) : Math.max(0, num(d.total) - num(d.deposit_amount)), deliveryMethod: 'توصيل'
        };
      });
    },
    watchNotifications: function (fn) {
      if (!sb || !customerId) { fn([]); return function () {}; }
      var alive = true;
      function load() {
        sb.from('notifications').select('*').eq('customer_id', customerId)
          .order('created_at', { ascending: false }).limit(60)
          .then(function (res) {
            if (!alive) return;
            if (res.error) { fn([]); return; }
            var seen = {}, list = [];
            (res.data || []).map(notifFromRow).forEach(function (n) {
              // إشعار واحد لكل طلب: الأحدث بس، وبيتحدث مكانه مع كل حالة.
              // إشعار اكتمال الطلب يفضل ظاهر لحد ما العميل يعمله مقروء
              // بنفسه (وقتها بيتمسح) أو يحذفه يدويًا — مش بيختفي لوحده.
              if (n.orderId) {
                if (seen[n.orderId]) return;
                seen[n.orderId] = true;
              }
              list.push(n);
            });
            fn(list);
          }).catch(function () { if (alive) fn([]); });
      }
      load();
      var channel = sb.channel('mazij-notifs-' + customerId)
        .on('postgres_changes',
          { event: '*', schema: 'public', table: 'notifications',
            filter: 'customer_id=eq.' + customerId },
          load)
        .subscribe();
      var poll = setInterval(load, 60000);
      return function () {
        alive = false; clearInterval(poll);
        sb.removeChannel(channel);
      };
    },
    // إشعارات طلبات اتحذفت (من العميل أو الأدمن) لازم تختفي: بنحذف
    // اليتيمة فعليًا من القاعدة، مش بنخفيها من العرض بس.
    cleanupNotifications: function (notifs, orders) {
      if (!sb || !customerId || !orders) return Promise.resolve();
      var live = {};
      orders.forEach(function (o) { live[o.id] = true; });
      var junk = (notifs || []).filter(function (n) {
        return n.orderId && !live[n.orderId];
      });
      if (!junk.length) return Promise.resolve();
      return api.deleteNotifications(junk).catch(function () {});
    },
    // تعليم مقروء: إشعار الطلب المنتهي (تم التوصيل/ملغي) بيتمسح لما
    // العميل يعمله مقروء بنفسه، وباقي الإشعارات بتفضل في الصفحة مقروءة.
    markNotificationsRead: function (list) {
      if (!sb || !customerId) return Promise.resolve();
      var done = [], rest = [];
      (list || []).forEach(function (n) {
        if (DONE_STATUSES.indexOf(n.status) !== -1) done.push(n);
        else if (!n.read) rest.push(n);
      });
      var jobs = [];
      if (done.length) jobs.push(api.deleteNotifications(done));
      if (rest.length) {
        jobs.push(sb.from('notifications').update({ read: true })
          .in('id', rest.map(function (n) { return n.id; }))
          .then(function (res) { throwIf(res.error); }));
      }
      return Promise.all(jobs).then(function () {});
    },
    markNotificationsUnread: function (list) {
      if (!sb || !customerId) return Promise.resolve();
      var ids = (list || []).map(function (n) { return n.id; });
      if (!ids.length) return Promise.resolve();
      return sb.from('notifications').update({ read: false }).in('id', ids)
        .then(function (res) { throwIf(res.error); });
    },
    deleteNotifications: function (list) {
      if (!sb || !customerId) return Promise.resolve();
      var ids = (list || []).map(function (n) { return n.id; });
      if (!ids.length) return Promise.resolve();
      return sb.from('notifications').delete().in('id', ids)
        .then(function (res) { throwIf(res.error); });
    },
    checkCoupon: function (code, subtotal) {
      if (!sb) return Promise.reject(new Error('not-configured'));
      code = MazijSecurity.cap(String(code || '').trim().toUpperCase(),
        MazijSecurity.limits.coupon);
      if (!code || !/^[A-Z0-9_-]+$/.test(code)) {
        return Promise.reject(new Error('empty'));
      }
      return sb.rpc('validate_coupon', { p_code: code, p_subtotal: num(subtotal) })
        .then(function (res) {
          throwIf(res.error);
          var c = res.data || {};
          if (!c.valid) throw new Error(c.message || 'الكوبون غير موجود');
          var discount = c.type === 'percent'
            ? Math.round(subtotal * num(c.value) / 100)
            : Math.min(num(c.value), subtotal);
          return { code: code, type: c.type, value: num(c.value), discount: discount };
        });
    },
    // إنشاء طلب عبر RPC create_order: خصم مخزون وعدّاد كوبون وإشعار
    // في عملية واحدة ذرية. أي فشل يرمي خطأ وشبكة أمان layout.js تشتغل.
    placeOrder: function (order) {
      if (!sb) return Promise.reject(new Error('not-configured'));
      var t = order.totals || {};
      var cust = order.customer || {};
      function uploadProof() {
        if (!order.proof || !/^data:/.test(order.proof)) {
          return Promise.resolve(order.proofPath || null);
        }
        // رفع إثبات الديبوزيت لbucket خاص؛ لو الرفع فشل الطلب نفسه ما يضيعش
        try {
          // إثبات الديبوزيت: data URI لصورة راستر فقط وبحد حجم، واسم
          // ملف عشوائي بالكامل (لا اسم العميل ولا امتداد من عنده)
          if (order.proof.length > 4000000 ||
              !/^data:image\/(jpeg|png);base64,/.test(order.proof)) {
            return Promise.resolve(null);
          }
          var parts = order.proof.split(',');
          var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
          var bin = atob(parts[1] || '');
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          // تأكيد magic bytes قبل الرفع
          var magicOk = mime === 'image/png'
            ? (bytes[0] === 0x89 && bytes[1] === 0x50)
            : (bytes[0] === 0xFF && bytes[1] === 0xD8);
          if (!magicOk) return Promise.resolve(null);
          var ext = mime.indexOf('png') !== -1 ? 'png' : 'jpg';
          var path = 'proofs/' + MazijSecurity.randomId() + '.' + ext;
          return sb.storage.from('order-proofs')
            .upload(path, new Blob([bytes], { type: mime }), { contentType: mime })
            .then(function (res) { return res.error ? null : path; })
            .catch(function () { return null; });
        } catch (e) { return Promise.resolve(null); }
      }
      var DETAIL_BY_VARIANT = {
        '100': 'bottles100', '50': 'bottles50', '30': 'bottles30',
        'plain30': 'sample30', 'plain50': 'sample50',
        'tester10': 'tester10', 'tester5': 'tester5'
      };
      var stockItems = [];
      (order.items || []).forEach(function (c) {
        var pid = c.productId || c.id;
        if (!pid) return;
        var item = { product_id: pid, qty: c.qty || 1 };
        // مفتاح الحجم من آخر جزء في id السلة (pf-1-100) أو من اسم المتغير
        var suffix = String(c.id || '').slice(String(pid).length + 1);
        if (DETAIL_BY_VARIANT[suffix]) item.detail_key = DETAIL_BY_VARIANT[suffix];
        stockItems.push(item);
      });
      return uploadProof().then(function (proofPath) {
        var payload = {
          customer_id: customerId || null,
          customer_uid: user ? user.uid : null,
          customer_email: user && !syntheticPhone(user.email) ? user.email : '',
          customer_name: cust.name || '',
          customer_phone: cust.phone || '',
          // تفاصيل التوصيل كاملة JSON عشان الداشبورد يعرضها زي ما هي
          customer_address: JSON.stringify({
            address: cust.address || '', governorate: cust.governorate || '',
            zone: cust.zone || '', deliveryMethod: cust.deliveryMethod || 'توصيل',
            notes: cust.notes || ''
          }),
          items: (order.items || []).map(function (c) {
            return {
              product_id: c.productId || c.id, id: c.id, name: c.name,
              variant: c.variant || '', qty: c.qty || 1, price: c.price,
              original: c.original, image: c.image || ''
            };
          }),
          subtotal: num(t.subtotal), shipping: num(t.shipping),
          discount: num(t.discount),
          total: num(t.net) + num(t.shipping),
          coupon_code: order.coupon ? order.coupon.code : null,
          customer_discount_percent: profile ? num(profile.discountPercent) : null,
          deposit_type: (order.depositChoice || '') + '|' + (order.depositMethod || ''),
          deposit_amount: num(t.deposit),
          payment_method: order.payMethod || '',
          proof_image_path: proofPath,
          stock_items: stockItems,
          source: 'storefront',
          // منع تكرار الطلب عند إعادة المحاولة: القاعدة بتستقبل المفتاح
          // داخل payload (jsonb) وترجع نفس الطلب بدل إنشاء واحد جديد.
          idempotency_key: MazijSecurity.cap(
            order.idempotency_key || MazijSecurity.randomId(), 64)
        };
        return sb.rpc('create_order', { payload: payload });
      }).then(function (res) {
        throwIf(res.error);
        var newId = res.data;
        if (!newId) throw new Error('تسجيل الطلب مكملش');
        order.id = newId;
        order.status = 'تم طلبه';
        if (!user) {
          var list = pendingOrders();
          list.push({ id: newId, phone: cust.phone || '' });
          pendingSave(list.slice(-20));
        }
        return newId;
      });
    },
    // ---------- إحصائيات وحضور ----------
    trackEvent: function (ev) {
      if (!sb) return Promise.resolve();
      ev = ev || {};
      var row = {
        visitor_id: ev.visitorId || null,
        session_id: ev.sessionId || null,
        customer_id: customerId || null,
        user_name: ev.personName ||
          (user ? ((profile && profile.name) || user.displayName || 'عميل مسجل') : 'زائر'),
        event_type: ev.type || null,
        page: ev.page || null,
        page_name_ar: ev.pageTitle || null,
        product_id: ev.productId || null,
        order_id: ev.orderId || null,
        device: ev.device || null,
        source: ev.source || 'direct',
        utm: clean({
          medium: ev.utmMedium || '', campaign: ev.utmCampaign || '',
          sourceLabel: ev.sourceLabel || '',
          personPhone: ev.personPhone ||
            (profile && profile.phone) || (user && syntheticPhone(user.email)) || '',
          personEmail: ev.personEmail || '',
          productName: ev.productName || '',
          deviceInfo: ev.deviceInfo || null, geo: ev.geo || null,
          action: ev.action || '', sessionStart: ev.sessionStart || '',
          pagesViewed: ev.pagesViewed || 0, referrer: ev.referrer || ''
        })
      };
      return sb.from('analytics_events').insert(row)
        .then(function () {}, function () {});
    },
    heartbeat: function (sessionId, page, extra) {
      if (!sb || !sessionId) return Promise.resolve();
      extra = extra || {};
      // insert-only: مفتاح فريد لكل نبضة، والداشبورد بيجمع الأحدث لكل زائر
      var row = {
        session_id: sessionId + ':' + Date.now().toString(36),
        visitor_id: extra.visitorId || sessionId,
        user_name: extra.personName ||
          (user ? ((profile && profile.name) || user.displayName || 'عميل مسجل') : 'زائر'),
        page: page || extra.page || '',
        page_name_ar: extra.pageTitle || '',
        device: extra.device || '',
        details: clean({
          personPhone: extra.personPhone || '', personEmail: extra.personEmail || '',
          deviceInfo: extra.deviceInfo || null, geo: extra.geo || null,
          action: extra.action || '', source: extra.source || '',
          sourceLabel: extra.sourceLabel || '', referrer: extra.referrer || '',
          utmMedium: extra.utmMedium || '', utmCampaign: extra.utmCampaign || '',
          sessionStart: extra.sessionStart || '', pagesViewed: extra.pagesViewed || 0,
          customerId: customerId || null
        })
      };
      return sb.from('presence_sessions').insert(row).then(function (res) {
        if (res.error) { // عمود details لسه ما اتنفذش في القاعدة: نبضة أساسية
          var basic = Object.assign({}, row); delete basic.details;
          return sb.from('presence_sessions').insert(basic);
        }
      }).then(function () {}, function () {});
    },
    watchMaintenance: function (fn) {
      if (!sb) { fn(false); return function () {}; }
      var alive = true;
      function load() {
        sb.from('store_settings').select('value').eq('key', 'maintenance').maybeSingle()
          .then(function (res) {
            if (alive) fn(Boolean(!res.error && res.data && res.data.value === true));
          }).catch(function () { if (alive) fn(false); });
      }
      load();
      var poll = setInterval(load, 30000);
      return function () { alive = false; clearInterval(poll); };
    },
    listReviews: function () {
      if (!sb) return Promise.resolve([]);
      return sb.from('reviews').select('*').eq('approved', true)
        .order('created_at', { ascending: false }).limit(12)
        .then(function (res) {
          if (res.error) return [];
          return (res.data || []).map(reviewFromRow);
        }).catch(function () { return []; });
    },
    logActivity: function (productId) {
      if (!sb || !user || !customerId) return Promise.resolve();
      var today = new Date().toISOString().slice(0, 10);
      var patch = {};
      var lastDay = '';
      try { lastDay = localStorage.getItem('mazij_lastvisit_day') || ''; } catch (e) {}
      if (lastDay !== today) {
        patch.last_visit = new Date().toISOString();
        try { localStorage.setItem('mazij_lastvisit_day', today); } catch (e) {}
      }
      if (productId) {
        var current = (profile && profile.viewedProducts) || [];
        if (current[0] !== productId) {
          var viewed = current.filter(function (x) { return x !== productId; });
          viewed.unshift(productId);
          patch.viewed_products = viewed.slice(0, 20);
          if (profile) profile.viewedProducts = patch.viewed_products;
        }
      }
      var devInfo = window.MazijAnalytics && MazijAnalytics.deviceInfo
        ? MazijAnalytics.deviceInfo() : null;
      if (devInfo) patch.device_info = devInfo;
      if (!Object.keys(patch).length) return Promise.resolve();
      return sb.from('customers').update(patch).eq('id', customerId)
        .then(function (res) {
          if (res.error && patch.device_info) { // العمود لسه ما اتنفذش
            delete patch.device_info;
            if (Object.keys(patch).length) {
              return sb.from('customers').update(patch).eq('id', customerId);
            }
          }
        }).then(function () {}, function () {});
    },
    // أدوات الداشبورد
    admin: {
      listAnalytics: function (limit) {
        return sb.from('analytics_events').select('*')
          .order('created_at', { ascending: false }).limit(limit || 200)
          .then(function (res) {
            throwIf(res.error);
            return (res.data || []).map(eventFromRow);
          });
      },
      watchAnalytics: function (fn) {
        var alive = true;
        function load() {
          api.admin.listAnalytics(500)
            .then(function (list) { if (alive) fn(list); })
            .catch(function () { if (alive) fn([]); });
        }
        load();
        var poll = setInterval(load, 30000);
        return function () { alive = false; clearInterval(poll); };
      },
      listReviews: function () {
        return sb.from('reviews').select('*')
          .order('created_at', { ascending: false })
          .then(function (res) {
            throwIf(res.error);
            return (res.data || []).map(reviewFromRow);
          });
      },
      saveReview: function (r) {
        r = Object.assign({}, r, {
          name: MazijSecurity.cap(r.name, MazijSecurity.limits.reviewName),
          text: MazijSecurity.cap(r.text, MazijSecurity.limits.reviewText),
          stars: Math.max(1, Math.min(5, num(r.stars) || 5))
        });
        var id = r.id || ('rev-' + MazijSecurity.randomId().slice(0, 18));
        function upsert(imagePath) {
          var row = {
            id: id, approved: r.approved !== false,
            text: r.text || '', customer_name: r.name || '',
            image_path: imagePath
          };
          // stars مش عمود في المخطط الحالي؛ لو اتضاف (schema-additions)
          // هيتحفظ، ولو مش موجود إعادة المحاولة من غيره
          var withStars = Object.assign({}, row, { stars: r.stars || 5 });
          return sb.from('reviews').upsert(withStars).then(function (res) {
            if (res.error && /stars/.test(res.error.message || '')) {
              return sb.from('reviews').upsert(row)
                .then(function (res2) { throwIf(res2.error); });
            }
            throwIf(res.error);
          });
        }
        if (r.image && /^data:/.test(r.image)) {
          if (r.image.length > 4000000 ||
              !/^data:image\/(jpeg|png);base64,/.test(r.image)) {
            return Promise.reject(new Error('bad-review-image'));
          }
          var parts = r.image.split(',');
          var bin = atob(parts[1] || '');
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          if (!(bytes[0] === 0xFF && bytes[1] === 0xD8) &&
              !(bytes[0] === 0x89 && bytes[1] === 0x50)) {
            return Promise.reject(new Error('bad-review-image'));
          }
          var path = 'rev-' + MazijSecurity.randomId() + '.jpg';
          return sb.storage.from('review-images')
            .upload(path, new Blob([bytes], { type: 'image/jpeg' }),
              { contentType: 'image/jpeg', upsert: true })
            .then(function (res) {
              throwIf(res.error);
              return upsert(path);
            });
        }
        return upsert(r.image || null);
      },
      deleteReview: function (id) {
        return sb.from('reviews').delete().eq('id', id)
          .then(function (res) { throwIf(res.error); });
      },
      deleteActivity: function (id) {
        return sb.from('analytics_events').delete().eq('id', id)
          .then(function (res) { throwIf(res.error); });
      },
      clearActivity: function () {
        return sb.from('analytics_events').delete().gte('id', 0)
          .then(function (res) { throwIf(res.error); });
      },
      watchPresence: function (fn) {
        var alive = true;
        function load() {
          var since = new Date(Date.now() - 240000).toISOString();
          sb.from('presence_sessions').select('*')
            .gte('last_seen', since).order('last_seen', { ascending: false }).limit(300)
            .then(function (res) {
              if (!alive) return;
              if (res.error) { fn([]); return; }
              var byVisitor = {}, online = [];
              (res.data || []).forEach(function (r) {
                var key = r.visitor_id || String(r.session_id || '').split(':')[0];
                if (byVisitor[key]) return;
                byVisitor[key] = true;
                var d = r.details || {};
                online.push({
                  sessionId: r.session_id, visitorId: r.visitor_id,
                  personName: r.user_name || 'زائر', page: r.page || '',
                  pageTitle: r.page_name_ar || '', device: r.device || '',
                  personPhone: d.personPhone || '', personEmail: d.personEmail || '',
                  deviceInfo: d.deviceInfo || null, geo: d.geo || null,
                  action: d.action || '', source: d.source || '',
                  sourceLabel: d.sourceLabel || '', referrer: d.referrer || '',
                  sessionStart: d.sessionStart || '', pagesViewed: d.pagesViewed || 0,
                  uid: d.customerId || null,
                  lastSeen: r.last_seen, ts: new Date(r.last_seen).getTime()
                });
              });
              fn(online);
            }).catch(function () { if (alive) fn([]); });
        }
        load();
        var channel = sb.channel('mazij-presence')
          .on('postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'presence_sessions' }, load)
          .subscribe();
        var poll = setInterval(load, 60000);
        return function () {
          alive = false; clearInterval(poll);
          sb.removeChannel(channel);
        };
      },
      listOrders: function (limit) {
        return sb.from('orders').select('*')
          .order('created_at', { ascending: false }).limit(limit || 500)
          .then(function (res) {
            throwIf(res.error);
            var orders = (res.data || []).map(orderFromRow);
            var proofPaths = orders
              .filter(function (o) { return o.proofPath && !/^(https?:|data:)/.test(o.proofPath); })
              .map(function (o) { return o.proofPath; });
            orders.forEach(function (o) {
              if (/^(https:|data:)/.test(o.proofPath)) o.proof = MazijSecurity.safeImageUrl(o.proofPath);
            });
            if (!proofPaths.length) return orders;
            // إثباتات الديبوزيت في bucket خاص: روابط موقعة مؤقتة للداشبورد
            return sb.storage.from('order-proofs')
              .createSignedUrls(proofPaths, 3600)
              .then(function (signed) {
                var byPath = {};
                (signed.data || []).forEach(function (s) {
                  if (s.signedUrl) byPath[s.path] = s.signedUrl;
                });
                orders.forEach(function (o) {
                  if (byPath[o.proofPath]) o.proof = byPath[o.proofPath];
                });
                return orders;
              }).catch(function () { return orders; });
          });
      },
      watchOrders: function (fn) {
        var alive = true;
        function load() {
          api.admin.listOrders(100)
            .then(function (list) { if (alive) fn(list); })
            .catch(function () {});
        }
        load();
        var channel = sb.channel('mazij-admin-orders')
          .on('postgres_changes',
            { event: '*', schema: 'public', table: 'orders' }, load)
          .subscribe();
        var poll = setInterval(load, 60000);
        return function () {
          alive = false; clearInterval(poll);
          sb.removeChannel(channel);
        };
      },
      deleteOrder: function (order) {
        // RPC بيرجع المخزون واستخدام الكوبون ويمسح الإشعارات في عملية واحدة
        return sb.rpc('admin_delete_order', { p_order_id: order.id })
          .then(function (res) { throwIf(res.error); });
      },
      markOrderSeen: function (order) {
        return sb.from('orders').update({ seen: true }).eq('id', order.id)
          .then(function (res) { throwIf(res.error); });
      },
      setOrderStatus: function (order, status) {
        // RPC بيحدث الحالة ويبعت إشعار العميل. ملحوظة: إلغاء الطلب هنا
        // مش بيرجع المخزون (زي السلوك القديم كان بيرجعه عند الإلغاء) —
        // استرجاع المخزون بيحصل عند حذف الطلب من admin_delete_order.
        return sb.rpc('admin_set_order_status', {
          p_order_id: order.id, p_status: status
        }).then(function (res) { throwIf(res.error); });
      },
      saveProduct: function (p) {
        return sb.from('products').upsert(productToRow(p))
          .then(function (res) { throwIf(res.error); });
      },
      deleteProduct: function (id) {
        return sb.from('products').delete().eq('id', id)
          .then(function (res) { throwIf(res.error); });
      },
      listCoupons: function () {
        return sb.from('coupons').select('*').order('created_at', { ascending: false })
          .then(function (res) {
            throwIf(res.error);
            return (res.data || []).map(couponFromRow);
          });
      },
      saveCoupon: function (c) {
        var code = MazijSecurity.cap(String(c.code || '').trim().toUpperCase(),
          MazijSecurity.limits.coupon);
        if (!/^[A-Z0-9_-]+$/.test(code)) {
          return Promise.reject(new Error('bad-coupon-code'));
        }
        var row = {
          code: code,
          type: c.type === 'fixed' ? 'fixed' : 'percent',
          value: c.type === 'fixed' ? Math.max(0, num(c.value))
            : Math.max(0, Math.min(100, num(c.value))),
          active: c.active !== false,
          expires_at: c.expiresAt || null,
          min_order: c.minOrder ? num(c.minOrder) : null,
          usage_limit: c.usageLimit != null ? num(c.usageLimit) : null,
          used_count: num(c.usedCount)
        };
        return sb.from('coupons').upsert(row)
          .then(function (res) { throwIf(res.error); });
      },
      deleteCoupon: function (code) {
        return sb.from('coupons').delete().eq('code', code)
          .then(function (res) { throwIf(res.error); });
      },
      listCustomers: function () {
        return sb.from('customers').select('*')
          .order('created_at', { ascending: false })
          .then(function (res) {
            throwIf(res.error);
            return (res.data || []).map(function (r) {
              return customerFromRow(r, [], []);
            });
          });
      },
      deleteCustomer: function (uid) {
        return sb.from('customers').update({ deleted: true }).eq('id', uid)
          .then(function (res) { throwIf(res.error); });
      },
      setCustomerDeleted: function (uid, deleted) {
        return sb.from('customers').update({ deleted: Boolean(deleted) }).eq('id', uid)
          .then(function (res) { throwIf(res.error); });
      },
      updateCustomer: function (uid, patch) {
        var row = {};
        if (patch.name != null) row.name = MazijSecurity.cap(patch.name, MazijSecurity.limits.name);
        if (patch.email != null) row.email = MazijSecurity.cap(patch.email, MazijSecurity.limits.email) || null;
        if (patch.phone != null) row.phone = MazijSecurity.cap(patch.phone, MazijSecurity.limits.phone) || null;
        return sb.from('customers').update(row).eq('id', uid)
          .then(function (res) { throwIf(res.error); });
      },
      customerDetails: function (uid) {
        return Promise.all([
          sb.from('customer_addresses').select('*').eq('customer_id', uid),
          sb.from('customer_favorites').select('product_id').eq('customer_id', uid)
        ]).then(function (res) {
          throwIf(res[0].error); throwIf(res[1].error);
          return {
            addresses: (res[0].data || []).map(function (a) {
              return { governorate: a.city || '', address: a.address || '',
                label: a.label || '', name: a.name || '', phone: a.phone || '' };
            }),
            favorites: (res[1].data || []).map(function (f) { return f.product_id; })
          };
        });
      },
      setCustomerOffer: function (uid, discountPercent, offerNote) {
        return sb.from('customers').update({
          discount_percent: Math.max(0, Math.min(90, num(discountPercent))),
          offer_note: MazijSecurity.cap(offerNote, 300)
        }).eq('id', uid).then(function (res) { throwIf(res.error); });
      },
      saveSettings: function (s) {
        var rows = Object.keys(s || {})
          .filter(function (k) { return /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(k); })
          .map(function (k) {
            var v = s[k];
            if (typeof v === 'string') {
              v = MazijSecurity.cap(v, 2000);
              if (/Url$/.test(k) && v) v = MazijSecurity.safeHttpsUrl(v);
            }
            return { key: k, value: v };
          });
        if (!rows.length) return Promise.resolve();
        return sb.from('store_settings').upsert(rows)
          .then(function (res) { throwIf(res.error); });
      },
      getAdmins: function () { return refreshAdmins(); },
      // حفظ قائمة الأدمنز كاملة (حذف الغائب وإضافة الجديد).
      // الأدمن الرئيسي بس، وRLS بتشترط is_admin() للحساب الحالي.
      saveAdmins: function (list) {
        if (!api.isMainAdmin()) return Promise.reject(new Error('main-admin-only'));
        var cleanList = cleanAdmins(list);
        var desired = {};
        cleanList.adminEmails.forEach(function (e) { desired[e] = { email: e, phone: null }; });
        cleanList.adminPhones.forEach(function (ph) {
          var email = ph + '@customers.mazij-store.app';
          desired[email] = { email: email, phone: ph };
        });
        return sb.from('admins').select('email,phone').then(function (res) {
          throwIf(res.error);
          var existing = {};
          (res.data || []).forEach(function (r) { existing[normEmail(r.email)] = r; });
          var jobs = [];
          Object.keys(existing).forEach(function (email) {
            if (email !== mainAdminEmail() && !desired[email]) {
              jobs.push(sb.from('admins').delete().eq('email', email));
            }
          });
          Object.keys(desired).forEach(function (email) {
            if (!existing[email]) {
              jobs.push(sb.from('admins').insert(
                Object.assign({ role: 'admin' }, desired[email])));
            }
          });
          return Promise.all(jobs);
        }).then(function (results) {
          (results || []).forEach(function (r) { if (r) throwIf(r.error); });
          admins = cleanList;
          emit();
          return admins;
        });
      },
      seedProducts: function (products, sections, settings) {
        var rows = products.map(productToRow);
        var chunks = [];
        for (var i = 0; i < rows.length; i += 100) chunks.push(rows.slice(i, i + 100));
        var chain = Promise.resolve();
        chunks.forEach(function (chunk) {
          chain = chain.then(function () {
            return sb.from('products').upsert(chunk)
              .then(function (res) { throwIf(res.error); });
          });
        });
        return chain.then(function () {
          return api.admin.saveSettings(
            Object.assign({}, settings, { sections: sections }));
        });
      }
    }
  };
  window.MazijCloud = api;

  if (!configured) { resolveReady(null); resolveProducts(false); return; }

  import(SDK).then(function (mod) {
    sb = mod.createClient(cfg.url, cfg.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

    // مزامنة المنتجات والإعدادات من الداتا بيز (مع كاش محلي).
    // للزائر نزامن مرة كل ساعة ونعتمد الكاش المحلي بينهما زي إصلاح الحصة،
    // والداشبورد دايمًا بيقرأ طازج. لو الجداول لسه فاضية/مش موجودة الموقع
    // بيكمل بكتالوج seed المحلي من غير ما يقع.
    var isAdminPage = /admin\.html/.test(location.pathname);
    var lastSync = 0;
    try { lastSync = Number(localStorage.getItem('mazij_products_sync_at') || 0); } catch (e) {}
    var syncFresh = !isAdminPage && lastSync && (Date.now() - lastSync < 3600 * 1000);
    if (syncFresh) {
      // الإعدادات (العرض/الشحن) تتجاب طازجة كل مرة عشان تغيير
      // الداشبورد يظهر فورًا، والمنتجات من الكاش زي ما هي.
      sb.from('store_settings').select('key,value').then(function (res) {
        if (!res.error && res.data && res.data.length) {
          var settings = {};
          res.data.forEach(function (r) { settings[r.key] = r.value; });
          if (settings.sections) MazijStore.saveSections(settings.sections);
          var copy = Object.assign({}, settings);
          delete copy.sections; delete copy.maintenance;
          MazijStore.saveSettings(Object.assign({}, MazijStore.getSettings(), copy));
          document.dispatchEvent(new CustomEvent('mazij:settings'));
        }
      }).catch(function () {});
      resolveProducts(true);
    } else {
      Promise.all([
        sb.from('products').select('*').order('sort', { ascending: true }),
        sb.from('store_settings').select('key,value')
      ]).then(function (res) {
        if (!res[0].error && res[0].data && res[0].data.length) {
          var products = res[0].data.map(productFromRow);
          var seedNotes = {};
          ((window.MAZIJ_SEED || {}).products || []).forEach(function (sp) {
            if (sp.notes) seedNotes[sp.id] = sp.notes;
          });
          products.forEach(function (p) {
            if (seedNotes[p.id]) p.notes = seedNotes[p.id];
            // أسعار الأحجام لو لسه ما اترحلتش لsize_prices ناخدها من الكتالوج
            if (!p.prices) {
              var seed = ((window.MAZIJ_SEED || {}).products || [])
                .find(function (sp) { return sp.id === p.id; });
              if (seed && seed.prices) p.prices = seed.prices;
            }
          });
          MazijStore.saveProducts(products);
        }
        if (!res[1].error && res[1].data && res[1].data.length) {
          var settings = {};
          res[1].data.forEach(function (r) { settings[r.key] = r.value; });
          if (settings.sections) MazijStore.saveSections(settings.sections);
          var copy = Object.assign({}, settings);
          delete copy.sections; delete copy.maintenance;
          MazijStore.saveSettings(Object.assign({}, MazijStore.getSettings(), copy));
        }
        document.dispatchEvent(new CustomEvent('mazij:settings'));
        try { localStorage.setItem('mazij_products_sync_at', String(Date.now())); } catch (e) {}
        resolveProducts(true);
      }).catch(function () { resolveProducts(false); });
      setTimeout(function () { resolveProducts(false); }, 3500);
    }

    function forceDeletedSignOut() {
      try { localStorage.setItem('mazij_account_deleted_v1', '1'); } catch (e) {}
      profile = null; customerId = null;
      sb.auth.signOut().then(function () {
        document.dispatchEvent(new CustomEvent('mazij:account-deleted'));
      }).catch(function () {});
    }
    function claimPendingOrders() {
      var pending = pendingOrders();
      if (!pending.length || !customerId) return;
      Promise.all(pending.map(function (po) {
        // ربط طلب ضيف بالحساب محتاج RPC claim_guest_order (schema-additions)
        return sb.rpc('claim_guest_order', {
          p_order_id: po.id, p_phone: po.phone || ''
        }).then(function (res) { return res.error ? po : null; })
          .catch(function () { return po; });
      })).then(function (left) {
        pendingSave(left.filter(Boolean));
        document.dispatchEvent(new CustomEvent('mazij:orders-claimed'));
      });
    }
    function handleUser(authUser) {
      user = mapUser(authUser);
      if (!authUser) {
        profile = null; customerId = null;
        admins = cleanAdmins(null); adminFlag = false;
        authSettled = true;
        emit(); resolveReady(null);
        return;
      }
      // بيانات الحساب وزر الخروج يظهروا فورًا من جلسة الدخول نفسها،
      // حتى لو تحميل صف العميل اتأخر أو فشل — مش هنسيب العميل قدام
      // صفحة فاضية وهو مسجل دخوله.
      if (!profile || profile.authUid !== authUser.id) {
        var synth0 = syntheticPhone(user.email);
        profile = {
          uid: null, authUid: authUser.id, firebaseUid: null,
          name: user.displayName || '', email: synth0 ? '' : (user.email || ''),
          phone: synth0 || '', discountPercent: 0, offerNote: '',
          deleted: false, lastVisit: null, viewedProducts: [],
          createdAt: '', addresses: [], favorites: favLocal(), loading: true
        };
        customerId = null;
      }
      authSettled = true;
      emit();
      var adminsReady = refreshAdmins().then(function () { watchAdmins(); });
      // مطالبة بصف العميل المرحّل (بنفس الإيميل/الموبايل) لو الـRPC موجود،
      // وبعدها قراءة الصف المرتبط بالحساب أو إنشاء صف جديد
      sb.rpc('claim_customer').then(function () {}, function () {})
        .then(function () {
          return sb.from('customers').select('*')
            .eq('auth_user_id', authUser.id).maybeSingle();
        })
        .then(function (res) {
          if (res.error) throw res.error;
          if (res.data) return res.data;
          var synthetic = syntheticPhone(user.email);
          var row = {
            auth_user_id: authUser.id,
            name: user.displayName || '',
            email: synthetic ? null : (user.email || null),
            phone: synthetic || null
          };
          return sb.from('customers').insert(row).select('*').single()
            .then(function (ins) {
              if (ins.error) throw ins.error;
              return ins.data;
            });
        })
        .then(function (row) {
          if (row.deleted) {
            forceDeletedSignOut();
            authSettled = true;
            resolveReady(null);
            return null;
          }
          customerId = row.id;
          return loadProfileExtras(row.id).then(function (extras) {
            var merged = Array.from(new Set(
              [].concat(extras.favorites || [], favLocal())));
            profile = customerFromRow(row, extras.addresses, merged);
            favSave(merged);
            if (merged.length !== (extras.favorites || []).length) {
              saveFavoritesRemote(merged);
            }
            claimPendingOrders();
            return adminsReady;
          });
        })
        .then(function () {
          authSettled = true;
          emit(); resolveReady(user);
        })
        .catch(function () {
          // فشل تحميل البروفايل ما يوقفش الموقع ولا يخفي بيانات الحساب:
          // الدخول نفسه تم، والبيانات الأساسية ظاهرة وزر الخروج موجود،
          // وبنعيد المحاولة مرة بعد ثانيتين.
          if (profile) profile.loading = false;
          authSettled = true;
          adminsReady.then(function () { emit(); resolveReady(user); });
          setTimeout(function () {
            if (user && user.uid === authUser.id && !customerId) handleUser(authUser);
          }, 2500);
        });
    }
    sb.auth.getSession().then(function (res) {
      handleUser(res.data && res.data.session ? res.data.session.user : null);
    }).catch(function () { handleUser(null); });
    sb.auth.onAuthStateChange(function (event, session) {
      if (event === 'INITIAL_SESSION') return; // getSession غطاها
      handleUser(session ? session.user : null);
    });
  }).catch(function () { resolveReady(null); resolveProducts(false); });
})();
