// لوحة تحكم مَزيج — منتجات وطلبات وسكاشن وشحن وديبوزيت وعروض وسياسة.
// تعمل محليًا (localStorage) حتى ربط Supabase من config.js.
(function () {
  'use strict';
  var products = MazijStore.getProducts();
  var sections = MazijStore.getSections();
  var settings = MazijStore.getSettings();
  var orders = MazijStore.getOrders();
  var coupons = [];
  var cloud = window.MazijCloud;
  var cloudOn = Boolean(cloud && cloud.configured);
  var seenOrderIds = null;
  function isCloudAdmin() { return cloudOn && cloud.isAdmin(); }
  function syncProduct(p) {
    if (isCloudAdmin()) cloud.admin.saveProduct(p).catch(function () { toast('حصلت مشكلة في الحفظ على الداتا بيز'); });
  }
  var STATUSES = ['تم طلبه', 'تم استلام الطلب', 'تم الشحن', 'خرج للتوصيل', 'تم التوصيل', 'ملغي'];
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function money(n) { return Number(n).toLocaleString('ar-EG') + ' جنيه'; }
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    clearTimeout(t._h);
    t.classList.remove('show');
    t.textContent = msg;
    void t.offsetWidth;
    t.classList.add('show');
    t._h = setTimeout(function () { t.classList.remove('show'); }, 2000);
  }
  function armed(btn, label) {
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1';
      btn.textContent = label;
      setTimeout(function () { delete btn.dataset.armed; btn.textContent = 'حذف'; }, 5000);
      return false;
    }
    delete btn.dataset.armed;
    return true;
  }
  function sectionTitle(id) {
    var s = sections.find(function (x) { return x.id === id; });
    return s ? s.title : id;
  }
  function productImage(p) {
    return MazijImg((p.images && p.images[0]) || 'assets/img/bottle-100ml.webp');
  }
  function renderStats() {
    document.getElementById('statProducts').textContent = products.length;
    document.getElementById('statOrders').textContent = orders.length;
    document.getElementById('statNew').textContent =
      orders.filter(function (o) { return o.status === 'تم طلبه' && !o.seen; }).length;
  }

  var notice = document.getElementById('firebaseNotice');
  var gate = document.getElementById('adminGate');
  var main = document.getElementById('adminMain');
  var authRestored = false;
  function identityText(u) {
    var phone = cloud.syntheticPhone(u.email || '');
    var lines = ['UID: ' + u.uid];
    if (phone) lines.push('Phone: ' + phone);
    else if (u.email) lines.push('Email: ' + u.email);
    return lines.join('\n');
  }
  function syncGate() {
    if (!cloudOn) {
      notice.textContent = 'اللوحة تعمل الآن بوضع محلي على هذا الجهاز فقط حتى يتم ربط قاعدة البيانات.';
      gate.hidden = true; main.hidden = false;
      document.querySelector('[data-tab="admins"]').hidden = true;
      return;
    }
    if (!authRestored) {
      // لسه بنسترجع تسجيل الدخول المحفوظ: لا بوابة ولا لوحة عشان ما تومضش
      notice.textContent = 'بنحمّل اللوحة…';
      gate.hidden = true; main.hidden = true;
      return;
    }
    var u = cloud.user();
    document.getElementById('adminSignOutMain').hidden = !cloud.isAdmin();
    if (cloud.isAdmin()) {
      notice.textContent = 'مربوطة بالداتا بيز — التعديلات والطلبات بتتزامن على طول.';
      gate.hidden = true; main.hidden = false;
      document.getElementById('seedBtn').hidden = false;
      document.getElementById('adminIdentity').hidden = true;
      startAdminData();
      if (!document.getElementById('tab-admins').hidden) renderAdmins();
    } else {
      stopAdminData();
      notice.textContent = u
        ? 'الحساب ده لسه مش في قائمة الأدمنز.'
        : 'سجل دخولك بحساب الإدارة عشان تدير المتجر.';
      gate.hidden = false; main.hidden = true;
      var box = document.getElementById('adminIdentity');
      box.hidden = !u;
      if (u) document.getElementById('adminIdentityData').textContent = identityText(u);
    }
  }
  document.getElementById('adminSignIn').addEventListener('click', function () {
    cloud.ready.then(function () { return cloud.signIn(); }).then(syncGate)
      .catch(function () { toast('تسجيل الدخول مكملش'); });
  });
  ['adminSignOut', 'adminSignOutMain'].forEach(function (id) {
    document.getElementById(id).addEventListener('click', function () {
      cloud.signOut().then(syncGate).catch(function () {});
    });
  });

  // دخول الإدارة بالموبايل/الإيميل وكلمة السر (+ إنشاء حساب أول مرة)
  var loginMode = 'signin';
  function setLoginMode(mode) {
    loginMode = mode;
    document.getElementById('adminModeSignIn').setAttribute('aria-pressed', String(mode === 'signin'));
    document.getElementById('adminModeRegister').setAttribute('aria-pressed', String(mode === 'register'));
    document.getElementById('adminNameField').hidden = mode !== 'register';
    document.getElementById('adminLoginSubmit').textContent =
      mode === 'register' ? 'إنشاء الحساب والدخول' : 'دخول اللوحة';
    document.querySelector('#adminLoginForm [name="password"]').autocomplete =
      mode === 'register' ? 'new-password' : 'current-password';
  }
  document.getElementById('adminModeSignIn').addEventListener('click', function () { setLoginMode('signin'); });
  document.getElementById('adminModeRegister').addEventListener('click', function () { setLoginMode('register'); });
  function loginError(err) {
    var code = (err && err.code) || '';
    if (code === 'auth/email-already-in-use') return 'الحساب ده موجود أصلًا — اختار «تسجيل دخول»';
    if (code === 'auth/weak-password') return 'كلمة السر ضعيفة — خليها 8 حروف أو أكتر';
    if (code === 'auth/too-many-requests') return 'محاولات كتير غلط — استنى شوية وجرب تاني';
    if (code === 'auth/network-request-failed') return 'مفيش اتصال — راجع النت وجرب تاني';
    if (code === 'auth/invalid-email') return 'اكتب إيميل صحيح أو رقم موبايل مصري من 11 رقم';
    return 'الدخول مكملش — راجع الرقم/الإيميل وكلمة السر، ولو أول مرة اختار «إنشاء حساب أول مرة»';
  }
  document.getElementById('adminLoginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var fd = new FormData(e.target);
    var id = MazijSecurity.cap(String(fd.get('identifier') || '').trim(),
      MazijSecurity.limits.email);
    var password = String(fd.get('password') || '');
    var name = MazijSecurity.cap(String(fd.get('name') || '').trim(),
      MazijSecurity.limits.name);
    if (password.length > MazijSecurity.limits.password) {
      toast('كلمة السر طويلة أوي'); return;
    }
    var isEmail = id.indexOf('@') !== -1;
    var phone = cloud.normPhone(id);
    if (!isEmail && !/^01[0-9]{9}$/.test(phone)) {
      toast('اكتب رقم موبايل مصري صحيح من 11 رقم أو إيميل صحيح'); return;
    }
    if (loginMode === 'register' && password.length < 8) {
      toast('كلمة السر لازم تكون 8 حروف أو أكتر'); return;
    }
    var btn = document.getElementById('adminLoginSubmit');
    btn.disabled = true;
    var action = loginMode === 'register'
      ? (isEmail ? cloud.adminRegisterEmail(name, id, password)
                 : cloud.adminRegisterPhone(name, phone, password))
      : (isEmail ? cloud.adminSignInEmail(id, password)
                 : cloud.adminSignInPhone(phone, password));
    action.then(function () {
      syncGate();
      toast(cloud.isAdmin() ? 'أهلًا بيك في اللوحة' : 'تم الدخول — الحساب لسه مش أدمن');
    }).catch(function (err) {
      toast(loginError(err));
    }).then(function () { btn.disabled = false; });
  });

  if (cloud) {
    gate.hidden = true; main.hidden = true;
    notice.textContent = 'بنحمّل اللوحة…';
    cloud.onAuth(syncGate);
    cloud.ready.then(function () { authRestored = true; syncGate(); });
  } else { authRestored = true; syncGate(); }

  document.querySelectorAll('.admin-tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.admin-tabs button').forEach(function (x) {
        x.setAttribute('aria-pressed', 'false');
      });
      b.setAttribute('aria-pressed', 'true');
      ['products', 'orders', 'sections', 'stock', 'coupons', 'customers', 'stats', 'reports', 'settings', 'admins'].forEach(function (t) {
        document.getElementById('tab-' + t).hidden = t !== b.dataset.tab;
      });
      if (b.dataset.tab === 'orders') renderOrders();
      if (b.dataset.tab === 'stock') renderStock();
      if (b.dataset.tab === 'coupons') {
        renderCoupons();
        if (isCloudAdmin()) cloud.admin.listCoupons().then(function (list) { coupons = list; renderCoupons(); }).catch(function () {});
      }
      if (b.dataset.tab === 'customers') loadCustomers();
      if (b.dataset.tab === 'reports') renderReports();
      if (b.dataset.tab === 'stats') loadStats();
      if (b.dataset.tab === 'settings') { loadReviewsAdmin(); loadMaintenance(); }
      if (b.dataset.tab === 'admins') {
        renderAdmins();
        if (isCloudAdmin()) cloud.admin.getAdmins().then(renderAdmins).catch(function () {});
      }
    });
  });

  // ---------- المنتجات ----------
  function renderProducts() {
    var q = document.getElementById('adminSearch').value.trim();
    var body = document.getElementById('productsBody');
    body.textContent = '';
    var shown = 0;
    products.forEach(function (p, idx) {
      if (q && p.name.indexOf(q) === -1) return;
      shown++;
      var tr = el('tr');
      var tdImg = el('td');
      var img = el('img'); img.src = productImage(p); img.alt = ''; img.loading = 'lazy';
      tdImg.appendChild(img); tr.appendChild(tdImg);
      tr.appendChild(el('td', null, p.name));
      tr.appendChild(el('td', null, sectionTitle(p.section)));
      tr.appendChild(el('td', null, p.type === 'perfume'
        ? money(p.prices['30']) + ' – ' + money(p.prices['100']) : money(p.price)));
      var tdState = el('td');
      var toggle = el('button', 'chip', p.available ? 'متوفر' : 'نفد');
      toggle.type = 'button';
      toggle.setAttribute('aria-pressed', p.available ? 'true' : 'false');
      toggle.setAttribute('aria-label', 'تغيير حالة توفر ' + p.name);
      toggle.addEventListener('click', function () {
        p.available = !p.available;
        MazijStore.saveProducts(products); syncProduct(p); renderProducts();
        toast(p.name + ': ' + (p.available ? 'متوفر' : 'نفد'));
      });
      tdState.appendChild(toggle); tr.appendChild(tdState);
      var tdAct = el('td');
      var edit = el('button', 'chip', 'تعديل'); edit.type = 'button';
      edit.addEventListener('click', function () { openEdit(idx); });
      var del = el('button', 'chip', 'حذف'); del.type = 'button';
      del.addEventListener('click', function () {
        if (!armed(del, 'اضغط تاني للحذف')) return;
        products.splice(idx, 1);
        MazijStore.saveProducts(products);
        if (isCloudAdmin()) cloud.admin.deleteProduct(p.id).catch(function () {});
        renderProducts(); renderStats();
        toast('تم حذف ' + p.name);
      });
      tdAct.appendChild(edit);
      tdAct.appendChild(document.createTextNode(' '));
      tdAct.appendChild(del);
      tr.appendChild(tdAct);
      body.appendChild(tr);
    });
    document.getElementById('productsEmpty').hidden = shown > 0;
  }
  ['adminSearch', 'stockSearch', 'customerSearch', 'activitySearch'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) n.maxLength = MazijSecurity.limits.search;
  });
  document.getElementById('adminSearch').addEventListener('input', renderProducts);

  // ---------- تعديل منتج ----------
  var modal = document.getElementById('editModal');
  var form = document.getElementById('editForm');
  var editIdx = -1, editImageData = '';
  function fillSectionOptions(selected, subSelected) {
    var sel = form.elements.section; sel.textContent = '';
    sections.forEach(function (s) {
      var o = el('option', null, s.title); o.value = s.id; sel.appendChild(o);
    });
    sel.value = selected || sections[0].id;
    fillSubOptions(subSelected);
  }
  function fillSubOptions(subSelected) {
    var sec = sections.find(function (s) { return s.id === form.elements.section.value; });
    var sel = form.elements.sub; sel.textContent = '';
    var none = el('option', null, 'بدون قسم فرعي'); none.value = '';
    sel.appendChild(none);
    (sec && sec.subs ? sec.subs : []).forEach(function (sub) {
      var o = el('option', null, sub.title); o.value = sub.id; sel.appendChild(o);
    });
    sel.value = subSelected || '';
  }
  function syncTypeFields() {
    var isPerfume = form.elements.type.value === 'perfume';
    document.querySelectorAll('.perfume-price').forEach(function (n) { n.hidden = !isPerfume; });
    document.getElementById('priceField').hidden = isPerfume;
  }
  form.elements.section.addEventListener('change', function () { fillSubOptions(''); });
  form.elements.type.addEventListener('change', syncTypeFields);
  function openEdit(idx) {
    editIdx = idx; editImageData = '';
    var p = idx >= 0 ? products[idx] : null;
    document.getElementById('editTitle').textContent = p ? 'تعديل: ' + p.name : 'إضافة منتج جديد';
    form.elements.name.value = p ? p.name : '';
    form.elements.type.value = p ? p.type : 'item';
    fillSectionOptions(p ? p.section : 'winter', p ? p.sub : '');
    syncTypeFields();
    var isPerfume = p && p.type === 'perfume';
    form.elements.price.value = p && !isPerfume ? p.price : '';
    form.elements.p100.value = isPerfume ? p.prices['100'] : '';
    form.elements.p50.value = isPerfume ? p.prices['50'] : '';
    form.elements.p30.value = isPerfume ? p.prices['30'] : '';
    form.elements.details.value = p && p.details ? p.details : '';
    form.elements.stock.value = p && p.stock != null ? p.stock : '';
    form.elements.available.checked = p ? p.available : true;
    var prev = document.getElementById('editPreview');
    if (p) { prev.src = productImage(p); prev.hidden = false; } else prev.hidden = true;
    document.getElementById('editImage').value = '';
    modal.classList.add('open');
  }
  function closeEdit() { modal.classList.remove('open'); }
  modal.querySelectorAll('[data-close-edit]').forEach(function (n) {
    n.addEventListener('click', closeEdit);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeEdit();
  });
  document.getElementById('addProductBtn').addEventListener('click', function () { openEdit(-1); });
  document.getElementById('editImage').addEventListener('change', function (e) {
    var file = e.target.files[0]; if (!file) return;
    MazijSecurity.validateImageFile(file).then(function (check) {
      if (!check.ok) {
        e.target.value = '';
        toast(MazijSecurity.imageErrorAr(check.error));
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          if (img.width * img.height > 40000000) {
            e.target.value = '';
            toast('الصورة أبعادها كبيرة أوي، اختار صورة أصغر');
            return;
          }
          var scale = Math.min(1, 720 / img.width);
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          editImageData = canvas.toDataURL('image/jpeg', 0.75);
          var prev = document.getElementById('editPreview');
          prev.src = editImageData; prev.hidden = false;
        };
        img.onerror = function () { e.target.value = ''; toast('الصورة مكملتش'); };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var p = editIdx >= 0 ? products[editIdx] : { id: 'custom-' + Date.now(), images: [] };
    p.name = MazijSecurity.cap(form.elements.name.value.trim(),
      MazijSecurity.limits.productName);
    if (!p.name) { toast('اكتب اسم المنتج'); return; }
    p.type = form.elements.type.value;
    p.section = form.elements.section.value;
    p.sub = form.elements.sub.value || null;
    p.details = MazijSecurity.cap(form.elements.details.value.trim(),
      MazijSecurity.limits.details);
    p.stock = form.elements.stock.value === '' ? null : Math.max(0, +form.elements.stock.value);
    p.available = form.elements.available.checked && (p.stock == null || p.stock > 0);
    if (p.type === 'perfume') {
      p.prices = { '100': +form.elements.p100.value, '50': +form.elements.p50.value,
        '30': +form.elements.p30.value };
      p.price = p.prices['30'];
    } else {
      p.price = +form.elements.price.value;
      delete p.prices;
    }
    if (editImageData) p.images = [editImageData];
    if (editIdx < 0) { p.sort = -1; products.unshift(p); }
    MazijStore.saveProducts(products);
    syncProduct(p);
    closeEdit(); renderProducts(); renderStats();
    toast('تم حفظ ' + p.name);
  });


  // ---------- كشف البيانات الوهمية ----------
  function riskBadge(risk) {
    var cls = risk.level === 'سليم' ? 'risk-ok'
      : risk.level === 'مشكوك فيه' ? 'risk-warn' : 'risk-bad';
    var wrap = el('p', cls, (risk.level === 'سليم' ? '✓ البيانات سليمة' : '⚠️ ' + risk.level) +
      (risk.reasons.length ? ' — ' + risk.reasons.join('؛ ') : ''));
    return wrap;
  }
  function customerRisk(c) {
    var extra = [];
    var samePhone = customers.filter(function (x) {
      return x.uid !== c.uid && c.phone && x.phone === c.phone;
    }).length;
    if (samePhone) extra.push('نفس رقم الموبايل مسجل على ' + (samePhone + 1) + ' حسابات');
    var sameEmail = customers.filter(function (x) {
      return x.uid !== c.uid && c.email && x.email === c.email;
    }).length;
    if (sameEmail) extra.push('نفس الإيميل مسجل على أكتر من حساب');
    var myOrders = orders.filter(function (o) { return o.customerUid === c.uid; });
    var cancelled = myOrders.filter(function (o) { return o.status === 'ملغي'; }).length;
    if (cancelled >= 3) extra.push('ألغى ' + cancelled + ' طلبات قبل كده');
    var recent = myOrders.filter(function (o) {
      return Date.now() - new Date(o.createdAt).getTime() < 3600 * 1000;
    }).length;
    if (recent >= 4) extra.push(recent + ' طلبات في آخر ساعة (تكرار سريع)');
    var geo = c.deviceInfo && c.deviceInfo.geo;
    return MazijRisk.assess({ name: c.name, phone: c.phone, email: c.email,
      extraReasons: extra });
  }
  function orderRisk(o) {
    var extra = [];
    var samePhoneOrders = orders.filter(function (x) {
      return x.id !== o.id && x.customer.phone === o.customer.phone;
    }).length;
    var cancelled = orders.filter(function (x) {
      return x.customer.phone === o.customer.phone && x.status === 'ملغي';
    }).length;
    if (cancelled >= 3) extra.push('نفس الرقم ألغى ' + cancelled + ' طلبات قبل كده');
    var recent = orders.filter(function (x) {
      return x.customer.phone === o.customer.phone &&
        Date.now() - new Date(x.createdAt).getTime() < 3600 * 1000;
    }).length;
    if (recent >= 4) extra.push(recent + ' طلبات من نفس الرقم في آخر ساعة');
    return MazijRisk.assess({ name: o.customer.name, phone: o.customer.phone,
      email: o.customerEmail || '',
      address: o.customer.deliveryMethod === 'استلام من المحل' ? '' : o.customer.address,
      extraReasons: extra });
  }

  // ---------- الطلبات ----------
  function renderOrders() {
    var host = document.getElementById('ordersList');
    host.textContent = '';
    document.getElementById('ordersEmpty').hidden = orders.length > 0;
    orders.forEach(function (o) {
      var card = el('article', 'order-card');
      var head = el('div', 'order-head');
      var title = el('button', 'order-title', 'طلب ' + o.id + ' — ' + o.customer.name);
      title.type = 'button';
      title.setAttribute('aria-expanded', 'false');
      if (o.status === 'تم طلبه' && !o.seen) title.appendChild(el('span', 'new-dot'));
      head.appendChild(title);
      head.appendChild(el('span', 'order-status', o.status || 'تم طلبه'));
      if (o.status !== 'تم التوصيل' && o.status !== 'ملغي') {
        var closeBtn = el('button', 'btn small order-close', '✓ إنهاء الطلب');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'إنهاء وقفل طلب ' + o.id);
        closeBtn.addEventListener('click', function () {
          var done = function () {
            o.status = 'تم التوصيل'; o.seen = true;
            renderStats(); renderOrders();
            toast('اتقفل طلب ' + o.id + ' وفضل محفوظ');
          };
          if (isCloudAdmin()) {
            cloud.admin.setOrderStatus(o, 'تم التوصيل').then(done)
              .catch(function () { toast('إنهاء الطلب مكملش'); });
          } else { MazijStore.saveOrders(orders); done(); }
        });
        head.appendChild(closeBtn);
      }
      var delBtn = el('button', 'btn small ghost danger order-delete', 'حذف الطلب');
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', 'حذف طلب ' + o.id);
      delBtn.addEventListener('click', function () {
        if (delBtn.dataset.armed !== '1') {
          delBtn.dataset.armed = '1'; delBtn.textContent = 'اضغط تاني لتأكيد الحذف';
          setTimeout(function () { delBtn.dataset.armed = ''; delBtn.textContent = 'حذف الطلب'; }, 3000);
          return;
        }
        delBtn.disabled = true;
        var done = function () {
          orders = orders.filter(function (x) { return x.id !== o.id; });
          MazijStore.saveOrders(orders);
          renderStats(); renderOrders(); renderReports();
          toast('اتحذف طلب ' + o.id);
        };
        if (isCloudAdmin()) {
          cloud.admin.deleteOrder(o).then(done)
            .catch(function () { delBtn.disabled = false; toast('حذف الطلب مكملش'); });
        } else done();
      });
      head.appendChild(delBtn);
      card.appendChild(head);
      card.appendChild(riskBadge(orderRisk(o)));
      var details = el('div', 'order-details');
      details.hidden = true;
      title.addEventListener('click', function () {
        details.hidden = !details.hidden;
        title.setAttribute('aria-expanded', String(!details.hidden));
        if (!details.hidden && o.status === 'تم طلبه' && !o.seen) {
          o.seen = true;
          var dot = title.querySelector('.new-dot');
          if (dot) dot.remove();
          renderStats();
          if (isCloudAdmin()) cloud.admin.markOrderSeen(o).catch(function () {});
          else MazijStore.saveOrders(orders);
        }
      });
      details.appendChild(el('p', null, new Date(o.createdAt).toLocaleString('ar-EG') +
        ' · التلفون: ' + o.customer.phone +
        (o.customer.zone === 'pickup' ? ' · استلام من المحل (بدون شحن وبدون ديبوزيت)' : ' · المحافظة: ' + o.customer.governorate) +
        ' · العنوان: ' + o.customer.address));
      if (o.customer.notes) details.appendChild(el('p', null, 'ملاحظات: ' + o.customer.notes));
      var ul = el('ul');
      o.items.forEach(function (c) {
        ul.appendChild(el('li', null, c.name + (c.variant ? ' (' + c.variant + ')' : '') +
          ' × ' + c.qty + ' = ' + money(c.price * c.qty)));
      });
      details.appendChild(ul);
      details.appendChild(el('p', null, 'مبلغ الطلب: ' + money(o.totals.subtotal) +
        (o.totals.discount ? ' · خصم كوبون ' + (o.coupon ? o.coupon.code : '') + ': −' + money(o.totals.discount) : '') +
        ' · الشحن: ' + (o.totals.freeShipping ? 'مجاني' : money(o.totals.shipping)) +
        ' · الديبوزيت: ' + money(o.totals.deposit) + ' (' + o.depositMethod + ')' +
        ' · الباقي: ' + money(o.totals.remaining) + ' · الدفع: ' + o.payMethod));
      var lbl = el('label', null, 'حالة الطلب ');
      var sel = el('select');
      sel.setAttribute('aria-label', 'حالة الطلب ' + o.id);
      STATUSES.forEach(function (s) {
        var op = el('option', null, s); op.value = s; sel.appendChild(op);
      });
      sel.value = o.status;
      sel.addEventListener('change', function () {
        var next = sel.value;
        if (isCloudAdmin()) {
          cloud.admin.setOrderStatus(o, next).then(function () {
            o.status = next; renderStats(); renderOrders();
            try {
              var custEmail = o.customerEmail || '';
              if (custEmail && custEmail.length <= MazijSecurity.limits.email &&
                  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(custEmail) &&
                  !/@customers\.mazij-store\.app$/.test(custEmail)) {
                fetch('https://formsubmit.co/ajax/' +
                    encodeURIComponent(window.MAZIJ_CONFIG.adminEmail || ''), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                  body: JSON.stringify({
                    _subject: 'حالة طلبك في مَزيج ' + o.id + ': ' + next,
                    _cc: custEmail, _template: 'table',
                    'رقم الطلب': o.id, 'الحالة الجديدة': next,
                    'العميل': o.customer.name,
                    'تابع طلبك': location.origin + location.pathname.replace(/[^/]*$/, '') + 'account.html#track'
                  })
                }).catch(function () {});
              }
            } catch (e) {}
            toast('طلب ' + o.id + ': ' + next);
          }).catch(function () { toast('تغيير الحالة مكملش'); sel.value = o.status; });
        } else {
          o.status = next;
          MazijStore.saveOrders(orders); renderStats(); renderOrders();
          toast('طلب ' + o.id + ': ' + next);
        }
      });
      lbl.appendChild(sel);
      var actions = el('div', 'admin-order-actions');
      actions.appendChild(lbl);
      var wa = el('a', 'btn small ghost', 'واتساب العميل');
      wa.href = 'https://wa.me/20' +
        String(o.customer.phone || '').replace(/[^0-9]/g, '').replace(/^20/, '').replace(/^0/, '');
      wa.target = '_blank'; wa.rel = 'noopener noreferrer';
      actions.appendChild(wa);
      details.appendChild(actions);
      if (o.proof && MazijSecurity.safeImageUrl(o.proof)) {
        details.appendChild(el('p', null, 'إثبات تحويل الديبوزيت:'));
        var img = el('img', 'proof');
        img.src = MazijSecurity.safeImageUrl(o.proof);
        img.alt = 'إثبات ديبوزيت طلب ' + o.id;
        details.appendChild(img);
      } else {
        details.appendChild(el('p', null, 'إثبات الديبوزيت: لم يُرفع.'));
      }
      card.appendChild(details);
      host.appendChild(card);
    });
  }

  // ---------- السكاشن ----------
  function renderSections() {
    var host = document.getElementById('sectionsList');
    host.textContent = '';
    sections.forEach(function (s, idx) {
      var row = el('div', 'section-row');
      var input = el('input'); input.type = 'text'; input.value = s.title;
      input.setAttribute('aria-label', 'اسم السكشن ' + s.title);
      input.maxLength = 80;
      input.addEventListener('change', function () {
        s.title = MazijSecurity.cap(input.value.trim(), 80) || s.title;
        MazijStore.saveSections(sections); if (isCloudAdmin()) cloud.admin.saveSettings({ sections: sections }).catch(function () {});
        toast('تم حفظ اسم السكشن');
      });
      row.appendChild(input);
      var up = el('button', 'chip', 'لأعلى'); up.type = 'button'; up.disabled = idx === 0;
      var down = el('button', 'chip', 'لأسفل'); down.type = 'button';
      down.disabled = idx === sections.length - 1;
      up.addEventListener('click', function () {
        sections.splice(idx - 1, 0, sections.splice(idx, 1)[0]);
        MazijStore.saveSections(sections); if (isCloudAdmin()) cloud.admin.saveSettings({ sections: sections }).catch(function () {}); renderSections();
      });
      down.addEventListener('click', function () {
        sections.splice(idx + 1, 0, sections.splice(idx, 1)[0]);
        MazijStore.saveSections(sections); if (isCloudAdmin()) cloud.admin.saveSettings({ sections: sections }).catch(function () {}); renderSections();
      });
      row.appendChild(up);
      row.appendChild(down);
      var hideBtn = el('button', 'chip', s.hidden ? 'إظهار' : 'إخفاء');
      hideBtn.type = 'button';
      hideBtn.addEventListener('click', function () {
        s.hidden = !s.hidden;
        MazijStore.saveSections(sections);
        if (isCloudAdmin()) cloud.admin.saveSettings({ sections: sections }).catch(function () {});
        toast(s.hidden ? 'اتخفى السكشن من الموقع' : 'ظهر السكشن في الموقع');
        renderSections();
      });
      row.appendChild(hideBtn);
      host.appendChild(row);
    });
  }

  // ---------- الإعدادات: كل حاجة من الداشبورد ----------
  var sForm = document.getElementById('settingsForm');
  var SETTING_TEXT = ['offerLabel','offerText','announcementText','deliveryDaysText',
    'depositWalletNumber','depositInstapayNumber','shopName','slogan','shopAddress',
    'shopHours','shopPhone','whatsappNumber','facebookUrl','instagramUrl','tiktokUrl',
    'policyText','orderDoneText'];
  var SETTING_NUM = ['shippingMitSalsil','shippingDakahlia','shippingOutside','freeAbove',
    'depositPercent','offerPercent','returnDays','testerPack5Price','testerPack10Price',
    'testerPackCount','lowStockThreshold'];
  var SETTING_BOOL = ['offerEnabled','announcementEnabled','pickupEnabled','depositEnabled',
    'payCod','payWallet','payInstapay','testerPackEnabled','heroVideoEnabled'];
  function fillSettingsForm() {
    SETTING_TEXT.forEach(function (k) { if (sForm.elements[k]) sForm.elements[k].value = settings[k] || ''; });
    SETTING_NUM.forEach(function (k) { if (sForm.elements[k]) sForm.elements[k].value = settings[k] != null ? settings[k] : ''; });
    SETTING_BOOL.forEach(function (k) { if (sForm.elements[k]) sForm.elements[k].checked = settings[k] !== false; });
  }
  fillSettingsForm();
  sForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var next = Object.assign({}, settings);
    SETTING_TEXT.forEach(function (k) {
      next[k] = MazijSecurity.cap(sForm.elements[k].value.trim(), 2000);
    });
    var badUrl = ['facebookUrl', 'instagramUrl', 'tiktokUrl'].some(function (k) {
      return next[k] && !MazijSecurity.safeHttpsUrl(next[k]);
    });
    if (badUrl) {
      toast('روابط السوشيال لازم تكون روابط https صحيحة أو فاضية');
      return;
    }
    ['facebookUrl', 'instagramUrl', 'tiktokUrl'].forEach(function (k) {
      if (next[k]) next[k] = MazijSecurity.safeHttpsUrl(next[k]);
    });
    var badPhone = ['shopPhone', 'whatsappNumber', 'depositWalletNumber',
      'depositInstapayNumber'].some(function (k) {
      return next[k] && !/^[+0-9\s-]{7,20}$/.test(next[k]);
    });
    if (badPhone) { toast('راجع أرقام التلفونات والمحافظ في الإعدادات'); return; }
    var bad = null;
    SETTING_NUM.forEach(function (k) {
      var v = Number(sForm.elements[k].value);
      if (!isFinite(v) || v < 0) bad = k;
      next[k] = v;
    });
    if (bad) { toast('راجع الأرقام: لازم تكون أرقام موجبة'); return; }
    next.offerPercent = Math.min(90, next.offerPercent);
    next.depositPercent = Math.min(100, next.depositPercent);
    SETTING_BOOL.forEach(function (k) { next[k] = sForm.elements[k].checked; });
    settings = next;
    MazijStore.saveSettings(settings);
    document.dispatchEvent(new CustomEvent('mazij:settings'));
    if (isCloudAdmin()) {
      cloud.admin.saveSettings(settings).then(function () {
        toast('اتحفظت كل الإعدادات على الداتا بيز، والموقع هيعكسها على طول');
      }).catch(function () { toast('الحفظ على الداتا بيز مكملش، حاول تاني'); });
    } else {
      toast('اتحفظت الإعدادات محليًا — سجل دخولك كأدمن عشان تتحفظ على الداتا بيز');
    }
  });

  // ---------- المخزون ----------
  function renderStock() {
    var q = document.getElementById('stockSearch').value.trim();
    var body = document.getElementById('stockBody');
    body.textContent = '';
    products.forEach(function (p) {
      if (q && p.name.indexOf(q) === -1) return;
      var tr = el('tr');
      tr.appendChild(el('td', null, p.name));
      tr.appendChild(el('td', null, sectionTitle(p.section)));
      var tdQty = el('td');
      var isPerfume = p.type === 'perfume' || p.type === 'musk';
      if (isPerfume) {
        // مخزون العطر: عدد زجاج + جرام خام + مل تعتيق، كلها قابلة للتعديل بحرية
        var wrap = el('div', 'perfume-stock');
        [['bottles30', 'زجاج 30مل'], ['bottles50', 'زجاج 50مل'], ['bottles100', 'زجاج 100مل'], ['sample30', 'سمبلة 30مل'], ['sample50', 'سمبلة 50مل'], ['tester10', 'تيستر 10مل'], ['tester5', 'تيستر 5مل'], ['stockRawGrams', 'خام (جرام)'], ['stockAgingMl', 'تعتيق (مل)']]
          .forEach(function (f) {
            var lab = el('label', null, f[1]);
            var input = el('input');
            input.type = 'number'; input.min = '0'; input.step = 'any';
            input.value = p[f[0]] != null ? p[f[0]] : '';
            input.placeholder = '0';
            input.setAttribute('aria-label', f[1] + ' ' + p.name);
            input.addEventListener('change', function () {
              p[f[0]] = input.value === '' ? null : Math.max(0, +input.value);
              MazijStore.saveProducts(products); syncProduct(p);
              toast(p.name + ' — ' + f[1] + ': ' + (p[f[0]] == null ? 'غير مسجل' : p[f[0]]));
            });
            lab.appendChild(input);
            wrap.appendChild(lab);
          });
        tdQty.appendChild(wrap);
        tr.appendChild(tdQty);
        var parts = [];
        [['bottles30','زجاج 30مل'],['bottles50','زجاج 50مل'],['bottles100','زجاج 100مل'],['sample30','سمبلة 30مل'],['sample50','سمبلة 50مل'],['tester10','تيستر 10مل'],['tester5','تيستر 5مل']]
          .forEach(function (f) { if (p[f[0]] != null) parts.push(f[1] + ': ' + p[f[0]]); });
        if (p.stockRawGrams != null) parts.push(p.stockRawGrams + ' جرام خام');
        if (p.stockAgingMl != null) parts.push(p.stockAgingMl + ' مل تعتيق');
        tr.appendChild(el('td', null, parts.length ? parts.join(' · ') : 'غير مسجل'));
      } else {
        var input = el('input');
        input.type = 'number'; input.min = '0';
        input.value = p.stock != null ? p.stock : '';
        input.placeholder = 'غير محدود';
        input.setAttribute('aria-label', 'مخزون ' + p.name);
        input.style.width = '130px';
        input.addEventListener('change', function () {
          p.stock = input.value === '' ? null : Math.max(0, +input.value);
          p.available = p.stock == null || p.stock > 0;
          MazijStore.saveProducts(products); syncProduct(p); renderStock();
          toast('مخزون ' + p.name + ': ' + (p.stock == null ? 'غير محدود' : p.stock));
        });
        tdQty.appendChild(input); tr.appendChild(tdQty);
        var state = p.stock == null ? 'غير محدود'
          : p.stock === 0 ? 'نفد' : p.stock <= (settings.lowStockThreshold != null ? settings.lowStockThreshold : 3) ? 'قرب يخلص' : 'متوفر';
        tr.appendChild(el('td', p.stock != null && p.stock <= (settings.lowStockThreshold != null ? settings.lowStockThreshold : 3) ? 'stock-low' : null, state));
      }
      body.appendChild(tr);
    });
  }
  document.getElementById('stockSearch').addEventListener('input', renderStock);

  // ---------- الكوبونات ----------
  function renderCoupons() {
    var host = document.getElementById('couponsList');
    host.textContent = '';
    if (!coupons.length) {
      host.appendChild(el('p', null, cloudOn
        ? 'لسه معندكش كوبونات. اعمل أول كوبون من الفورم اللي فوق.'
        : 'الكوبونات هتشتغل بعد ربط الداتا بيز.'));
      return;
    }
    coupons.forEach(function (c) {
      var row = el('div', 'addr-row');
      row.appendChild(el('span', null, c.code + ' — خصم ' +
        (c.type === 'percent' ? c.value + '%' : money(c.value)) +
        (c.minOrder ? ' فوق ' + money(c.minOrder) : '') +
        ' · استُخدم ' + (c.usedCount || 0) + (c.usageLimit ? ' من ' + c.usageLimit : '') +
        (c.expiresAt ? ' · ينتهي ' + c.expiresAt : '') +
        (c.active ? '' : ' · موقوف')));
      var toggle = el('button', 'chip', c.active ? 'إيقاف' : 'تفعيل');
      toggle.type = 'button';
      toggle.addEventListener('click', function () {
        c.active = !c.active;
        if (isCloudAdmin()) cloud.admin.saveCoupon(Object.assign({}, c)).then(renderCoupons);
      });
      row.appendChild(toggle);
      var del = el('button', 'chip', 'حذف');
      del.type = 'button';
      del.addEventListener('click', function () {
        if (!armed(del, 'اضغط تاني للحذف')) return;
        if (isCloudAdmin()) {
          cloud.admin.deleteCoupon(c.code).then(function () {
            coupons = coupons.filter(function (x) { return x.code !== c.code; });
            renderCoupons();
          });
        }
      });
      row.appendChild(del);
      host.appendChild(row);
    });
  }
  document.getElementById('couponForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!isCloudAdmin()) { toast('الكوبونات محتاجة ربط الداتا بيز ودخول الإدارة'); return; }
    var fd = new FormData(e.target);
    var couponCode = MazijSecurity.cap(String(fd.get('code')).trim().toUpperCase(),
      MazijSecurity.limits.coupon);
    if (!/^[A-Z0-9_-]+$/.test(couponCode)) {
      toast('كود الكوبون حروف وأرقام إنجليزية وشرطة بس'); return;
    }
    var couponValue = +fd.get('value');
    if (!(couponValue > 0) ||
        (fd.get('type') === 'percent' && couponValue > 100)) {
      toast('قيمة الخصم لازم تكون أكبر من صفر، والنسبة أقصاها 100%'); return;
    }
    var coupon = {
      code: couponCode,
      type: fd.get('type') === 'fixed' ? 'fixed' : 'percent',
      value: couponValue,
      minOrder: +fd.get('minOrder') || 0,
      expiresAt: fd.get('expiresAt') || null,
      usageLimit: fd.get('usageLimit') ? +fd.get('usageLimit') : null,
      usedCount: 0, active: true
    };
    cloud.admin.saveCoupon(Object.assign({}, coupon)).then(function () {
      coupons = coupons.filter(function (x) { return x.code !== coupon.code; });
      coupons.unshift(coupon);
      e.target.reset(); renderCoupons();
      toast('اتعمل كوبون ' + coupon.code);
    }).catch(function () { toast('إنشاء الكوبون مكملش'); });
  });

  // ---------- العملاء ----------
  var customers = [];
  function loadCustomers() {
    if (!isCloudAdmin()) { renderCustomers(); return; }
    cloud.admin.listCustomers().then(function (list) {
      customers = list; renderCustomers();
    }).catch(function () { toast('تحميل العملاء مكملش'); });
  }
  function renderCustomers() {
    var host = document.getElementById('customersList');
    var q = (document.getElementById('customerSearch').value || '').trim();
    host.textContent = '';
    var list = customers.filter(function (c) {
      return !q || ((c.name || '') + ' ' + (c.phone || '') + ' ' + (c.email || '')).indexOf(q) !== -1;
    });
    document.getElementById('customersEmpty').hidden = list.length > 0;
    list.forEach(function (c) {
      var mine = orders.filter(function (o) { return o.customerUid === c.uid; });
      var spent = mine.filter(function (o) { return o.status !== 'ملغي'; })
        .reduce(function (sum, o) { return sum + orderRevenue(o); }, 0);
      var card = el('div', 'order-card');
      var head = el('div', 'order-head');
      head.appendChild(el('b', null, c.name || 'عميل بدون اسم'));
      head.appendChild(el('span', 'order-status', mine.length + ' طلب · ' + money(spent)));
      card.appendChild(head);
      card.appendChild(el('p', null,
        (c.email || '') + (c.phone ? ' · ' + c.phone : '') +
        (c.createdAt ? ' · مسجل من ' + String(c.createdAt).slice(0, 10) : '')));
      card.appendChild(riskBadge(customerRisk(c)));
      if (c.deleted) card.appendChild(el('p', 'stock-low', 'الحساب ده معطّل/محذوف من قائمة العملاء'));
      var infoBits = [];
      if (c.lastVisit) infoBits.push('آخر زيارة: ' + fmtTime(c.lastVisit));
      if (c.deviceInfo) {
        var dd = c.deviceInfo;
        infoBits.push('الجهاز: ' + [dd.model || dd.type, dd.os, dd.browser,
          dd.screen ? 'شاشة ' + dd.screen : ''].filter(Boolean).join(' · '));
        var cg = geoText(dd.geo); if (cg) infoBits.push(cg);
      }
      if (infoBits.length) card.appendChild(el('p', null, infoBits.join(' · ')));
      var detailHost = el('div');
      var detailBtn = el('button', 'btn small ghost', 'عرض البروفايل الكامل وتعديله');
      detailBtn.type = 'button';
      detailBtn.addEventListener('click', function () {
        if (!detailHost.hidden && detailHost.children.length) { detailHost.hidden = true; return; }
        detailHost.hidden = false;
        detailHost.textContent = 'بنحمّل بيانات العميل…';
        var renderDetail = function (det) {
          detailHost.textContent = '';
          var lines = [];
          lines.push('مسجل من: ' + (c.createdAt ? fmtTime(c.createdAt) : 'غير معروف'));
          lines.push('إجمالي الطلبات: ' + mine.length + ' · إجمالي المشتريات: ' + money(spent));
          mine.slice(0, 10).forEach(function (o) {
            lines.push('طلب ' + o.id + ' — ' + o.status + ' — ' + money(orderRevenue(o)));
          });
          if (det.addresses.length) {
            lines.push('العناوين المحفوظة:');
            det.addresses.forEach(function (a) {
              lines.push('• ' + [a.governorate, a.address].filter(Boolean).join(' — '));
            });
          } else lines.push('مفيش عناوين محفوظة.');
          var favNames = det.favorites.map(function (id) {
            var pr = products.find(function (x) { return x.id === id; });
            return pr ? pr.name : id;
          });
          lines.push('المفضلة: ' + (favNames.length ? favNames.join('، ') : 'فاضية'));
          var viewedNames = (c.viewedProducts || []).map(function (id) {
            var pr = products.find(function (x) { return x.id === id; });
            return pr ? pr.name : id;
          });
          lines.push('آخر منتجات شافها: ' + (viewedNames.length ? viewedNames.join('، ') : 'مفيش'));
          lines.forEach(function (t) { detailHost.appendChild(el('p', null, t)); });
          var editRow = el('div', 'customer-offer-row');
          var nameIn = document.createElement('input');
          nameIn.maxLength = MazijSecurity.limits.name; nameIn.value = c.name || '';
          nameIn.setAttribute('aria-label', 'اسم العميل');
          var emailIn = document.createElement('input'); emailIn.type = 'email';
          emailIn.maxLength = MazijSecurity.limits.email; emailIn.value = c.email || '';
          emailIn.setAttribute('aria-label', 'إيميل العميل');
          var phoneIn = document.createElement('input'); phoneIn.type = 'tel';
          phoneIn.maxLength = MazijSecurity.limits.phone; phoneIn.value = c.phone || '';
          phoneIn.setAttribute('aria-label', 'موبايل العميل');
          [['الاسم', nameIn], ['الإيميل', emailIn], ['الموبايل', phoneIn]].forEach(function (f) {
            var lab = el('label', 'field', f[0]); lab.appendChild(f[1]); editRow.appendChild(lab);
          });
          var saveInfo = el('button', 'btn small', 'حفظ بيانات العميل'); saveInfo.type = 'button';
          saveInfo.addEventListener('click', function () {
            if (emailIn.value.trim() &&
                !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(emailIn.value.trim())) {
              toast('اكتب إيميل صحيح أو سيبه فاضي'); return;
            }
            if (phoneIn.value.trim() &&
                !MazijRisk.validEgyptianMobile(phoneIn.value.replace(/[\s-]/g, ''))) {
              toast('اكتب رقم موبايل مصري صحيح أو سيبه فاضي'); return;
            }
            saveInfo.disabled = true;
            cloud.admin.updateCustomer(c.uid, { name: nameIn.value.trim(),
              email: emailIn.value.trim(), phone: phoneIn.value.trim() })
              .then(function () {
                c.name = nameIn.value.trim(); c.email = emailIn.value.trim();
                c.phone = phoneIn.value.trim();
                toast('اتحفظت بيانات ' + (c.name || 'العميل')); renderCustomers();
              }).catch(function () { saveInfo.disabled = false; toast('الحفظ مكملش'); });
          });
          editRow.appendChild(saveInfo);
          var toggleDel = el('button', 'btn small ghost', c.deleted ? 'إعادة تفعيل العميل' : 'تعطيل العميل');
          toggleDel.type = 'button';
          toggleDel.addEventListener('click', function () {
            cloud.admin.setCustomerDeleted(c.uid, !c.deleted).then(function () {
              c.deleted = !c.deleted;
              toast(c.deleted ? 'اتعطّل العميل' : 'رجع العميل مفعّل');
              renderCustomers();
            }).catch(function () { toast('مكملش، حاول تاني'); });
          });
          editRow.appendChild(toggleDel);
          detailHost.appendChild(editRow);
        };
        if (isCloudAdmin() && cloud.admin.customerDetails) {
          cloud.admin.customerDetails(c.uid).then(renderDetail)
            .catch(function () { renderDetail({ addresses: c.addresses || [], favorites: c.favorites || [] }); });
        } else renderDetail({ addresses: c.addresses || [], favorites: c.favorites || [] });
      });
      card.appendChild(detailBtn);
      detailHost.hidden = true;
      card.appendChild(detailHost);
      var row = el('div', 'customer-offer-row');
      var pctLabel = el('label', 'field', 'خصم خاص %');
      var pct = document.createElement('input');
      pct.type = 'number'; pct.min = '0'; pct.max = '90';
      pct.value = c.discountPercent || 0;
      pct.setAttribute('aria-label', 'نسبة الخصم الخاص');
      pctLabel.appendChild(pct);
      var noteLabel = el('label', 'field', 'عرض خاص (يظهر للعميل في حسابه)');
      var note = document.createElement('input');
      note.type = 'text'; note.maxLength = 300; note.value = c.offerNote || '';
      note.placeholder = 'مثال: توصيل مجاني لطلبك الجاي';
      note.setAttribute('aria-label', 'نص العرض الخاص');
      noteLabel.appendChild(note);
      var save = el('button', 'btn small', 'حفظ');
      save.type = 'button';
      save.addEventListener('click', function () {
        if (!isCloudAdmin()) return;
        save.disabled = true;
        cloud.admin.setCustomerOffer(c.uid, Math.min(90, Math.max(0, +pct.value || 0)), note.value.trim())
          .then(function () {
            c.discountPercent = +pct.value || 0; c.offerNote = note.value.trim();
            toast('اتحفظ العرض الخاص لـ' + (c.name || 'العميل'));
          })
          .catch(function () { toast('الحفظ مكملش'); })
          .then(function () { save.disabled = false; });
      });
      var del = el('button', 'btn ghost small danger', 'حذف العميل');
      del.type = 'button';
      del.addEventListener('click', function () {
        if (!isCloudAdmin()) return;
        if (del.dataset.armed !== '1') {
          del.dataset.armed = '1'; del.textContent = 'اضغط تاني للتأكيد';
          setTimeout(function () { del.dataset.armed = ''; del.textContent = 'حذف العميل'; }, 3000);
          return;
        }
        del.disabled = true;
        cloud.admin.deleteCustomer(c.uid).then(function () {
          customers = customers.filter(function (x) { return x.uid !== c.uid; });
          renderCustomers();
          toast('اتحذف ' + (c.name || 'العميل') + ' من قائمة العملاء');
        }).catch(function () { del.disabled = false; toast('الحذف مكملش'); });
      });
      row.appendChild(pctLabel); row.appendChild(noteLabel); row.appendChild(save); row.appendChild(del);
      card.appendChild(row);
      host.appendChild(card);
    });
  }
  document.getElementById('customerSearch').addEventListener('input', renderCustomers);


  var statsEvents = [], onlineNow = [], unwatchPresence = null, unwatchAnalytics = null;
  var PAGE_AR = {'index.html':'الصفحة الرئيسية','perfumes.html':'العطور','watches.html':'الساعات',
    'glasses.html':'النظارات','wallets.html':'المحافظ','perfume-guide.html':'دليل العطور',
    'account.html':'حسابي وطلباتي','contact.html':'تواصل معنا','admin.html':'لوحة التحكم'};
  var ACTION_AR = {pageview:'دخل صفحة',product_view:'شاف منتج',add_to_cart:'ضاف للسلة',
    checkout_start:'بدأ طلب',order:'أكد طلب',login:'سجل دخول'};
  function pageAr(e) { return e.pageTitle || PAGE_AR[e.page] || e.page || ''; }
  function personAr(e) {
    if (e.personName && e.personName !== 'زائر') return e.personName;
    if (e.uid) {
      var c = customers.find(function (x) { return x.uid === e.uid; });
      if (c && c.name) return c.name;
      return 'عميل مسجل';
    }
    return 'زائر';
  }
  function geoText(g) {
    if (!g) return '';
    var where = [g.city, g.region, g.country].filter(Boolean).join('، ');
    return where ? 'الموقع التقريبي: ' + where + (g.isp ? ' · الشبكة: ' + g.isp : '') : '';
  }
  function deviceText(e) {
    var d = e.deviceInfo;
    if (d) return [d.model || d.type, d.os, d.browser, d.screen ? 'شاشة ' + d.screen : '']
      .filter(Boolean).join(' · ');
    return e.device || '';
  }
  function personMeta(e) {
    var bits = [];
    var phone = e.personPhone || '';
    if (!phone && e.uid) { var c = customers.find(function (x){return x.uid===e.uid;}); if (c) phone = c.phone || ''; }
    if (phone) bits.push(phone);
    if (e.personEmail) bits.push(e.personEmail);
    var dev = deviceText(e); if (dev) bits.push(dev);
    var geo = geoText(e.geo); if (geo) bits.push(geo);
    if (e.sourceLabel || e.source) bits.push('جاي من: ' + (e.sourceLabel || e.source));
    if (e.sessionStart) bits.push('دخل من ' + fmtTime(e.sessionStart));
    if (e.pagesViewed) bits.push('شاف ' + e.pagesViewed + ' صفحة في الجلسة');
    return bits.join(' · ');
  }
  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.toLocaleDateString('ar-EG') + ' ' + d.toLocaleTimeString('ar-EG', {hour:'2-digit',minute:'2-digit'});
  }
  function loadStats() {
    renderStatsTab();
    if (isCloudAdmin()) {
      cloud.admin.listCustomers().then(function (list) { customers = list; renderStatsTab(); }).catch(function () {});
      if (!unwatchAnalytics && cloud.admin.watchAnalytics) {
        unwatchAnalytics = cloud.admin.watchAnalytics(function (list) {
          statsEvents = list;
          if (!document.getElementById('tab-stats').hidden) renderStatsTab();
        });
      } else {
        cloud.admin.listAnalytics().then(function (list) { statsEvents = list; renderStatsTab(); }).catch(function () {});
      }
    }
  }
  function renderActivity() {
    var onlineHost = document.getElementById('onlineList');
    if (onlineHost) {
      onlineHost.textContent = '';
      if (!onlineNow.length) onlineHost.appendChild(el('p', null, 'مفيش حد موجود في الموقع دلوقتي.'));
      onlineNow.forEach(function (o) {
        var row = el('div', 'activity-row online');
        row.appendChild(el('strong', null, personAr(o)));
        row.appendChild(el('span', null, (o.action || 'موجود دلوقتي في: ' + pageAr(o)) + ' — الصفحة: ' + pageAr(o)));
        row.appendChild(el('small', null, personMeta(o)));
        onlineHost.appendChild(row);
      });
    }
    var feed = document.getElementById('activityFeed');
    if (!feed) return;
    var q = (document.getElementById('activitySearch') || {}).value || '';
    var f = (document.getElementById('activityFilter') || {}).value || 'all';
    feed.textContent = '';
    var rows = statsEvents.filter(function (e) {
      if (f !== 'all' && e.type !== f) return false;
      if (!q) return true;
      var hay = [personAr(e), e.personPhone, pageAr(e), e.productName, ACTION_AR[e.type], e.orderId].join(' ');
      return hay.indexOf(q) !== -1;
    }).slice(0, 200);
    if (!rows.length) { feed.appendChild(el('p', null, 'لسه مفيش نشاط مطابق.')); return; }
    rows.forEach(function (e) {
      var row = el('div', 'activity-row');
      var what = (ACTION_AR[e.type] || e.type) +
        (e.productName ? ': ' + e.productName : '') +
        (e.type === 'pageview' || e.type === 'checkout_start' ? ': ' + pageAr(e) : '') +
        (e.orderId ? ' رقم ' + e.orderId : '');
      row.appendChild(el('strong', null, personAr(e)));
      row.appendChild(el('span', null, what));
      row.appendChild(el('small', null, [fmtTime(e.createdAt), personMeta(e), pageAr(e)].filter(Boolean).join(' · ')));
      if (e.docId) {
        var delA = el('button', 'btn ghost small danger', 'حذف'); delA.type = 'button';
        delA.setAttribute('aria-label', 'حذف هذا النشاط من السجل');
        delA.addEventListener('click', function () {
          if (delA.dataset.armed !== '1') { delA.dataset.armed = '1'; delA.textContent = 'اضغط تاني للحذف'; setTimeout(function(){ delA.dataset.armed=''; delA.textContent='حذف'; }, 3000); return; }
          delA.disabled = true;
          cloud.admin.deleteActivity(e.docId).then(function () {
            statsEvents = statsEvents.filter(function (x) { return x.docId !== e.docId; });
            renderStatsTab(); toast('اتحذف النشاط من السجل');
          }).catch(function () { delA.disabled = false; toast('الحذف مكملش'); });
        });
        row.appendChild(delA);
      }
      feed.appendChild(row);
    });
  }
  var clearAct = document.getElementById('clearActivity');
  if (clearAct) clearAct.addEventListener('click', function () {
    if (!isCloudAdmin()) return;
    if (clearAct.dataset.armed !== '1') { clearAct.dataset.armed = '1'; clearAct.textContent = 'اضغط تاني لحذف السجل كله نهائيًا'; setTimeout(function(){ clearAct.dataset.armed=''; clearAct.textContent='حذف سجل النشاط كله'; }, 3500); return; }
    clearAct.disabled = true;
    cloud.admin.clearActivity().then(function () {
      statsEvents = []; renderStatsTab(); toast('اتحذف سجل النشاط كله');
    }).catch(function () { toast('حذف السجل مكملش'); })
      .then(function () { clearAct.disabled = false; clearAct.dataset.armed=''; clearAct.textContent='حذف سجل النشاط كله'; });
  });
  ['activitySearch','activityFilter'].forEach(function (id) {
    var n = document.getElementById(id);
    if (n) n.addEventListener('input', renderActivity);
    if (n) n.addEventListener('change', renderActivity);
  });
  function topList(hostId, counts) {
    var host = document.getElementById(hostId); host.textContent = '';
    var rows = Object.keys(counts).map(function (k) { return { k: k, n: counts[k] }; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 10);
    if (!rows.length) { host.appendChild(el('p', null, 'لسه مفيش بيانات.')); return; }
    rows.forEach(function (r) {
      var d = el('div', 'stat'); d.appendChild(el('b', null, String(r.n)));
      d.appendChild(el('span', null, r.k)); host.appendChild(d);
    });
  }
  function renderStatsTab() {
    var now = new Date(), today = now.toISOString().slice(0, 10);
    var weekAgo = new Date(now - 7 * 864e5).toISOString();
    function visitors(list) {
      var s = {}; list.forEach(function (e) { if (e.visitorId) s[e.visitorId] = 1; });
      return Object.keys(s).length;
    }
    var pv = statsEvents.filter(function (e) { return e.type === 'pageview'; });
    var grid = document.getElementById('statsGrid'); if (!grid) return;
    grid.textContent = '';
    [['موجود دلوقتي', String(onlineNow.length)],
     ['زوار النهارده', String(visitors(pv.filter(function (e) { return e.day === today; })))],
     ['زوار آخر 7 أيام', String(visitors(pv.filter(function (e) { return e.createdAt >= weekAgo; })))],
     ['إجمالي الزوار', String(visitors(pv))],
     ['مشاهدات صفحات', String(pv.length)],
     ['جلسات', String(visitors(statsEvents.map(function (e) { return { visitorId: e.sessionId }; })))]
    ].forEach(function (r) {
      var d = el('div', 'stat'); d.appendChild(el('b', null, r[1]));
      d.appendChild(el('span', null, r[0])); grid.appendChild(d);
    });
    var pages = {}, prods = {}, sources = {};
    pv.forEach(function (e) {
      pages[pageAr(e)] = (pages[pageAr(e)] || 0) + 1;
      sources[e.source || 'direct'] = (sources[e.source || 'direct'] || 0) + 1;
    });
    statsEvents.filter(function (e) { return e.type === 'product_view'; })
      .forEach(function (e) { prods[e.productName || e.productId] = (prods[e.productName || e.productId] || 0) + 1; });
    topList('statsPages', pages); topList('statsProducts', prods); topList('statsSources', sources);
    var funnel = {};
    [['زيارة', pv.length],
     ['شاف منتج', statsEvents.filter(function (e) { return e.type === 'product_view'; }).length],
     ['ضاف للسلة', statsEvents.filter(function (e) { return e.type === 'add_to_cart'; }).length],
     ['بدأ طلب', statsEvents.filter(function (e) { return e.type === 'checkout_start'; }).length],
     ['أكد طلب', statsEvents.filter(function (e) { return e.type === 'order'; }).length]
    ].forEach(function (r) { funnel[r[0]] = r[1]; });
    topList('statsFunnel', funnel);
    renderActivity();
  }

  // ---------- آراء العملاء ----------
  function loadReviewsAdmin() {
    var host = document.getElementById('reviewsAdminList');
    if (!host || !isCloudAdmin()) return;
    cloud.admin.listReviews().then(function (list) {
      host.textContent = '';
      if (!list.length) { host.appendChild(el('p', null, 'لسه مفيش آراء منشورة.')); return; }
      list.forEach(function (r) {
        var row = el('div', 'activity-row');
        row.appendChild(el('strong', null, (r.name || '') + ' — ' + (r.stars || 5) + ' نجوم'));
        row.appendChild(el('span', null, r.text || ''));
        if (r.image && MazijSecurity.safeImageUrl(r.image)) { var th = el('img'); th.src = MazijSecurity.safeImageUrl(r.image); th.alt = 'صورة رأي عميل'; th.style.cssText = 'width:90px;border-radius:10px'; row.appendChild(th); }
        var del = el('button', 'btn ghost small danger', 'حذف الرأي'); del.type = 'button';
        del.addEventListener('click', function () {
          cloud.admin.deleteReview(r.id).then(loadReviewsAdmin).catch(function () { toast('الحذف مكملش'); });
        });
        row.appendChild(del); host.appendChild(row);
      });
    }).catch(function () {});
  }
  var maintenanceOn = null; // null = لسه بنحمّل الحالة الحقيقية
  function renderMaintenance() {
    var st = document.getElementById('maintenanceStatus');
    var btn = document.getElementById('maintenanceToggle');
    if (!st || !btn) return;
    if (maintenanceOn === null) {
      st.textContent = 'بنحمّل حالة وضع الصيانة…';
      btn.textContent = '…'; btn.disabled = true; return;
    }
    btn.disabled = false;
    st.textContent = maintenanceOn ? 'وضع الصيانة شغال دلوقتي — الموقع مقفول للزوار' : 'وضع الصيانة مقفول — الموقع مفتوح للكل';
    btn.textContent = maintenanceOn ? 'قفل وضع الصيانة وفتح الموقع' : 'تفعيل وضع الصيانة';
    btn.dataset.armed = '';
  }
  function loadMaintenance() {
    if (!isCloudAdmin() || !cloud.watchMaintenance) return;
    cloud.watchMaintenance(function (on) { maintenanceOn = on; renderMaintenance(); });
  }
  var maintBtn = document.getElementById('maintenanceToggle');
  if (maintBtn) maintBtn.addEventListener('click', function () {
    if (!isCloudAdmin() || maintenanceOn === null) return;
    var target = !maintenanceOn;
    if (maintBtn.dataset.armed !== '1') {
      maintBtn.dataset.armed = '1';
      maintBtn.textContent = target ? 'اضغط تاني لتأكيد تفعيل وضع الصيانة' : 'اضغط تاني لتأكيد قفل وضع الصيانة';
      setTimeout(renderMaintenance, 3500);
      return;
    }
    maintBtn.disabled = true;
    cloud.admin.saveSettings({ maintenance: target }).then(function () {
      maintenanceOn = target; renderMaintenance();
      toast(target ? 'تم تفعيل وضع الصيانة' : 'تم قفل وضع الصيانة');
    }).catch(function () { toast('الحفظ مكملش'); renderMaintenance(); });
  });
  var reviewForm = document.getElementById('reviewForm');
  if (reviewForm) reviewForm.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!isCloudAdmin()) return;
    var fd = new FormData(reviewForm);
    var file = fd.get('image');
    var reviewName = MazijSecurity.cap(String(fd.get('name') || '').trim(),
      MazijSecurity.limits.reviewName);
    var reviewText = MazijSecurity.cap(String(fd.get('text') || '').trim(),
      MazijSecurity.limits.reviewText);
    if (!reviewName) { toast('اكتب اسم العميل'); return; }
    var save = function (image) {
      if (!image && !reviewText) { toast('اكتب نص الرأي أو ارفع صورة'); return; }
      cloud.admin.saveReview({ name: reviewName,
        stars: Math.max(1, Math.min(5, +fd.get('stars') || 5)),
        text: reviewText, image: image || '', approved: true, createdAt: new Date().toISOString() })
        .then(function () { reviewForm.reset(); var pv=document.getElementById('reviewPreview'); if(pv)pv.hidden=true; loadReviewsAdmin(); toast('اتنشر رأي العميل'); })
        .catch(function () { toast('نشر الرأي مكملش'); });
    };
    if (file && file.size) {
      MazijSecurity.validateImageFile(file).then(function (check) {
        if (!check.ok) { toast(MazijSecurity.imageErrorAr(check.error)); return; }
        var img = new Image();
        var objUrl = URL.createObjectURL(file);
        img.onload = function () {
          URL.revokeObjectURL(objUrl);
          if (img.width * img.height > 40000000) {
            toast('الصورة أبعادها كبيرة أوي، اختار صورة أصغر'); return;
          }
          var scale = Math.min(1, 800 / Math.max(img.width, img.height));
          var cv = document.createElement('canvas');
          cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          save(cv.toDataURL('image/jpeg', 0.72));
        };
        img.onerror = function () {
          URL.revokeObjectURL(objUrl); toast('الصورة مكملتش');
        };
        img.src = objUrl;
      });
    } else save('');
  });

  // ---------- التقارير ----------
  function orderRevenue(o) {
    var t = o.totals || {};
    return (t.net != null ? t.net : (t.subtotal || 0) - (t.discount || 0)) + (t.shipping || 0);
  }
  function renderReports() {
    var valid = orders.filter(function (o) { return o.status !== 'ملغي'; });
    var now = new Date();
    var today = valid.filter(function (o) {
      return new Date(o.createdAt).toDateString() === now.toDateString();
    });
    var month = valid.filter(function (o) {
      var d = new Date(o.createdAt);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    function sum(list) { return list.reduce(function (s, o) { return s + orderRevenue(o); }, 0); }
    var grid = document.getElementById('reportGrid');
    grid.textContent = '';
    [['مبيعات النهارده', money(sum(today)) + ' · ' + today.length + ' طلب'],
     ['مبيعات الشهر', money(sum(month)) + ' · ' + month.length + ' طلب'],
     ['إجمالي المبيعات', money(sum(valid)) + ' · ' + valid.length + ' طلب'],
     ['طلبات جديدة مستنية', String(orders.filter(function (o) { return o.status === 'تم طلبه' && !o.seen; }).length)]
    ].forEach(function (r) {
      var d = el('div', 'stat');
      d.appendChild(el('b', null, r[1]));
      d.appendChild(el('span', null, r[0]));
      grid.appendChild(d);
    });
    var counts = {};
    valid.forEach(function (o) {
      (o.items || []).forEach(function (c) { counts[c.name] = (counts[c.name] || 0) + c.qty; });
    });
    var top = Object.keys(counts).map(function (name) {
      return { name: name, qty: counts[name] };
    }).sort(function (a, b) { return b.qty - a.qty; }).slice(0, 10);
    var topHost = document.getElementById('topProducts');
    topHost.textContent = '';
    if (!top.length) topHost.appendChild(el('p', null, 'لسه مفيش مبيعات.'));
    top.forEach(function (r, i) {
      topHost.appendChild(el('p', null, (i + 1) + '. ' + r.name + ' — اتباع ' + r.qty));
    });
    var low = products.filter(function (p) { return p.stock != null && p.stock <= 3; });
    var lowHost = document.getElementById('lowStock');
    lowHost.textContent = '';
    if (!low.length) lowHost.appendChild(el('p', null, 'مفيش منتجات قربت تخلص.'));
    low.forEach(function (p) {
      lowHost.appendChild(el('p', 'stock-low', p.name + ' — باقي ' + p.stock));
    });
  }


  // ---------- الأدمنز ----------
  function adminRow(label, value, onRemove) {
    var row = el('div', 'addr-row' + (onRemove ? '' : ' admin-row-main'));
    row.appendChild(el('span', null, label + ': ' + value));
    if (onRemove) {
      var del = el('button', 'chip', 'حذف');
      del.type = 'button';
      del.setAttribute('aria-label', 'إزالة الأدمن ' + value);
      del.addEventListener('click', function () {
        if (!armed(del, 'اضغط تاني للإزالة')) return;
        onRemove();
      });
      row.appendChild(del);
    } else {
      row.appendChild(el('span', 'order-status', 'الأدمن الرئيسي — مايتشالش'));
    }
    return row;
  }
  function saveAdminsList(list, doneMsg) {
    cloud.admin.saveAdmins(list).then(function () {
      renderAdmins();
      toast(doneMsg);
    }).catch(function () { toast('حفظ قائمة الأدمنز مكملش'); });
  }
  function renderAdmins() {
    var host = document.getElementById('adminsList');
    if (!host || !cloudOn) return;
    var list = cloud.admins();
    var mainAdmin = cloud.isMainAdmin();
    host.textContent = '';
    host.appendChild(adminRow('إيميل', cloud.mainAdminEmail(), null));
    [['adminEmails', 'إيميل'], ['adminPhones', 'موبايل'], ['adminUids', 'UID']]
      .forEach(function (pair) {
        list[pair[0]].forEach(function (value) {
          host.appendChild(adminRow(pair[1], value, mainAdmin ? function () {
            var next = cloud.admins();
            next[pair[0]] = next[pair[0]].filter(function (x) { return x !== value; });
            saveAdminsList(next, 'اتشال ' + value + ' من الأدمنز');
          } : null));
        });
      });
    if (!list.adminEmails.length && !list.adminPhones.length && !list.adminUids.length) {
      host.appendChild(el('p', null, 'لسه مفيش أدمنز تانيين غير الأدمن الرئيسي.'));
    }
    document.getElementById('addAdminForm').hidden = !mainAdmin;
    document.getElementById('adminsHint').textContent = mainAdmin
      ? 'ضيف الأدمن بإيميله (جوجل أو إيميل وكلمة سر) أو رقم موبايله اللي هيعمل بيه حسابه، أو الـUID اللي بيظهر له لو دخل وهو مش أدمن. الإزالة بتقفل دخوله على طول.'
      : 'إنت أدمن، بس إضافة وإزالة الأدمنز للأدمن الرئيسي بس.';
  }
  document.getElementById('addAdminForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!cloud.isMainAdmin()) { toast('إضافة الأدمنز للأدمن الرئيسي بس'); return; }
    var id = MazijSecurity.cap(
      String(new FormData(e.target).get('identifier') || '').trim(),
      MazijSecurity.limits.email);
    var list = cloud.admins();
    var phone = cloud.normPhone(id);
    if (id.indexOf('@') !== -1) {
      var email = id.toLowerCase();
      if (email === cloud.mainAdminEmail()) { toast('ده الأدمن الرئيسي أصلًا'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('اكتب إيميل صحيح'); return; }
      if (list.adminEmails.indexOf(email) !== -1) { toast('الإيميل ده أدمن أصلًا'); return; }
      list.adminEmails.push(email);
    } else if (/^01[0-9]{9}$/.test(phone) && /^[+0-9\s-]+$/.test(id)) {
      if (list.adminPhones.indexOf(phone) !== -1) { toast('الرقم ده أدمن أصلًا'); return; }
      list.adminPhones.push(phone);
    } else if (/^[A-Za-z0-9_-]{10,}$/.test(id)) {
      if (list.adminUids.indexOf(id) !== -1) { toast('الـUID ده أدمن أصلًا'); return; }
      list.adminUids.push(id);
    } else {
      toast('اكتب إيميل صحيح أو رقم موبايل من 11 رقم أو UID'); return;
    }
    e.target.reset();
    saveAdminsList(list, 'اتضاف أدمن جديد: ' + id);
  });

  // ---------- رفع المنتجات للداتا بيز + مزامنة حية ----------
  document.getElementById('seedBtn').addEventListener('click', function () {
    if (!isCloudAdmin()) return;
    var btn = this;
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1';
      btn.textContent = 'اضغط تاني لتأكيد الرفع';
      setTimeout(function () {
        delete btn.dataset.armed;
        btn.textContent = 'رفع المنتجات الحالية للداتا بيز';
      }, 5000);
      return;
    }
    delete btn.dataset.armed;
    btn.disabled = true; btn.textContent = 'بنرفع…';
    // الرفع يدمج كتالوج الموقع الحالي (أسماء/صور/موديلات) مع أسعار ومخزون الداشبورد
    var byId = {};
    products.forEach(function (p) { byId[p.id] = p; });
    var list = window.MAZIJ_SEED.products.map(function (seed, i) {
      var cur = byId[seed.id] || {};
      var merged = Object.assign({}, cur, { sort: i }, seed);
      // بنية الكتالوج من الموقع دائمًا: الاسم والقسم والتصنيف الفرعي والصور والموديلات ونوتات العطور
      ['name','section','sub','type','details','images','options','prices','notes'].forEach(function (k) {
        if (seed[k] !== undefined) merged[k] = seed[k]; else delete merged[k];
      });
      // أسعار ومخزون الداشبورد محفوظة كما هي
      ['price','prices','available','stock','stockRawGrams','stockAgingMl','bottles30','bottles50','bottles100','sample30','sample50','tester10','tester5']
        .forEach(function (k) { if (cur[k] !== undefined) merged[k] = cur[k]; });
      return merged;
    });
    cloud.admin.seedProducts(list, sections, Object.assign({}, settings, {
      offerText: 'خصم 10% محسوب في أسعار كل المنتجات — التوصيل من يوم إلى 3 أيام لكل المحافظات',
      policyText: 'الاستبدال والاسترجاع خلال 14 يوم من الاستلام للمنتج المقفول بحالته الأصلية، واستبدال فوري للمنتج المعيب، بالتواصل معنا على واتساب.'
    })).then(function () {
      products = list; MazijStore.saveProducts(list);
      renderProducts(); renderStats();
      btn.disabled = false; btn.textContent = 'رفع المنتجات الحالية للداتا بيز';
      toast('اترفعت المنتجات للداتا بيز بنجاح');
      var st = document.getElementById('seedStatus');
      if (st) { st.textContent = 'اترفعت المنتجات للداتا بيز بنجاح'; setTimeout(function () { st.textContent = ''; }, 2000); }
    }).catch(function (err) {
      btn.disabled = false; btn.textContent = 'رفع المنتجات الحالية للداتا بيز';
      var msg = 'الرفع مكملش: ' + ((err && (err.code || err.message)) || 'خطأ غير معروف');
      toast(msg);
      var st = document.getElementById('seedStatus');
      if (st) { st.textContent = msg; setTimeout(function () { st.textContent = ''; }, 2000); }
    });
  });
  var adminDataStarted = false;
  var unwatchOrders = null;
  function stopAdminData() {
    if (unwatchOrders) { unwatchOrders(); unwatchOrders = null; }
    if (unwatchPresence) { unwatchPresence(); unwatchPresence = null; }
    if (unwatchAnalytics) { unwatchAnalytics(); unwatchAnalytics = null; }
    adminDataStarted = false;
    seenOrderIds = null;
  }
  function startAdminData() {
    if (!cloudOn || adminDataStarted || !cloud.isAdmin()) return;
    adminDataStarted = true;
    unwatchPresence = cloud.admin.watchPresence(function (online) {
      onlineNow = online;
      var elx = document.getElementById('statOnline');
      if (elx) elx.textContent = String(online.length);
      if (!document.getElementById('tab-stats').hidden) renderStatsTab();
    });
    unwatchOrders = cloud.admin.watchOrders(function (list) {
        var ids = list.map(function (o) { return o.id; });
        if (seenOrderIds) {
          list.filter(function (o) {
            return seenOrderIds.indexOf(o.id) === -1 && o.status === 'تم طلبه';
          }).forEach(function (o) { toast('طلب جديد ' + o.id + ' من ' + o.customer.name); });
        }
        seenOrderIds = ids;
        orders = list;
        renderStats();
        if (!document.getElementById('tab-orders').hidden) renderOrders();
        if (!document.getElementById('tab-reports').hidden) renderReports();
    });
    cloud.admin.listCoupons().then(function (list) {
        coupons = list; renderCoupons();
    }).catch(function () {});
    cloud.productsReady.then(function () {
        products = MazijStore.getProducts();
        sections = MazijStore.getSections();
      renderProducts(); renderSections(); renderStats();
    });
  }

  renderProducts();
  renderSections();
  renderStats();
})();
