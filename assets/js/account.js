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

  function renderGuest() {
    host.textContent = '';
    var c = card('تسجيل الدخول');
    c.appendChild(el('p', null,
      'سجل دخولك بحساب جوجل عشان تشوف طلباتك وحالتها، وتحفظ عناوينك ومفضلتك، وبياناتك تتملى لوحدها وانت بتطلب.'));
    var btn = el('button', 'btn google-btn');
    btn.type = 'button';
    btn.appendChild(UI.icon('ri-google-fill'));
    btn.appendChild(document.createTextNode('تسجيل الدخول بحساب جوجل'));
    btn.addEventListener('click', function () {
      if (!MazijCloud.configured) { UI.toast('تسجيل الدخول هيشتغل بعد ربط الداتا بيز'); return; }
      btn.disabled = true;
      MazijCloud.ready.then(function () { return MazijCloud.signIn(); })
        .catch(function () { btn.disabled = false; UI.toast('تسجيل الدخول مكملش، حاول تاني'); });
    });
    c.appendChild(btn);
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
    MazijCloud.myOrders().then(function (orders) {
      body.textContent = '';
      if (!orders.length) {
        body.appendChild(el('p', null, 'لسه معندكش طلبات. أول طلب تعمله هيظهر هنا بحالته.'));
        return;
      }
      orders.forEach(function (o) {
        var row = el('div', 'order-row');
        var head = el('div', 'head');
        head.appendChild(el('span', null, 'طلب ' + o.id));
        head.appendChild(el('span', 'status-chip', o.status || 'جديد'));
        row.appendChild(head);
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
        body.appendChild(row);
      });
    }).catch(function () {
      body.textContent = 'حصلت مشكلة في تحميل الطلبات، حدّث الصفحة.';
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
    c.appendChild(el('p', null, (profile.name || user.displayName || '') + ' — ' + (user.email || '')));
    var form = el('form', 'form-grid');
    var nameLabel = el('label', 'field', 'الاسم');
    var nameInput = el('input'); nameInput.value = profile.name || user.displayName || '';
    nameLabel.appendChild(nameInput); form.appendChild(nameLabel);
    var phoneLabel = el('label', 'field', 'رقم التلفون');
    var phoneInput = el('input'); phoneInput.type = 'tel'; phoneInput.inputMode = 'tel';
    phoneInput.value = profile.phone || '';
    phoneLabel.appendChild(phoneInput); form.appendChild(phoneLabel);
    var saveWrap = el('div');
    var save = el('button', 'btn small', 'حفظ البيانات'); save.type = 'submit';
    saveWrap.appendChild(save); form.appendChild(saveWrap);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      MazijCloud.saveProfile({ name: nameInput.value.trim(), phone: phoneInput.value.trim() })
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
    govLabel.appendChild(govInput); aform.appendChild(govLabel);
    var addrLabel = el('label', 'field', 'العنوان بالتفصيل');
    var addrInput = el('input'); addrInput.required = true;
    addrLabel.appendChild(addrInput); aform.appendChild(addrLabel);
    var addWrap = el('div');
    var add = el('button', 'btn small', 'إضافة عنوان'); add.type = 'submit';
    addWrap.appendChild(add); aform.appendChild(addWrap);
    aform.addEventListener('submit', function (e) {
      e.preventDefault();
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
    renderOrders(host);
    renderFavorites(host);
  }

  MazijCloud.ready.then(render);
  MazijCloud.onAuth(function () { if (MazijCloud.user() || host.dataset.done) render(); host.dataset.done = '1'; });
  document.addEventListener('mazij:orders-claimed', function () { if (MazijCloud.user()) render(); });
})();
