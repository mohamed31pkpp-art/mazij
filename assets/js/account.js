// صفحة حساب العميل: طلبات، عناوين، مفضلة.
(function () {
  'use strict';
  var host = document.getElementById('accountHost');
  var UI = window.MazijUI;
  var el = UI.el, money = UI.money;

  function card(title) {
    var c = el('section', 'account-card');
    c.appendChild(el('h2', null, title));
    return c;
  }

  // تتبع الطلب زي أمازون: عنوان المرحلة الحالي كبير، رسالة تحتها،
  // وخط أفقي بدوائر وعلامات صح والمراحل اللي خلصت مليانة دهبي.
  function statusTrack(status) {
    var stages = MazijCloud.orderStages || ['تم طلبه', 'تم استلام الطلب', 'تم الشحن', 'خرج للتوصيل', 'تم التوصيل'];
    var info = MazijCloud.stageInfo ? MazijCloud.stageInfo(status)
      : { title: MazijCloud.statusAr(status), message: '', index: stages.indexOf(MazijCloud.statusAr(status)) };
    var wrap = el('div', 'track-box');
    if (info.title === 'ملغي') {
      wrap.appendChild(el('h3', 'track-title', 'الطلب ملغي'));
      wrap.appendChild(el('p', 'track-msg', info.message || 'الطلب ده اتلغى.'));
      return wrap;
    }
    var idx = Math.max(0, info.index);
    wrap.appendChild(el('h3', 'track-title', info.title));
    if (info.message) wrap.appendChild(el('p', 'track-msg', info.message));
    var track = el('div', 'track-line');
    track.setAttribute('role', 'list');
    track.setAttribute('aria-label', 'مراحل الطلب: ' + info.title);
    stages.forEach(function (st, i) {
      var step = el('div', 'track-step' + (i <= idx ? ' done' : '') + (i === idx ? ' current' : ''));
      step.setAttribute('role', 'listitem');
      var dot = el('span', 'track-dot');
      if (i <= idx) dot.appendChild(UI.icon('ri-check-line'));
      step.appendChild(dot);
      step.appendChild(el('span', 'track-label', st));
      track.appendChild(step);
    });
    wrap.appendChild(track);
    return wrap;
  }
  function renderTracking(parent) {
    var c = card('تابع طلبك');
    c.id = 'track';
    c.appendChild(el('p', null, 'لو طلبت كضيف، اكتب رقم الطلب ورقم موبايلك وهتشوف حالة طلبك.'));
    var form = el('form', 'form-grid');
    var idLabel = el('label', 'field', 'رقم الطلب');
    var idInput = el('input'); idInput.placeholder = 'MZ-XXXXXX'; idInput.required = true;
    idInput.maxLength = MazijSecurity.limits.orderId; idInput.autocomplete = 'off';
    idInput.autocomplete = 'off'; idLabel.appendChild(idInput); form.appendChild(idLabel);
    var phLabel = el('label', 'field', 'رقم الموبايل');
    var phInput = el('input'); phInput.type = 'tel'; phInput.inputMode = 'tel';
    phInput.placeholder = '01xxxxxxxxx'; phInput.required = true;
    phInput.maxLength = MazijSecurity.limits.phone; phInput.autocomplete = 'tel';
    phLabel.appendChild(phInput); form.appendChild(phLabel);
    var wrap = el('div');
    var btn = el('button', 'btn small', 'تابع الطلب'); btn.type = 'submit';
    wrap.appendChild(btn); form.appendChild(wrap);
    var result = el('div', 'track-result');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!/^[A-Za-z0-9-]{3,32}$/.test(idInput.value.trim()) ||
          !MazijRisk.validEgyptianMobile(phInput.value.replace(/[\s-]/g, ''))) {
        result.textContent = 'اكتب رقم طلب صحيح ورقم موبايل مصري صحيح من 11 رقم';
        return;
      }
      result.textContent = 'بندوّر على طلبك…';
      MazijCloud.ready.then(function () {
        return MazijCloud.trackOrder(idInput.value, phInput.value);
      }).then(function (o) {
        result.textContent = '';
        var row = el('div', 'order-row');
        var head = el('div', 'head');
        head.appendChild(el('span', null, 'طلب ' + o.id));
        head.appendChild(el('span', 'status-chip', MazijCloud.statusAr(o.status || 'تم طلبه')));
        row.appendChild(head);
        row.appendChild(statusTrack(o.status));
        (o.items || []).forEach(function (i) {
          row.appendChild(el('p', null, '• ' + i.name + (i.variant ? ' (' + i.variant + ')' : '') + ' × ' + i.qty));
        });
        row.appendChild(el('p', null, 'الإجمالي: ' + money(o.total || 0) +
          ' — الديبوزيت: ' + money(o.deposit || 0) +
          ' — الباقي عند الاستلام: ' + money(o.remaining || 0)));
        row.appendChild(el('p', null, 'التوصيل من يوم إلى 3 أيام لكل المحافظات.'));
        result.appendChild(row);
      }).catch(function (err) {
        result.textContent = (err && err.message) || 'حصلت مشكلة، حاول تاني';
      });
    });
    c.appendChild(form);
    c.appendChild(result);
    parent.appendChild(c);
  }
  function renderNotifications(parent) {
    var c = card('إشعاراتي');
    c.id = 'notifications';
    var actions = el('div', 'notif-actions');
    var readAll = el('button', 'btn small ghost', 'تعليم الكل كمقروء');
    var delAll = el('button', 'btn small ghost danger', 'حذف كل الإشعارات');
    readAll.type = 'button'; delAll.type = 'button';
    actions.appendChild(readAll); actions.appendChild(delAll);
    c.appendChild(actions);
    var body = el('div', null, 'بنحمّل إشعاراتك…');
    c.appendChild(body);
    parent.appendChild(c);
    var notifList = null, orderList = null, cleanedKey = '', current = [];
    function refreshAfter(promise, msg) {
      promise.then(function () { if (msg) UI.toast(msg); })
        .catch(function () { UI.toast('مكملش، حاول تاني'); });
    }
    readAll.addEventListener('click', function () {
      if (!current.length) return;
      refreshAfter(MazijCloud.markNotificationsRead(current), 'اتعلمت كل الإشعارات كمقروءة');
    });
    delAll.addEventListener('click', function () {
      if (!current.length) return;
      if (!delAll.dataset.armed) {
        delAll.dataset.armed = '1'; delAll.textContent = 'متأكد؟ اضغط تاني لحذف الكل';
        setTimeout(function () { delete delAll.dataset.armed; delAll.textContent = 'حذف كل الإشعارات'; }, 4000);
        return;
      }
      delete delAll.dataset.armed; delAll.textContent = 'حذف كل الإشعارات';
      refreshAfter(MazijCloud.deleteNotifications(current), 'اتحذفت كل الإشعارات');
    });
    function draw() {
      if (!notifList) return;
      var list = notifList;
      if (orderList) {
        var live = {};
        orderList.forEach(function (o) { live[o.id] = true; });
        // إشعار طلب اتحذف (من العميل أو الأدمن) يختفي فورًا من العرض
        // ويتمسح من القاعدة في الخلفية.
        var orphans = list.filter(function (n) { return n.orderId && !live[n.orderId]; });
        list = list.filter(function (n) { return !n.orderId || live[n.orderId]; });
        var key = orphans.map(function (n) { return n.id; }).join(',');
        if (key && key !== cleanedKey) {
          cleanedKey = key;
          MazijCloud.deleteNotifications(orphans).catch(function () {});
        }
      }
      current = list;
      body.textContent = '';
      var unread = list.filter(function (n) { return !n.read; }).length;
      readAll.disabled = !list.length; delAll.disabled = !list.length;
      if (unread) body.appendChild(el('p', 'stock-low', 'عندك ' + unread + ' إشعار غير مقروء'));
      if (!list.length) {
        body.appendChild(el('p', null, 'لسه مفيش إشعارات. تأكيد طلبك وتغيير حالته هيوصلوك هنا.'));
        return;
      }
      list.forEach(function (n) {
        var row = el('div', 'order-row' + (n.read ? '' : ' notif-unread'));
        row.appendChild(el('p', null, n.text || ''));
        if (n.orderId) row.appendChild(el('small', null, 'طلب ' + n.orderId + ' — ' + n.status));
        var when = n.updatedAt || n.createdAt;
        if (when) row.appendChild(el('small', null, new Date(when).toLocaleString('ar-EG')));
        var rowActions = el('div', 'notif-actions');
        var toggle = el('button', 'btn small ghost', n.read ? 'تعليم كغير مقروء' : 'تعليم كمقروء');
        toggle.type = 'button';
        toggle.addEventListener('click', function () {
          toggle.disabled = true;
          refreshAfter(n.read
            ? MazijCloud.markNotificationsUnread([n])
            : MazijCloud.markNotificationsRead([n]),
            n.read ? 'بقى غير مقروء' : 'اتعلم كمقروء');
        });
        var del = el('button', 'btn small ghost danger', 'حذف الإشعار');
        del.type = 'button';
        del.addEventListener('click', function () {
          del.disabled = true;
          refreshAfter(MazijCloud.deleteNotifications([n]), 'اتحذف الإشعار');
        });
        rowActions.appendChild(toggle); rowActions.appendChild(del);
        row.appendChild(rowActions);
        body.appendChild(row);
      });
    }
    MazijCloud.watchNotifications(function (list) { notifList = list; draw(); });
    MazijCloud.watchMyOrders(function (list) { orderList = list; draw(); });
  }
  function renderGuest() {
    host.textContent = '';
    renderTracking(host);
    var c = card('تسجيل الدخول');
    c.appendChild(el('p', null,
      'سجل دخولك عشان تشوف طلباتك وحالتها، وتحفظ عناوينك ومفضلتك، وبياناتك تتملى لوحدها وانت بتطلب. تسجيل دخولك بيتحفظ على جهازك.'));
    var btn = el('button', 'btn google-btn');
    btn.type = 'button';
    btn.appendChild(UI.icon('ri-google-fill'));
    btn.appendChild(document.createTextNode('تسجيل الدخول بحساب جوجل'));
    btn.addEventListener('click', function () {
      btn.disabled = true;
      MazijCloud.ready.then(function () { return MazijCloud.signIn(); })
        .catch(function () { btn.disabled = false; UI.toast('تسجيل الدخول مكملش، حاول تاني'); });
    });
    c.appendChild(btn);
    var fb = el('button', 'btn ghost google-btn');
    fb.type = 'button'; fb.style.marginInlineStart = '10px';
    fb.appendChild(UI.icon('ri-facebook-fill'));
    fb.appendChild(document.createTextNode('تسجيل الدخول بفيسبوك'));
    fb.addEventListener('click', function () {
      fb.disabled = true;
      MazijCloud.ready.then(function () { return MazijCloud.signInFacebook(); })
        .catch(function (e) {
          fb.disabled = false;
          UI.toast(e && e.code === 'auth/operation-not-allowed'
            ? 'دخول فيسبوك لسه بيتجهز، استخدم جوجل أو رقم الموبايل'
            : 'تسجيل الدخول مكملش، حاول تاني');
        });
    });
    c.appendChild(fb);

    c.appendChild(el('h3', null, 'أو برقم الموبايل وكلمة سر'));
    var mode = 'login';
    var form = el('form', 'form-grid');
    var nameLabel = el('label', 'field', 'الاسم');
    var nameInput = el('input'); nameInput.name = 'mazij-customer-name'; nameInput.autocomplete = 'name';
    nameInput.maxLength = MazijSecurity.limits.name;
    nameLabel.appendChild(nameInput); nameLabel.hidden = true;
    form.appendChild(nameLabel);
    var phoneLabel = el('label', 'field', 'رقم الموبايل');
    var phoneInput = el('input'); phoneInput.type = 'tel'; phoneInput.inputMode = 'tel';
    phoneInput.name = 'mazij-customer-phone'; phoneInput.autocomplete = 'username'; phoneInput.placeholder = '01xxxxxxxxx';
    phoneInput.maxLength = MazijSecurity.limits.phone;
    phoneLabel.appendChild(phoneInput); form.appendChild(phoneLabel);
    var passLabel = el('label', 'field', 'كلمة السر');
    var passInput = el('input'); passInput.type = 'password';
    passInput.name = 'mazij-customer-pass'; passInput.autocomplete = 'current-password';
    passInput.maxLength = MazijSecurity.limits.password;
    passLabel.appendChild(passInput); form.appendChild(passLabel);
    var submitWrap = el('div');
    var submit = el('button', 'btn small', 'تسجيل الدخول'); submit.type = 'submit';
    submitWrap.appendChild(submit); form.appendChild(submitWrap);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var phone = phoneInput.value.replace(/[\s-]/g, '');
      if (!MazijRisk.validEgyptianMobile(phone)) { UI.toast('اكتب رقم موبايل مصري صحيح يبدأ 010 أو 011 أو 012 أو 015'); return; }
      if (passInput.value.length < (mode === 'register' ? 8 : 6)) {
        UI.toast(mode === 'register'
          ? 'كلمة السر لازم 8 حروف أو أرقام على الأقل'
          : 'كلمة السر لازم 6 حروف أو أرقام على الأقل');
        return;
      }
      if (mode === 'register' && !MazijStore.validFullName(nameInput.value)) { UI.toast('اكتب اسمك'); nameInput.focus(); return; }
      submit.disabled = true;
      MazijCloud.ready.then(function () {
        return mode === 'register'
          ? MazijCloud.registerPhone(nameInput.value.trim(), phone, passInput.value)
          : MazijCloud.signInPhone(phone, passInput.value);
      }).then(function () {
        UI.toast(mode === 'register' ? 'اتعمل حسابك، أهلًا بيك في مَزيج' : 'أهلًا بيك في مَزيج');
      }).catch(function (err) {
        submit.disabled = false;
        var code = err && err.code;
        UI.toast(code === 'auth/email-already-in-use' ? 'الرقم ده مسجل قبل كده، سجل دخولك'
          : (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found')
            ? 'الرقم أو كلمة السر غلط، أو لسه معندكش حساب'
            : 'مكملش، حاول تاني');
      });
    });
    c.appendChild(form);
    var toggle = el('button', 'btn ghost small', 'لسه معندكش حساب؟ اعمل حساب برقم الموبايل');
    toggle.type = 'button'; toggle.style.marginTop = '14px';
    toggle.addEventListener('click', function () {
      mode = mode === 'login' ? 'register' : 'login';
      nameLabel.hidden = mode === 'login';
      submit.textContent = mode === 'login' ? 'تسجيل الدخول' : 'إنشاء الحساب';
      passInput.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
      toggle.textContent = mode === 'login'
        ? 'لسه معندكش حساب؟ اعمل حساب برقم الموبايل' : 'عندك حساب؟ سجل دخولك';
    });
    c.appendChild(toggle);
    try {
      if (localStorage.getItem('mazij_account_deleted_v1')) {
        localStorage.removeItem('mazij_account_deleted_v1');
        UI.toast('تم حذف حسابك، اعمل حساب جديد');
      }
    } catch (e) {}
    c.appendChild(el('h3', null, 'أو بالجيميل وكلمة سر'));
    var emode = 'login';
    var eform = el('form', 'form-grid');
    var enameLabel = el('label', 'field', 'الاسم');
    var enameInput = el('input'); enameInput.name = 'mazij-email-name'; enameInput.autocomplete = 'name';
    enameInput.maxLength = MazijSecurity.limits.name;
    enameLabel.appendChild(enameInput); enameLabel.hidden = true; eform.appendChild(enameLabel);
    var emailLabel = el('label', 'field', 'الجيميل');
    var emailInput = el('input'); emailInput.type = 'email'; emailInput.inputMode = 'email';
    emailInput.name = 'mazij-email-address'; emailInput.autocomplete = 'username'; emailInput.placeholder = 'name@gmail.com';
    emailInput.maxLength = MazijSecurity.limits.email;
    emailLabel.appendChild(emailInput); eform.appendChild(emailLabel);
    var epassLabel = el('label', 'field', 'كلمة السر');
    var epassInput = el('input'); epassInput.type = 'password';
    epassInput.name = 'mazij-email-pass'; epassInput.autocomplete = 'current-password';
    epassInput.maxLength = MazijSecurity.limits.password;
    epassLabel.appendChild(epassInput); eform.appendChild(epassLabel);
    var esubmitWrap = el('div');
    var esubmit = el('button', 'btn small', 'تسجيل الدخول'); esubmit.type = 'submit';
    esubmitWrap.appendChild(esubmit); eform.appendChild(esubmitWrap);
    eform.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = emailInput.value.trim().toLowerCase();
      if (email.length > MazijSecurity.limits.email ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { UI.toast('اكتب جيميل صحيح'); return; }
      if (epassInput.value.length < (emode === 'register' ? 8 : 6)) {
        UI.toast(emode === 'register'
          ? 'كلمة السر لازم 8 حروف أو أرقام على الأقل'
          : 'كلمة السر لازم 6 حروف أو أرقام على الأقل');
        return;
      }
      if (emode === 'register' && !MazijStore.validFullName(enameInput.value)) { UI.toast('اكتب اسمك'); enameInput.focus(); return; }
      esubmit.disabled = true;
      MazijCloud.ready.then(function () {
        return emode === 'register'
          ? MazijCloud.registerEmail(enameInput.value.trim(), email, epassInput.value)
          : MazijCloud.signInEmail(email, epassInput.value);
      }).then(function () {
        UI.toast(emode === 'register' ? 'اتعمل حسابك، أهلًا بيك في مَزيج' : 'أهلًا بيك في مَزيج');
      }).catch(function (err) {
        esubmit.disabled = false;
        var code = err && err.code;
        UI.toast(code === 'auth/email-already-in-use' ? 'الجيميل ده مسجل قبل كده، سجل دخولك'
          : (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found')
            ? 'الجيميل أو كلمة السر غلط، أو لسه معندكش حساب'
            : code === 'auth/invalid-email' ? 'اكتب جيميل صحيح'
            : 'مكملش، حاول تاني');
      });
    });
    c.appendChild(eform);
    var etoggle = el('button', 'btn ghost small', 'لسه معندكش حساب؟ اعمل حساب بالجيميل');
    etoggle.type = 'button'; etoggle.style.marginTop = '14px';
    etoggle.addEventListener('click', function () {
      emode = emode === 'login' ? 'register' : 'login';
      epassInput.autocomplete = emode === 'register' ? 'new-password' : 'current-password';
      enameLabel.hidden = emode === 'login';
      esubmit.textContent = emode === 'login' ? 'تسجيل الدخول' : 'إنشاء الحساب';
      etoggle.textContent = emode === 'login'
        ? 'لسه معندكش حساب؟ اعمل حساب بالجيميل' : 'عندك حساب؟ سجل دخولك';
    });
    c.appendChild(etoggle);
    host.appendChild(c);
    renderFavorites(host);
  }

  function renderFavorites(parent) {
    var ids = MazijCloud.favorites();
    var products = MazijStore.getProducts();
    var favs = products.filter(function (p) { return ids.indexOf(p.id) !== -1; });
    var c = card('المفضلة');
    if (!favs.length) {
      c.appendChild(el('p', null, 'لسه معندكش منتجات في المفضلة. اضغط القلب على أي منتج عشان يظهر هنا.'));
    } else {
      favs.forEach(function (p) {
        var row = el('div', 'addr-row');
        var info = el('span', null, p.name);
        row.appendChild(info);
        var price = p.price != null ? money(p.price)
          : (p.prices ? money(p.prices['100']) : '');
        row.appendChild(el('b', null, price));
        var remove = el('button', 'btn small ghost', 'إزالة');
        remove.type = 'button';
        remove.addEventListener('click', function () {
          MazijCloud.toggleFavorite(p.id);
          render();
        });
        row.appendChild(remove);
        c.appendChild(row);
      });
    }
    parent.appendChild(c);
  }

  function renderOrders(parent) {
    var c = card('طلباتي');
    var body = el('div', null, 'بنحمّل طلباتك…');
    c.appendChild(body);
    parent.appendChild(c);
    MazijCloud.watchMyOrders(function (orders) {
      body.textContent = '';
      if (!orders.length) {
        body.appendChild(el('p', null, 'لسه معندكش طلبات. أول طلب تعمله هيظهر هنا بحالته.'));
        return;
      }
      orders.forEach(function (o) {
        var row = el('div', 'order-row');
        var head = el('div', 'head');
        head.appendChild(el('span', null, 'طلب ' + o.id));
        head.appendChild(el('span', 'status-chip', MazijCloud.statusAr(o.status || 'تم طلبه')));
        row.appendChild(head);
        row.appendChild(statusTrack(o.status));
        var date = o.createdAt ? new Date(o.createdAt).toLocaleDateString('ar-EG',
          { day: 'numeric', month: 'long', year: 'numeric' }) : '';
        if (date) row.appendChild(el('p', null, date));
        (o.items || []).forEach(function (item) {
          row.appendChild(el('p', null,
            '• ' + item.name + (item.variant ? ' (' + item.variant + ')' : '') +
            ' × ' + item.qty + ' = ' + money(item.price * item.qty)));
        });
        var t = o.totals || {};
        row.appendChild(el('p', null,
          'الإجمالي: ' + money((t.net != null ? t.net : t.subtotal || 0) + (t.shipping || 0)) +
          ' — الديبوزيت: ' + money(t.deposit || 0) +
          ' — الباقي عند الاستلام: ' + money(t.remaining || 0)));
        if (MazijCloud.canCancelOrder(o.status)) {
          var delOrder = el('button', 'btn small ghost danger', 'إلغاء الطلب');
          delOrder.type = 'button'; delOrder.style.marginTop = '10px';
          delOrder.addEventListener('click', function () {
            if (!delOrder.dataset.armed) {
              delOrder.dataset.armed = '1';
              delOrder.textContent = 'متأكد؟ اضغط تاني لإلغاء الطلب';
              setTimeout(function () { delete delOrder.dataset.armed; delOrder.textContent = 'إلغاء الطلب'; }, 4000);
              return;
            }
            delOrder.disabled = true;
            MazijCloud.deleteMyOrder(o).then(function () {
              UI.toast('اتلغى الطلب ' + o.id);
            }).catch(function (err) {
              delOrder.disabled = false; delete delOrder.dataset.armed;
              delOrder.textContent = 'إلغاء الطلب';
              UI.toast((err && err.message) || 'الإلغاء مكملش، حاول تاني');
            });
          });
          row.appendChild(delOrder);
        } else if (o.status !== 'ملغي' && o.status !== 'تم التوصيل') {
          row.appendChild(el('p', 'tnote',
            'الإلغاء مش متاح بعد وصول الطلب لشركة الشحن. لو فيه مشكلة كلمنا واتساب وهنساعدك.'));
        }
        body.appendChild(row);
      });
    });
  }

  function renderProfile(parent, user, profile) {
    if (profile.discountPercent || profile.offerNote) {
      var offer = card('عرضك الخاص');
      if (profile.discountPercent) {
        offer.appendChild(el('p', null,
          'ليك خصم خاص ' + profile.discountPercent + '% بيتحسب لوحده على كل طلب وانت مسجل دخولك.'));
      }
      if (profile.offerNote) offer.appendChild(el('p', null, profile.offerNote));
      parent.appendChild(offer);
    }
    var c = card('بياناتي');
    var who = [profile.name || user.displayName || 'عميل مَزيج',
      profile.phone || MazijCloud.syntheticPhone(user.email || '') || '',
      (user.email && !MazijCloud.syntheticPhone(user.email)) ? user.email : '']
      .filter(Boolean).join(' — ');
    c.appendChild(el('p', null, who));
    if (profile.loading) c.appendChild(el('p', 'tnote', 'بنكمّل تحميل بياناتك…'));
    var form = el('form', 'form-grid');
    var nameLabel = el('label', 'field', 'الاسم');
    var nameInput = el('input'); nameInput.maxLength = MazijSecurity.limits.name;
    nameInput.value = profile.name || user.displayName || '';
    nameLabel.appendChild(nameInput); form.appendChild(nameLabel);
    var phoneLabel = el('label', 'field', 'رقم التلفون');
    var phoneInput = el('input'); phoneInput.type = 'tel'; phoneInput.inputMode = 'tel';
    phoneInput.maxLength = MazijSecurity.limits.phone;
    phoneInput.value = profile.phone || '';
    phoneLabel.appendChild(phoneInput); form.appendChild(phoneLabel);
    var saveWrap = el('div');
    var save = el('button', 'btn small', 'حفظ البيانات'); save.type = 'submit';
    saveWrap.appendChild(save); form.appendChild(saveWrap);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!MazijStore.validFullName(nameInput.value)) { UI.toast('اكتب اسمك'); nameInput.focus(); return; }
      var profPhone = phoneInput.value.replace(/[\s-]/g, '');
      if (profPhone && !MazijRisk.validEgyptianMobile(profPhone)) {
        UI.toast('اكتب رقم موبايل مصري صحيح أو سيبه فاضي'); phoneInput.focus(); return;
      }
      MazijCloud.saveProfile({ name: nameInput.value.trim(), phone: profPhone })
        .then(function () { UI.toast('اتحفظت بياناتك'); })
        .catch(function () { UI.toast('الحفظ مكملش، حاول تاني'); });
    });
    c.appendChild(form);
    var out = el('button', 'btn ghost small', 'تسجيل الخروج');
    out.type = 'button'; out.style.marginTop = '16px';
    out.addEventListener('click', function () { MazijCloud.signOut(); });
    c.appendChild(out);
    parent.appendChild(c);

    var ac = card('عناويني');
    var addresses = profile.addresses || [];
    if (!addresses.length) {
      ac.appendChild(el('p', null, 'لسه محفظتش عناوين. عنوانك بيتحفظ لوحده لما تعمل أول طلب.'));
    }
    addresses.forEach(function (addr, idx) {
      var row = el('div', 'addr-row');
      row.appendChild(el('span', null, addr.governorate + ' — ' + addr.address));
      var del = el('button', 'btn small ghost', 'حذف');
      del.type = 'button';
      del.addEventListener('click', function () {
        var next = addresses.slice(); next.splice(idx, 1);
        MazijCloud.saveProfile({ addresses: next }).then(render);
      });
      row.appendChild(del);
      ac.appendChild(row);
    });
    var aform = el('form', 'form-grid');
    var govLabel = el('label', 'field', 'المحافظة');
    var govInput = el('input'); govInput.required = true;
    govInput.maxLength = MazijSecurity.limits.governorate;
    govLabel.appendChild(govInput); aform.appendChild(govLabel);
    var addrLabel = el('label', 'field', 'العنوان بالتفصيل');
    var addrInput = el('input'); addrInput.required = true;
    addrInput.maxLength = MazijSecurity.limits.address;
    addrLabel.appendChild(addrInput); aform.appendChild(addrLabel);
    var addWrap = el('div');
    var add = el('button', 'btn small', 'إضافة عنوان'); add.type = 'submit';
    addWrap.appendChild(add); aform.appendChild(addWrap);
    aform.addEventListener('submit', function (e) {
      e.preventDefault();
      if (addresses.length >= 10) { UI.toast('وصلت لأقصى عدد عناوين محفوظة (10)'); return; }
      if (govInput.value.trim().length < 2 || addrInput.value.trim().length < 10) {
        UI.toast('اكتب المحافظة والعنوان بالتفصيل'); return;
      }
      var next = addresses.concat([{ governorate: govInput.value.trim(), address: addrInput.value.trim() }]);
      MazijCloud.saveProfile({ addresses: next }).then(render);
    });
    ac.appendChild(aform);
    parent.appendChild(ac);
  }

  function render() {
    var user = MazijCloud.user();
    if (!user) { renderGuest(); return; }
    host.textContent = '';
    renderProfile(host, user, MazijCloud.profile() || {});
    renderNotifications(host);
    renderOrders(host);
    renderTracking(host);
    renderFavorites(host);
  }

  MazijCloud.ready.then(render);
  MazijCloud.onAuth(function () { if (MazijCloud.user() || host.dataset.done) render(); host.dataset.done = '1'; });
  document.addEventListener('mazij:account-deleted', function () { render(); });
  document.addEventListener('mazij:orders-claimed', function () { if (MazijCloud.user()) render(); });
})();
