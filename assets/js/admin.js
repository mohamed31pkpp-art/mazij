// لوحة تحكم مَزيج — منتجات وطلبات وسكاشن وشحن وديبوزيت وعروض وسياسة.
// تعمل محليًا (localStorage) حتى ربط Firebase من config.js.
(function () {
  'use strict';
  var products = MazijStore.getProducts();
  var sections = MazijStore.getSections();
  var settings = MazijStore.getSettings();
  var STATUSES = ['جديد', 'تم تأكيد الديبوزيت', 'جاري التجهيز', 'تم الشحن', 'تم التسليم', 'ملغي'];
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function money(n) { return Number(n).toLocaleString('ar-EG') + ' جنيه'; }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function sectionTitle(id) {
    var s = sections.find(function (x) { return x.id === id; });
    return s ? s.title : id;
  }
  function productImage(p) {
    return MazijImg((p.images && p.images[0]) || 'assets/img/bottle-100ml.webp');
  }
  function renderStats() {
    var orders = MazijStore.getOrders();
    document.getElementById('statProducts').textContent = products.length;
    document.getElementById('statOrders').textContent = orders.length;
    document.getElementById('statNew').textContent =
      orders.filter(function (o) { return o.status === 'جديد'; }).length;
  }

  var notice = document.getElementById('firebaseNotice');
  if (MazijStore.firebaseConfigured()) {
    notice.textContent = 'إعدادات Firebase موجودة في config.js. تأكد من تفعيل Firestore وقواعد الأمان ودخول Google بحساب ' +
      window.MAZIJ_CONFIG.adminEmail + '.';
  } else {
    notice.textContent = 'اللوحة تعمل الآن بوضع محلي على هذا الجهاز فقط (localStorage)، والتعديلات لا تظهر لباقي الزوار بعد. لربطها فعليًا: أنشئ مشروع Firebase بحساب ' +
      window.MAZIJ_CONFIG.adminEmail + ' وفعّل Firestore ودخول Google، ثم الصق الإعدادات في assets/js/config.js.';
  }

  document.querySelectorAll('.admin-tabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.admin-tabs button').forEach(function (x) {
        x.setAttribute('aria-pressed', 'false');
      });
      b.setAttribute('aria-pressed', 'true');
      ['products', 'orders', 'sections', 'settings'].forEach(function (t) {
        document.getElementById('tab-' + t).hidden = t !== b.dataset.tab;
      });
      if (b.dataset.tab === 'orders') renderOrders();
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
        MazijStore.saveProducts(products); renderProducts();
        toast(p.name + ': ' + (p.available ? 'متوفر' : 'نفد'));
      });
      tdState.appendChild(toggle); tr.appendChild(tdState);
      var tdAct = el('td');
      var edit = el('button', 'chip', 'تعديل'); edit.type = 'button';
      edit.addEventListener('click', function () { openEdit(idx); });
      var del = el('button', 'chip', 'حذف'); del.type = 'button';
      del.addEventListener('click', function () {
        if (!confirm('حذف «' + p.name + '» نهائيًا؟')) return;
        products.splice(idx, 1);
        MazijStore.saveProducts(products); renderProducts(); renderStats();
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
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 720 / img.width);
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        editImageData = canvas.toDataURL('image/jpeg', 0.75);
        var prev = document.getElementById('editPreview');
        prev.src = editImageData; prev.hidden = false;
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var p = editIdx >= 0 ? products[editIdx] : { id: 'custom-' + Date.now(), images: [] };
    p.name = form.elements.name.value.trim();
    p.type = form.elements.type.value;
    p.section = form.elements.section.value;
    p.sub = form.elements.sub.value || undefined;
    p.details = form.elements.details.value.trim();
    p.available = form.elements.available.checked;
    if (p.type === 'perfume') {
      p.prices = { '100': +form.elements.p100.value, '50': +form.elements.p50.value,
        '30': +form.elements.p30.value };
      p.price = p.prices['30'];
    } else {
      p.price = +form.elements.price.value;
      delete p.prices;
    }
    if (editImageData) p.images = [editImageData];
    if (editIdx < 0) products.unshift(p);
    if (!MazijStore.saveProducts(products)) {
      toast('مساحة التخزين المحلية ممتلئة، قلّل حجم الصورة');
      return;
    }
    closeEdit(); renderProducts(); renderStats();
    toast('تم حفظ ' + p.name);
  });

  // ---------- الطلبات ----------
  function renderOrders() {
    var orders = MazijStore.getOrders();
    var host = document.getElementById('ordersList');
    host.textContent = '';
    document.getElementById('ordersEmpty').hidden = orders.length > 0;
    orders.forEach(function (o, idx) {
      var card = el('article', 'order-card');
      card.appendChild(el('h3', null, 'طلب ' + o.id + ' — ' + o.customer.name));
      card.appendChild(el('p', null, new Date(o.createdAt).toLocaleString('ar-EG') +
        ' · التلفون: ' + o.customer.phone + ' · المحافظة: ' + o.customer.governorate +
        ' · العنوان: ' + o.customer.address));
      if (o.customer.notes) card.appendChild(el('p', null, 'ملاحظات: ' + o.customer.notes));
      var ul = el('ul');
      o.items.forEach(function (c) {
        ul.appendChild(el('li', null, c.name + (c.variant ? ' (' + c.variant + ')' : '') +
          ' × ' + c.qty + ' = ' + money(c.price * c.qty)));
      });
      card.appendChild(ul);
      card.appendChild(el('p', null, 'مبلغ الطلب: ' + money(o.totals.subtotal) +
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
        orders[idx].status = sel.value;
        MazijStore.saveOrders(orders); renderStats();
        toast('طلب ' + o.id + ': ' + sel.value);
      });
      lbl.appendChild(sel);
      card.appendChild(lbl);
      if (o.proof) {
        card.appendChild(el('p', null, 'إثبات تحويل الديبوزيت:'));
        var img = el('img', 'proof');
        img.src = o.proof; img.alt = 'إثبات ديبوزيت طلب ' + o.id;
        card.appendChild(img);
      } else {
        card.appendChild(el('p', null, 'إثبات الديبوزيت: لم يُرفع.'));
      }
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
      input.addEventListener('change', function () {
        s.title = input.value.trim() || s.title;
        MazijStore.saveSections(sections);
        toast('تم حفظ اسم السكشن');
      });
      row.appendChild(input);
      var up = el('button', 'chip', 'لأعلى'); up.type = 'button'; up.disabled = idx === 0;
      var down = el('button', 'chip', 'لأسفل'); down.type = 'button';
      down.disabled = idx === sections.length - 1;
      up.addEventListener('click', function () {
        sections.splice(idx - 1, 0, sections.splice(idx, 1)[0]);
        MazijStore.saveSections(sections); renderSections();
      });
      down.addEventListener('click', function () {
        sections.splice(idx + 1, 0, sections.splice(idx, 1)[0]);
        MazijStore.saveSections(sections); renderSections();
      });
      row.appendChild(up);
      row.appendChild(down);
      host.appendChild(row);
    });
  }

  // ---------- الإعدادات ----------
  var sForm = document.getElementById('settingsForm');
  ['shipping', 'freeAbove', 'depositNormal', 'depositPercent', 'offerText', 'policyText']
    .forEach(function (k) { sForm.elements[k].value = settings[k]; });
  sForm.addEventListener('submit', function (e) {
    e.preventDefault();
    settings = {
      shipping: +sForm.elements.shipping.value,
      freeAbove: +sForm.elements.freeAbove.value,
      depositNormal: +sForm.elements.depositNormal.value,
      depositPercent: +sForm.elements.depositPercent.value,
      offerText: sForm.elements.offerText.value.trim(),
      policyText: sForm.elements.policyText.value.trim()
    };
    MazijStore.saveSettings(settings);
    toast('تم حفظ الإعدادات');
  });

  renderProducts();
  renderSections();
  renderStats();
})();
