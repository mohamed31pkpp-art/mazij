// ربط متجر مَزيج بـFirebase: تسجيل دخول جوجل، منتجات، طلبات، كوبونات، مفضلة.
// بدون إعدادات Firebase في config.js يعمل الموقع محليًا كما هو.
(function () {
  'use strict';
  var cfg = (window.MAZIJ_CONFIG || {}).firebase || {};
  var configured = Boolean(cfg.apiKey && cfg.projectId);
  var SDK = 'https://www.gstatic.com/firebasejs/11.0.2/';
  var app = null, auth = null, db = null, F = null;
  var user = null, profile = null;
  var listeners = [];
  var resolveReady, resolveProducts;
  var ready = new Promise(function (r) { resolveReady = r; });
  var productsReady = new Promise(function (r) { resolveProducts = r; });

  function emit() { listeners.forEach(function (fn) { try { fn(user, profile); } catch (e) {} }); }
  function favLocal() {
    try { return JSON.parse(localStorage.getItem('mazij_favorites_v1') || '[]'); }
    catch (e) { return []; }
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
  function pendingOrders() {
    try { return JSON.parse(localStorage.getItem('mazij_pending_orders_v1') || '[]'); }
    catch (e) { return []; }
  }
  function pendingSave(list) {
    try { localStorage.setItem('mazij_pending_orders_v1', JSON.stringify(list)); } catch (e) {}
  }
  function favSave(ids) {
    try { localStorage.setItem('mazij_favorites_v1', JSON.stringify(ids)); } catch (e) {}
  }
  // حماية حصة Firestore المجانية: لو ظهر خطأ حصة، نوقف كل الكتابات الجانبية
  // (نشاط/حضور/آخر زيارة) 6 ساعات عشان الحصة تفضل للطلبات بس.
  function sideWritesOff() {
    try { return Date.now() < Number(localStorage.getItem('mazij_quota_off_until') || 0); }
    catch (e) { return false; }
  }
  function noteSideError(err) {
    var m = String((err && (err.code || err.message)) || '');
    if (/resource-exhausted|quota/i.test(m)) {
      try { localStorage.setItem('mazij_quota_off_until', String(Date.now() + 6 * 3600 * 1000)); } catch (e) {}
    }
  }

  // الأدمنز: الأدمن الرئيسي ثابت في config.js (adminEmail) ومايتشالش،
  // وباقي الأدمنز في Firestore settings/admins ويديرهم الرئيسي بس.
  var admins = { adminEmails: [], adminPhones: [], adminPhoneEmails: [], adminUids: [] };
  var adminsWatch = null;
  function mainAdminEmail() {
    return String((window.MAZIJ_CONFIG || {}).adminEmail || '').trim().toLowerCase();
  }
  function normEmail(v) { return String(v || '').trim().toLowerCase(); }
  function normPhone(v) {
    var d = String(v || '').replace(/[^0-9]/g, '');
    if (d.length === 12 && d.indexOf('20') === 0) d = '0' + d.slice(2);
    return d;
  }
  function phoneHash(orderId, phone) {
    var str = String(orderId) + ':' + String(phone || '').replace(/[^0-9]/g, '');
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < str.length; i++) {
      h1 = Math.imul(h1 ^ str.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 + str.charCodeAt(i), 0x85ebca6b) >>> 0;
    }
    return h1.toString(16) + '-' + h2.toString(16);
  }

  // إشعار واحد لكل طلب: معرف المستند = رقم الطلب، يتحدث مع الحالة ويختفي عند الإنهاء/الحذف
  var DONE_STATUSES = ['تم التسليم', 'ملغي'];
  function notifDoc(uid, orderId) { return F.doc(db, 'users', uid, 'notifications', String(orderId)); }
  function notifText(orderId, status) {
    if (!status || status === 'جديد') return 'تم تسجيل طلبك ' + orderId + ' بنجاح، وهنأكده معاك بالتليفون.';
    return 'حالة طلبك ' + orderId + ' بقت: ' + status;
  }
  function orderNotifs(uid, orderId) {
    var q = F.query(F.collection(db, 'users', uid, 'notifications'), F.where('orderId', '==', orderId));
    return F.getDocs(q).then(function (snap) {
      var list = []; snap.forEach(function (d) { list.push(d.id); }); return list;
    }).catch(function () { return []; });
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
      // نسخة الإيميلات الداخلية من الأرقام عشان قواعد Firestore تقارن مباشرة
      adminPhoneEmails: phones.map(function (ph) { return ph + '@customers.mazij-store.app'; }),
      adminUids: list(data.adminUids, function (x) { return String(x || '').trim(); })
    };
  }
  function refreshAdmins() {
    if (!db || !user) { admins = cleanAdmins(null); return Promise.resolve(admins); }
    return F.getDoc(F.doc(db, 'settings', 'admins')).then(function (snap) {
      admins = cleanAdmins(snap.exists() ? snap.data() : null);
      return admins;
    }).catch(function () { return admins; });
  }
  function watchAdmins() {
    if (!db || !user || adminsWatch) return;
    // تحديث حي: إضافة/إزالة أدمن تنعكس على البوابة دون إعادة تحميل
    adminsWatch = F.onSnapshot(F.doc(db, 'settings', 'admins'), function (snap) {
      admins = cleanAdmins(snap.exists() ? snap.data() : null);
      emit();
    }, function () { adminsWatch = null; });
  }

  var api = {
    configured: configured,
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
      if (api.isMainAdmin()) return true;
      var email = normEmail(user.email);
      var phone = syntheticPhone(email);
      return admins.adminUids.indexOf(user.uid) !== -1
        || (email && admins.adminEmails.indexOf(email) !== -1)
        || (email && admins.adminPhoneEmails.indexOf(email) !== -1)
        || (phone && admins.adminPhones.indexOf(phone) !== -1);
    },
    admins: function () { return cleanAdmins(admins); },
    mainAdminEmail: mainAdminEmail,
    normPhone: normPhone,
    syntheticPhone: syntheticPhone,
    onAuth: function (fn) { listeners.push(fn); if (auth) fn(user, profile); },
    signIn: function () {
      if (!auth) return Promise.reject(new Error('not-configured'));
      var provider = new F.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return F.signInWithPopup(auth, provider);
    },
    signOut: function () { return auth ? F.signOut(auth) : Promise.resolve(); },
    signInFacebook: function () {
      if (!auth) return Promise.reject(new Error('not-configured'));
      var provider = new F.FacebookAuthProvider();
      provider.addScope('email');
      return F.signInWithPopup(auth, provider);
    },
    // دخول برقم الموبايل وكلمة سر دون رسائل تأكيد (حساب داخلي مربوط بالرقم)
    phoneEmail: function (phone) { return phone + '@customers.mazij-store.app'; },
    registerPhone: function (name, phone, password) {
      if (!auth) return Promise.reject(new Error('not-configured'));
      return F.createUserWithEmailAndPassword(auth, api.phoneEmail(phone), password)
        .then(function (cred) {
          return F.updateProfile(cred.user, { displayName: name }).then(function () { return cred; });
        });
    },
    signInPhone: function (phone, password) {
      if (!auth) return Promise.reject(new Error('not-configured'));
      return F.signInWithEmailAndPassword(auth, api.phoneEmail(phone), password);
    },
    registerEmail: function (name, email, password) {
      if (!auth) return Promise.reject(new Error('not-configured'));
      return F.createUserWithEmailAndPassword(auth, email, password)
        .then(function (cred) {
          return F.updateProfile(cred.user, { displayName: name }).then(function () { return cred; });
        });
    },
    signInEmail: function (email, password) {
      if (!auth) return Promise.reject(new Error('not-configured'));
      return F.signInWithEmailAndPassword(auth, email, password);
    },
    // دخول الإدارة برقم الموبايل/الإيميل وكلمة سر (نفس حسابات العملاء الداخلية؛
    // الصلاحية نفسها من قائمة الأدمنز، مش من مجرد وجود الحساب)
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
      if (!user || !db) return Promise.reject(new Error('not-signed-in'));
      return orderNotifs(user.uid, order.id).then(function (ids) {
        var batch = F.writeBatch(db);
        batch.delete(F.doc(db, 'orders', order.docId || order.id));
        batch.delete(notifDoc(user.uid, order.id));
        ids.forEach(function (id) { batch.delete(F.doc(db, 'users', user.uid, 'notifications', id)); });
        if (order.status !== 'ملغي' && order.stockItems) {
          Object.keys(order.stockItems).forEach(function (pid) {
            batch.update(F.doc(db, 'products', pid),
              { stock: F.increment(order.stockItems[pid]), available: true });
          });
        }
        return batch.commit();
      });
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
      if (user && db && !(profile && profile.deleted)) {
        F.setDoc(F.doc(db, 'users', user.uid), { favorites: ids }, { merge: true })
          .catch(function () {});
      }
      document.dispatchEvent(new CustomEvent('mazij:favorites', { detail: ids }));
      return i === -1;
    },
    saveProfile: function (patch) {
      if (!user || !db || (profile && profile.deleted)) return Promise.reject(new Error('not-signed-in'));
      profile = Object.assign({}, profile, patch);
      return F.setDoc(F.doc(db, 'users', user.uid), patch, { merge: true });
    },
    myOrders: function () {
      if (!user || !db) return Promise.resolve([]);
      var q = F.query(F.collection(db, 'orders'),
        F.where('customerUid', '==', user.uid));
      return F.getDocs(q).then(function (snap) {
        var list = [];
        snap.forEach(function (d) { list.push(Object.assign({ docId: d.id }, d.data())); });
        list.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
        return list;
      });
    },
    watchMyOrders: function (fn) {
      if (!user || !db) { fn([]); return function () {}; }
      var q = F.query(F.collection(db, 'orders'), F.where('customerUid', '==', user.uid));
      return F.onSnapshot(q, function (snap) {
        var list = [];
        snap.forEach(function (d) { list.push(Object.assign({ docId: d.id }, d.data())); });
        list.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
        fn(list);
      }, function () { fn([]); });
    },
    trackOrder: function (orderId, phone) {
      if (!db) return Promise.reject(new Error('not-configured'));
      return F.getDoc(F.doc(db, 'tracking', String(orderId || '').trim().toUpperCase())).then(function (snap) {
        if (!snap.exists()) throw new Error('رقم الطلب مش موجود، راجعه وحاول تاني');
        var d = snap.data();
        if (d.phoneHash !== phoneHash(d.id, phone)) throw new Error('رقم الموبايل مش مطابق لرقم الطلب');
        return d;
      });
    },
    watchNotifications: function (fn) {
      if (!user || !db) { fn([]); return function () {}; }
      var q = F.query(F.collection(db, 'users', user.uid, 'notifications'),
        F.orderBy('createdAt', 'desc'), F.limit(60));
      return F.onSnapshot(q, function (snap) {
        var raw = [];
        snap.forEach(function (d) { raw.push(Object.assign({ id: d.id }, d.data())); });
        // إشعار واحد لكل طلب: نحتفظ بالأحدث ونحذف المكرر والمنتهي (تسليم/إلغاء)
        var seen = {}, list = [], junk = [];
        raw.forEach(function (n) {
          var done = DONE_STATUSES.indexOf(n.status) !== -1 ||
            DONE_STATUSES.some(function (st) { return (n.text || '').indexOf(st) !== -1; });
          if (done) { junk.push(n.id); return; }
          if (n.orderId) {
            if (seen[n.orderId]) { junk.push(n.id); return; }
            seen[n.orderId] = true;
          }
          list.push(n);
        });
        if (junk.length) {
          var batch = F.writeBatch(db);
          junk.forEach(function (id) { batch.delete(F.doc(db, 'users', user.uid, 'notifications', id)); });
          batch.commit().catch(function () {});
        }
        fn(list);
      }, function () { fn([]); });
    },
    // حذف إشعارات طلبات اتحذفت أو انتهت (تُستدعى من صفحة الحساب بعد وصول الطلبات)
    cleanupNotifications: function (notifs, orders) {
      if (!user || !db || !orders) return Promise.resolve();
      var live = {};
      orders.forEach(function (o) {
        if (DONE_STATUSES.indexOf(o.status) === -1) live[o.id] = true;
      });
      var junk = (notifs || []).filter(function (n) { return n.orderId && !live[n.orderId]; });
      if (!junk.length) return Promise.resolve();
      var batch = F.writeBatch(db);
      junk.forEach(function (n) { batch.delete(F.doc(db, 'users', user.uid, 'notifications', n.id)); });
      return batch.commit().catch(function () {});
    },
    markNotificationsRead: function (list) {
      if (!user || !db) return Promise.resolve();
      var jobs = (list || []).filter(function (n) { return !n.read; }).map(function (n) {
        return F.updateDoc(F.doc(db, 'users', user.uid, 'notifications', n.id), { read: true }).catch(function () {});
      });
      return Promise.all(jobs);
    },
    checkCoupon: function (code, subtotal) {
      if (!db) return Promise.reject(new Error('not-configured'));
      code = String(code || '').trim().toUpperCase();
      if (!code) return Promise.reject(new Error('empty'));
      return F.getDoc(F.doc(db, 'coupons', code)).then(function (snap) {
        if (!snap.exists()) throw new Error('الكوبون غير موجود');
        var c = snap.data();
        if (!c.active) throw new Error('الكوبون غير مفعّل');
        if (c.expiresAt && new Date(c.expiresAt) < new Date()) throw new Error('الكوبون انتهت صلاحيته');
        if (c.minOrder && subtotal < c.minOrder) {
          throw new Error('الكوبون يعمل على طلبات فوق ' + c.minOrder + ' جنيه');
        }
        if (c.usageLimit && (c.usedCount || 0) >= c.usageLimit) throw new Error('الكوبون استُخدم بالكامل');
        var discount = c.type === 'percent'
          ? Math.round(subtotal * c.value / 100)
          : Math.min(c.value, subtotal);
        return { code: code, type: c.type, value: c.value, discount: discount };
      });
    },
    // إنشاء طلب في الداتا بيز مع خصم المخزون وعدّاد الكوبون في عملية واحدة
    placeOrder: function (order) {
      if (!db) return Promise.reject(new Error('not-configured'));
      order.customerUid = user ? user.uid : null;
      order.customerEmail = user ? user.email : '';
      var byProduct = {};
      order.items.forEach(function (c) {
        var pid = c.productId || c.id;
        byProduct[pid] = (byProduct[pid] || 0) + c.qty;
      });
      var pids = Object.keys(byProduct);
      return F.runTransaction(db, function (tx) {
        var reads = pids.map(function (pid) {
          return tx.get(F.doc(db, 'products', pid));
        });
        var couponRead = order.coupon
          ? tx.get(F.doc(db, 'coupons', order.coupon.code))
          : Promise.resolve(null);
        return Promise.all(reads.concat([couponRead])).then(function (snaps) {
          snaps.slice(0, pids.length).forEach(function (snap, i) {
            if (!snap.exists()) return;
            var stock = snap.data().stock;
            if (stock != null && stock < byProduct[pids[i]]) {
              throw new Error('الكمية المتوفرة من «' + snap.data().name + '» لا تكفي');
            }
          });
          order.stockItems = {};
          snaps.slice(0, pids.length).forEach(function (snap, i) {
            var stock = snap.exists() ? snap.data().stock : null;
            if (stock != null) {
              var left = stock - byProduct[pids[i]];
              order.stockItems[pids[i]] = byProduct[pids[i]];
              tx.update(F.doc(db, 'products', pids[i]),
                { stock: left, available: left > 0 });
            }
          });
          var couponSnap = snaps[snaps.length - 1];
          if (order.coupon && couponSnap && couponSnap.exists()) {
            tx.update(F.doc(db, 'coupons', order.coupon.code),
              { usedCount: (couponSnap.data().usedCount || 0) + 1 });
          }
          tx.set(F.doc(db, 'orders', order.id), Object.assign({}, order, {
            createdAtServer: F.serverTimestamp()
          }));
          tx.set(F.doc(db, 'tracking', order.id), {
            id: order.id, phoneHash: phoneHash(order.id, (order.customer || {}).phone),
            status: order.status, createdAt: order.createdAt,
            items: order.items.map(function (i) { return { name: i.name, variant: i.variant || '', qty: i.qty, price: i.price }; }),
            total: (order.totals.net || 0) + (order.totals.shipping || 0),
            deposit: order.totals.deposit || 0, remaining: order.totals.remaining || 0,
            deliveryMethod: (order.customer || {}).deliveryMethod || 'توصيل'
          });
        });
      }).catch(function (err) { noteSideError(err); throw err; }).then(function () {
        if (user) {
          var nowIso = new Date().toISOString();
          F.setDoc(notifDoc(user.uid, order.id), {
            type: 'order', orderId: order.id, status: order.status || 'جديد', read: false,
            text: notifText(order.id, order.status),
            createdAt: nowIso, updatedAt: nowIso
          }).catch(function () {});
        }
        if (!user) {
          var list = pendingOrders();
          list.push({ id: order.id, phone: (order.customer || {}).phone || '' });
          pendingSave(list.slice(-20));
        }
      });
    },
    // ---------- إحصائيات وحضور ----------
    trackEvent: function (ev) {
      if (!db || sideWritesOff()) return Promise.resolve();
      ev = clean(ev || {});
      ev.uid = user ? user.uid : null;
      if (user && !ev.personName) ev.personName = (profile && profile.name) || user.displayName || 'عميل مسجل';
      if (user && !ev.personPhone) ev.personPhone = (profile && profile.phone) || syntheticPhone(user.email) || '';
      ev.createdAt = new Date().toISOString();
      ev.day = ev.createdAt.slice(0, 10);
      return F.addDoc(F.collection(db, 'analytics'), ev).catch(noteSideError);
    },
    heartbeat: function (sessionId, page, extra) {
      if (!db || !sessionId || sideWritesOff()) return Promise.resolve();
      var doc = Object.assign({}, extra || {}, {
        page: page || '', uid: user ? user.uid : null,
        lastSeen: new Date().toISOString(), ts: Date.now()
      });
      if (user && !doc.personName) doc.personName = (profile && profile.name) || user.displayName || 'عميل مسجل';
      if (user && !doc.personPhone) doc.personPhone = (profile && profile.phone) || syntheticPhone(user.email) || '';
      return F.setDoc(F.doc(db, 'presence', sessionId), clean(doc), { merge: true }).catch(noteSideError);
    },
    watchMaintenance: function (fn) {
      if (!db) { fn(false); return function () {}; }
      return F.onSnapshot(F.doc(db, 'settings', 'store'), function (snap) {
        fn(Boolean(snap.exists() && snap.data().maintenance));
      }, function () { fn(false); });
    },
    listReviews: function () {
      if (!db) return Promise.resolve([]);
      return F.getDocs(F.collection(db, 'reviews')).then(function (snap) {
        var list = [];
        snap.forEach(function (d) { var v = d.data(); if (v.approved !== false) list.push(Object.assign({ id: d.id }, v)); });
        list.sort(function (a,b){ return String(b.createdAt||'').localeCompare(String(a.createdAt||'')); });
        return list.slice(0, 12);
      }).catch(function () { return []; });
    },
    logActivity: function (productId) {
      if (!db || !user || sideWritesOff()) return Promise.resolve();
      var today = new Date().toISOString().slice(0, 10);
      var patch = {};
      var lastDay = '';
      try { lastDay = localStorage.getItem('mazij_lastvisit_day') || ''; } catch (e) {}
      if (lastDay !== today) {
        patch.lastVisit = new Date().toISOString();
        try { localStorage.setItem('mazij_lastvisit_day', today); } catch (e) {}
      }
      if (productId) {
        var current = (profile && profile.viewedProducts) || [];
        if (current[0] !== productId) {
          var viewed = current.filter(function (x) { return x !== productId; });
          viewed.unshift(productId);
          patch.viewedProducts = viewed.slice(0, 20);
          if (profile) profile.viewedProducts = patch.viewedProducts;
        }
      }
      if (!Object.keys(patch).length) return Promise.resolve();
      return F.setDoc(F.doc(db, 'users', user.uid), patch, { merge: true }).catch(noteSideError);
    },
    // أدوات الداشبورد
    admin: {
      listAnalytics: function () {
        var q = F.query(F.collection(db, 'analytics'), F.orderBy('createdAt', 'desc'), F.limit(200));
        return F.getDocs(q).then(function (snap) {
          var list = [];
          snap.forEach(function (d) { list.push(Object.assign({ docId: d.id }, d.data())); });
          return list;
        });
      },
      watchAnalytics: function (fn) {
        var q = F.query(F.collection(db, 'analytics'), F.orderBy('createdAt', 'desc'), F.limit(500));
        return F.onSnapshot(q, function (snap) {
          var list = [];
          snap.forEach(function (d) { list.push(Object.assign({ docId: d.id }, d.data())); });
          fn(list);
        }, function () { fn([]); });
      },
      listReviews: function () {
        return F.getDocs(F.collection(db, 'reviews')).then(function (snap) {
          var list = [];
          snap.forEach(function (d) { list.push(Object.assign({ id: d.id }, d.data())); });
          list.sort(function (a,b){ return String(b.createdAt||'').localeCompare(String(a.createdAt||'')); });
          return list;
        });
      },
      saveReview: function (r) {
        var id = r.id || ('rev-' + Date.now().toString(36));
        var copy = Object.assign({}, r); delete copy.id;
        return F.setDoc(F.doc(db, 'reviews', id), clean(copy), { merge: true });
      },
      deleteReview: function (id) { return F.deleteDoc(F.doc(db, 'reviews', id)); },
      deleteActivity: function (id) { return F.deleteDoc(F.doc(db, 'analytics', id)); },
      clearActivity: function () {
        return F.getDocs(F.collection(db, 'analytics')).then(function (snap) {
          var jobs = [];
          snap.forEach(function (d) { jobs.push(F.deleteDoc(F.doc(db, 'analytics', d.id))); });
          return Promise.all(jobs);
        });
      },
      watchPresence: function (fn) {
        var q = F.query(F.collection(db, 'presence'), F.where('ts', '>', Date.now() - 240000));
        return F.onSnapshot(q, function (snap) {
          var now = Date.now(), online = [];
          snap.forEach(function (d) {
            var v = d.data();
            if (v.ts && now - v.ts < 240000) online.push(Object.assign({ sessionId: d.id }, v));
          });
          fn(online);
        }, function () { fn([]); });
      },
      listOrders: function () {
        var q = F.query(F.collection(db, 'orders'), F.orderBy('createdAt', 'desc'), F.limit(500));
        return F.getDocs(q).then(function (snap) {
          var list = [];
          snap.forEach(function (d) { list.push(Object.assign({ docId: d.id }, d.data())); });
          return list;
        });
      },
      watchOrders: function (fn) {
        var q = F.query(F.collection(db, 'orders'), F.orderBy('createdAt', 'desc'), F.limit(100));
        return F.onSnapshot(q, function (snap) {
          var list = [];
          snap.forEach(function (d) { list.push(Object.assign({ docId: d.id }, d.data())); });
          fn(list);
        });
      },
      deleteOrder: function (order) {
        var pre = order.customerUid ? orderNotifs(order.customerUid, order.id) : Promise.resolve([]);
        return pre.then(function (ids) {
          var batch = F.writeBatch(db);
          batch.delete(F.doc(db, 'orders', order.id));
          if (order.customerUid) {
            batch.delete(notifDoc(order.customerUid, order.id));
            ids.forEach(function (id) {
              batch.delete(F.doc(db, 'users', order.customerUid, 'notifications', id));
            });
          }
          return batch.commit();
        });
      },
      markOrderSeen: function (order) {
        return F.updateDoc(F.doc(db, 'orders', order.id), { seen: true });
      },
      setOrderStatus: function (order, status) {
        var pre = order.customerUid ? orderNotifs(order.customerUid, order.id) : Promise.resolve([]);
        return pre.then(function (oldIds) {
        var batch = F.writeBatch(db);
        batch.update(F.doc(db, 'orders', order.id), { status: status });
        batch.set(F.doc(db, 'tracking', order.id), {
          id: order.id,
          phoneHash: phoneHash(order.id, (order.customer || {}).phone),
          status: status, createdAt: order.createdAt || new Date().toISOString(),
          items: (order.items || []).map(function (i) { return { name: i.name, variant: i.variant || '', qty: i.qty, price: i.price }; }),
          total: ((order.totals || {}).net || 0) + ((order.totals || {}).shipping || 0),
          deposit: (order.totals || {}).deposit || 0,
          remaining: (order.totals || {}).remaining || 0,
          deliveryMethod: (order.customer || {}).deliveryMethod || 'توصيل',
          updatedAt: new Date().toISOString()
        }, { merge: true });
        if (order.customerUid) {
          // نفس إشعار الطلب يتحدث، والمكرر القديم يتحذف، والمنتهي يختفي
          oldIds.forEach(function (id) {
            if (id !== String(order.id)) {
              batch.delete(F.doc(db, 'users', order.customerUid, 'notifications', id));
            }
          });
          if (DONE_STATUSES.indexOf(status) !== -1) {
            batch.delete(notifDoc(order.customerUid, order.id));
          } else {
            var nowIso = new Date().toISOString();
            batch.set(notifDoc(order.customerUid, order.id), {
              type: 'order', orderId: order.id, status: status, read: false,
              text: notifText(order.id, status),
              createdAt: nowIso, updatedAt: nowIso
            });
          }
        }
        if (status === 'ملغي' && order.status !== 'ملغي') {
          var byProduct = order.stockItems || {};
          Object.keys(byProduct).forEach(function (pid) {
            batch.update(F.doc(db, 'products', pid),
              { stock: F.increment(byProduct[pid]), available: true });
          });
        }
        return batch.commit();
        });
      },
      saveProduct: function (p) {
        return F.setDoc(F.doc(db, 'products', p.id), p, { merge: true });
      },
      deleteProduct: function (id) { return F.deleteDoc(F.doc(db, 'products', id)); },
      listCoupons: function () {
        return F.getDocs(F.collection(db, 'coupons')).then(function (snap) {
          var list = [];
          snap.forEach(function (d) { list.push(Object.assign({ code: d.id }, d.data())); });
          return list;
        });
      },
      saveCoupon: function (c) {
        var code = c.code; delete c.code;
        return F.setDoc(F.doc(db, 'coupons', code), c, { merge: true });
      },
      deleteCoupon: function (code) { return F.deleteDoc(F.doc(db, 'coupons', code)); },
      listCustomers: function () {
        return F.getDocs(F.collection(db, 'users')).then(function (snap) {
          var list = [];
          snap.forEach(function (d) { if (!d.data().deleted) list.push(Object.assign({ uid: d.id }, d.data())); });
          list.sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
          return list;
        });
      },
      deleteCustomer: function (uid) {
        return F.setDoc(F.doc(db, 'users', uid),
          { deleted: true, deletedAt: new Date().toISOString() });
      },
      setCustomerOffer: function (uid, discountPercent, offerNote) {
        return F.setDoc(F.doc(db, 'users', uid),
          { discountPercent: discountPercent || 0, offerNote: offerNote || '' }, { merge: true });
      },
      saveSettings: function (s) {
        return F.setDoc(F.doc(db, 'settings', 'store'), s, { merge: true });
      },
      getAdmins: function () { return refreshAdmins(); },
      // حفظ قائمة الأدمنز كاملة (بدون merge عشان الإزالة تشتغل).
      // القواعد تسمح للأدمن الرئيسي بس؛ هنا كمان بنتحقق قبل الإرسال.
      saveAdmins: function (list) {
        if (!api.isMainAdmin()) return Promise.reject(new Error('main-admin-only'));
        var cleanList = cleanAdmins(list);
        return F.setDoc(F.doc(db, 'settings', 'admins'), Object.assign({}, cleanList, {
          updatedAt: new Date().toISOString(),
          updatedBy: normEmail(user.email)
        })).then(function () {
          admins = cleanList;
          emit();
          return admins;
        });
      },
      seedProducts: function (products, sections, settings) {
        var chunks = [];
        for (var i = 0; i < products.length; i += 100) chunks.push(products.slice(i, i + 100));
        var chain = Promise.resolve();
        chunks.forEach(function (chunk) {
          chain = chain.then(function () {
            var batch = F.writeBatch(db);
            chunk.forEach(function (p) {
              var copy = Object.assign({}, p);
              if (copy.stock === undefined) copy.stock = null;
              batch.set(F.doc(db, 'products', p.id), clean(copy), { merge: true });
            });
            return batch.commit();
          });
        });
        return chain.then(function () {
          return F.setDoc(F.doc(db, 'settings', 'store'),
            clean(Object.assign({}, settings, { sections: sections })), { merge: true });
        });
      }
    }
  };
  window.MazijCloud = api;

  if (!configured) { resolveReady(null); resolveProducts(false); return; }

  Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js')
  ]).then(function (mods) {
    F = Object.assign({}, mods[0], mods[1], mods[2]);
    app = F.initializeApp(cfg);
    auth = F.getAuth(app);
    // حفظ تسجيل الدخول على الجهاز (العميل والإدارة) دون إعادة دخول كل مرة
    F.setPersistence(auth, F.browserLocalPersistence).catch(function () {});
    db = F.getFirestore(app);

    // مزامنة المنتجات والإعدادات من الداتا بيز (مع كاش محلي)
    // حماية الحصة: قراءة كل المنتجات (~198 مستند) في كل فتح صفحة كانت
    // بتاكل حصة القراءة اليومية؛ للزائر نزامن مرة كل ساعة ونعتمد الكاش
    // المحلي بينهما، والداشبورد دايمًا بيقرأ طازج.
    var isAdminPage = /admin\.html/.test(location.pathname);
    var lastSync = 0;
    try { lastSync = Number(localStorage.getItem('mazij_products_sync_at') || 0); } catch (e) {}
    var syncFresh = !isAdminPage && lastSync && (Date.now() - lastSync < 3600 * 1000);
    var sync = syncFresh ? Promise.resolve().then(function () { resolveProducts(true); }) : Promise.all([
      F.getDocs(F.collection(db, 'products')),
      F.getDoc(F.doc(db, 'settings', 'store'))
    ]).then(function (res) {
      var snap = res[0], settingsSnap = res[1];
      if (!snap.empty) {
        var products = [];
        snap.forEach(function (d) { products.push(Object.assign({ id: d.id }, d.data())); });
        products.sort(function (a, b) { return (a.sort || 0) - (b.sort || 0); });
        // نوتات العطور مصدرها كتالوج الموقع: تُفرض من الـseed حتى لا تضيع
        // لو نسخة الداتا بيز أقدم منها (قبل إعادة رفع المنتجات من الداشبورد)
        var seedNotes = {};
        ((window.MAZIJ_SEED || {}).products || []).forEach(function (sp) {
          if (sp.notes) seedNotes[sp.id] = sp.notes;
        });
        products.forEach(function (p) {
          if (seedNotes[p.id]) p.notes = seedNotes[p.id];
        });
        MazijStore.saveProducts(products);
      }
      if (settingsSnap.exists()) {
        var s = settingsSnap.data();
        if (s.sections) MazijStore.saveSections(s.sections);
        var copy = Object.assign({}, s); delete copy.sections;
        MazijStore.saveSettings(Object.assign({}, MazijStore.getSettings(), copy));
      }
      try { localStorage.setItem('mazij_products_sync_at', String(Date.now())); } catch (e) {}
      resolveProducts(true);
    }).catch(function (err) { noteSideError(err); resolveProducts(false); });
    setTimeout(function () { resolveProducts(false); }, 3500);
    void sync;

    var profileWatch = null;
    function forceDeletedSignOut(ref) {
      try { localStorage.setItem('mazij_account_deleted_v1', '1'); } catch (e) {}
      if (profileWatch) { profileWatch(); profileWatch = null; }
      profile = null;
      // مسح علامة الحذف عشان يقدر يعمل حساب جديد بنفس البيانات بعد كده
      F.deleteDoc(ref).catch(function () {}).then(function () { return F.signOut(auth); })
        .then(function () {
          document.dispatchEvent(new CustomEvent('mazij:account-deleted'));
        }).catch(function () {});
    }
    F.onAuthStateChanged(auth, function (u) {
      user = u;
      if (profileWatch) { profileWatch(); profileWatch = null; }
      if (!u) {
        profile = null;
        admins = cleanAdmins(null);
        if (adminsWatch) { adminsWatch(); adminsWatch = null; }
        emit(); resolveReady(null); return;
      }
      // قائمة الأدمنز تتحمّل قبل إعلان حالة الدخول عشان البوابة ما تومضش
      // «مش أدمن» لأدمن مضاف، وبعدها متابعة حية لأي تغيير في القائمة
      var adminsReady = refreshAdmins().then(function () { watchAdmins(); });
      function finishAuth() {
        adminsReady.then(function () { emit(); resolveReady(user); });
      }
      var ref = F.doc(db, 'users', u.uid);
      F.getDoc(ref).then(function (snap) {
        if (snap.exists() && snap.data().deleted) {
          forceDeletedSignOut(ref); resolveReady(null); return;
        }
        if (snap.exists()) {
          profile = snap.data();
          var merged = Array.from(new Set([].concat(profile.favorites || [], favLocal())));
          if (merged.length !== (profile.favorites || []).length) {
            profile.favorites = merged;
            F.setDoc(ref, { favorites: merged }, { merge: true }).catch(function () {});
          }
          favSave(profile.favorites || []);
        } else {
          var synthetic = /@customers\.mazij-store\.app$/.test(u.email || '');
          profile = {
            name: u.displayName || '', email: synthetic ? '' : (u.email || ''),
            phone: synthetic ? String(u.email).split('@')[0] : '',
            addresses: [], favorites: favLocal(), createdAt: new Date().toISOString()
          };
          F.setDoc(ref, profile).catch(function () {});
        }
        // لو الإدارة حذفت الحساب وهو مسجل، يخرج فورًا
        profileWatch = F.onSnapshot(ref, function (snap2) {
          if (snap2.exists() && snap2.data().deleted && user && user.uid === u.uid) {
            forceDeletedSignOut(ref);
          }
        }, function () {});
        // ربط طلبات اتعملت كضيف من نفس الجهاز بالحساب بعد تسجيل الدخول
        var pending = pendingOrders();
        if (pending.length) {
          Promise.all(pending.map(function (po) {
            return F.updateDoc(F.doc(db, 'orders', po.id),
              { customerUid: u.uid, customerEmail: u.email || '' })
              .then(function () { return F.getDoc(F.doc(db, 'orders', po.id)); })
              .then(function (snap) {
                var st = snap.exists() ? (snap.data().status || 'جديد') : 'جديد';
                if (DONE_STATUSES.indexOf(st) !== -1) return null;
                var nowIso = new Date().toISOString();
                return F.setDoc(notifDoc(u.uid, po.id), {
                  type: 'order', orderId: po.id, status: st, read: false,
                  text: notifText(po.id, st), createdAt: nowIso, updatedAt: nowIso
                }).then(function () { return null; });
              })
              .catch(function () { return po; });
          })).then(function (left) {
            pendingSave(left.filter(Boolean));
            document.dispatchEvent(new CustomEvent('mazij:orders-claimed'));
          });
        }
        finishAuth();
      }).catch(function () { finishAuth(); });
    });
  }).catch(function () { resolveReady(null); resolveProducts(false); });
})();
