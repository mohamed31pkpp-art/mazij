// واجهة متجر مَزيج — DOM فقط، البيانات من MazijStore
(function () {
  'use strict';
  var products = MazijStore.getProducts();
  var sections = MazijStore.getSections();
  var settings = MazijStore.getSettings();
  var cart = MazijStore.getCart();
  var proofData = '';
  var BOTTLES_RAW = { '100': 'assets/img/bottle-100ml.webp', '50': 'assets/img/bottle-50ml.webp', '30': 'assets/img/bottle-30ml.webp',
    'plain30': 'assets/img/plain-bottle-30ml.webp', 'plain50': 'assets/img/plain-bottle-50ml.webp',
    'tester': 'assets/img/testers-5-10ml.webp' };
  var BOTTLES = {}; Object.keys(BOTTLES_RAW).forEach(function(k){BOTTLES[k]=window.MAZIJ_FIX_IMG?window.MAZIJ_FIX_IMG(BOTTLES_RAW[k]):BOTTLES_RAW[k];});
  var VARIANTS = [
    { key: '100', label: '100 مل' }, { key: '50', label: '50 مل' }, { key: '30', label: '30 مل' },
    { key: 'plain30', label: 'زجاجة عادية 30 مل', price: 150 },
    { key: 'plain50', label: 'زجاجة عادية 50 مل', price: 200 },
    { key: 'tester10', label: 'تيستر 10 مل', price: 60 },
    { key: 'tester5', label: 'تيستر 5 مل', price: 30 }
  ];
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function money(n) { return n.toLocaleString('ar-EG') + ' جنيه'; }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function variantPrice(p, v) { return v.price != null ? v.price : p.prices[v.key]; }
  function variantImage(v) {
    if (v.key === 'plain30') return BOTTLES.plain30;
    if (v.key === 'plain50') return BOTTLES.plain50;
    if (v.key.indexOf('tester') === 0) return BOTTLES.tester;
    return BOTTLES[v.key];
  }

  // ---------- nav + offer + policy ----------
  var nav = document.getElementById('mainNav');
  sections.forEach(function (s) {
    var a = el('a', null, s.title); a.href = '#' + s.id; nav.appendChild(a);
  });
  var pkgLink = el('a', null, 'باكدج التيستر'); pkgLink.href = '#tester-package'; nav.appendChild(pkgLink);
  if (settings.offerText) {
    var ob = document.getElementById('offerBanner');
    ob.textContent = settings.offerText; ob.hidden = false;
  }
  document.getElementById('policyText').textContent = settings.policyText;
  document.getElementById('policyFooter').textContent = 'سياسة الاستبدال والاسترجاع: ' + settings.policyText;

  // ---------- cards ----------
  function perfumeCard(p) {
    var card = el('article', 'card' + (p.available ? '' : ' out'));
    card.dataset.search = p.name; card.dataset.price = p.prices['30'];
    var ph = el('div', 'ph'); var img = el('img'); img.src = BOTTLES['100']; img.alt = p.name; img.loading = 'lazy';
    ph.appendChild(img); card.appendChild(ph);
    var body = el('div', 'body');
    body.appendChild(el('h4', null, p.name));
    var price = el('div', 'price');
    body.appendChild(price);
    var chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'اختيار الحجم لـ' + p.name);
    var current = VARIANTS[0];
    function refresh() {
      price.textContent = money(variantPrice(p, current));
      img.src = variantImage(current);
      Array.prototype.forEach.call(chips.children, function (c, i) {
        c.setAttribute('aria-pressed', VARIANTS[i] === current ? 'true' : 'false');
      });
    }
    VARIANTS.forEach(function (v) {
      var c = el('button', 'chip', v.label); c.type = 'button';
      c.addEventListener('click', function () { current = v; refresh(); });
      chips.appendChild(c);
    });
    body.appendChild(chips);
    var actions = el('div', 'actions');
    var add = el('button', 'btn small', p.available ? 'أضف للسلة' : 'نفدت الكمية');
    add.type = 'button'; add.disabled = !p.available;
    add.setAttribute('aria-label', 'إضافة ' + p.name + ' للسلة');
    add.addEventListener('click', function () {
      addToCart({ id: p.id + '-' + current.key, name: p.name, variant: current.label,
        price: variantPrice(p, current), image: variantImage(current) });
    });
    actions.appendChild(add); body.appendChild(actions);
    card.appendChild(body); refresh();
    return card;
  }

  function itemCard(p) {
    var card = el('article', 'card' + (p.available ? '' : ' out'));
    card.dataset.search = p.name; card.dataset.price = p.price;
    var ph = el('div', 'ph'); var img = el('img');
    img.src = (p.images && p.images[0]) || BOTTLES['100']; img.alt = p.name; img.loading = 'lazy';
    ph.appendChild(img); card.appendChild(ph);
    var body = el('div', 'body');
    body.appendChild(el('h4', null, p.name));
    if (p.caseIncluded) body.appendChild(el('span', 'badge', 'مع العلبة والمنديل'));
    if (p.type === 'musk') body.appendChild(el('span', 'badge', 'بليه 7 جرام خام'));
    body.appendChild(el('div', 'price', money(p.price)));
    var actions = el('div', 'actions');
    var details = el('button', 'btn small ghost', 'التفاصيل'); details.type = 'button';
    details.setAttribute('aria-label', 'تفاصيل ' + p.name);
    details.addEventListener('click', function () { openModal(p); });
    var add = el('button', 'btn small', p.available ? 'أضف للسلة' : 'نفدت الكمية');
    add.type = 'button'; add.disabled = !p.available;
    add.setAttribute('aria-label', 'إضافة ' + p.name + ' للسلة');
    add.addEventListener('click', function () {
      if (p.options && p.options.length) { openModal(p); return; }
      addToCart({ id: p.id, name: p.name, variant: '', price: p.price, image: img.src });
    });
    actions.appendChild(details); actions.appendChild(add);
    body.appendChild(actions); card.appendChild(body);
    return card;
  }

  function renderCatalog() {
    var host = document.getElementById('catalog');
    host.textContent = '';
    sections.forEach(function (s) {
      var sec = el('section', 'cat'); sec.id = s.id; sec.dataset.section = s.id;
      sec.appendChild(el('h2', null, s.title));
      var subs = s.subs && s.subs.length ? s.subs : [null];
      subs.forEach(function (sub) {
        var list = products.filter(function (p) {
          return p.section === s.id && (!sub || p.sub === sub.id);
        });
        if (!list.length) return;
        var block = el('div'); block.dataset.sub = sub ? sub.id : '';
        if (sub) block.appendChild(el('h3', 'sub', sub.title));
        var grid = el('div', 'grid');
        list.forEach(function (p) { grid.appendChild(p.type === 'perfume' ? perfumeCard(p) : itemCard(p)); });
        block.appendChild(grid); sec.appendChild(block);
      });
      host.appendChild(sec);
    });
    document.getElementById('skeleton').hidden = true;
  }

  // ---------- search & filter ----------
  function applyFilters() {
    var q = document.getElementById('searchInput').value.trim();
    var range = document.getElementById('priceFilter').value;
    var min = 0, max = Infinity;
    if (range) { var parts = range.split('-'); min = +parts[0]; max = +parts[1]; }
    var visible = 0;
    document.querySelectorAll('#catalog .card').forEach(function (card) {
      var ok = (!q || card.dataset.search.indexOf(q) !== -1) &&
               (+card.dataset.price >= min && +card.dataset.price <= max);
      card.hidden = !ok; if (ok) visible++;
    });
    document.querySelectorAll('#catalog section.cat').forEach(function (sec) {
      var any = sec.querySelector('.card:not([hidden])');
      sec.hidden = !any;
      sec.querySelectorAll('[data-sub]').forEach(function (b) {
        b.hidden = !b.querySelector('.card:not([hidden])');
      });
    });
    document.getElementById('emptyState').hidden = visible > 0;
  }
  document.getElementById('searchInput').addEventListener('input', applyFilters);
  document.getElementById('priceFilter').addEventListener('change', applyFilters);
  document.getElementById('clearFilters').addEventListener('click', function () {
    document.getElementById('searchInput').value = '';
    document.getElementById('priceFilter').value = '';
    applyFilters();
  });

  // ---------- tester package ----------
  var pkgSize = 10;
  var pkgNames = [];
  products.forEach(function (p) {
    if (p.type === 'perfume' && pkgNames.indexOf(p.name) === -1) pkgNames.push(p.name);
  });
  var pkgGrid = document.getElementById('pkgGrid');
  pkgNames.forEach(function (name) {
    var label = el('label');
    var cb = el('input'); cb.type = 'checkbox'; cb.value = name;
    cb.addEventListener('change', refreshPkg);
    label.appendChild(cb); label.appendChild(el('span', null, name));
    pkgGrid.appendChild(label);
  });
  function pkgSelected() {
    return Array.prototype.map.call(pkgGrid.querySelectorAll('input:checked'), function (i) { return i.value; });
  }
  function refreshPkg() {
    var n = pkgSelected().length;
    document.getElementById('pkgCount').textContent = 'اخترت ' + n + ' من 6 أنواع' + (n > 6 ? ' — اختار 6 بس' : '');
    document.getElementById('pkgAdd').disabled = n !== 6;
    pkgGrid.querySelectorAll('input:not(:checked)').forEach(function (i) { i.disabled = n >= 6; });
  }
  function setPkg(size) {
    pkgSize = size;
    document.getElementById('pkg10').setAttribute('aria-pressed', size === 10 ? 'true' : 'false');
    document.getElementById('pkg5').setAttribute('aria-pressed', size === 5 ? 'true' : 'false');
  }
  document.getElementById('pkg10').addEventListener('click', function () { setPkg(10); });
  document.getElementById('pkg5').addEventListener('click', function () { setPkg(5); });
  document.getElementById('pkgAdd').addEventListener('click', function () {
    var names = pkgSelected();
    if (names.length !== 6) return;
    addToCart({ id: 'pkg-' + pkgSize + '-' + names.join('|'), name: 'باكدج تيستر ' + pkgSize + ' مل (6 أنواع)',
      variant: names.join('، '), price: pkgSize === 10 ? 300 : 150, image: BOTTLES.tester });
    pkgGrid.querySelectorAll('input:checked').forEach(function (i) { i.checked = false; });
    refreshPkg();
  });

  // ---------- modal ----------
  var modal = document.getElementById('productModal');
  var modalBox = document.getElementById('modalBox');
  function closeModal() { modal.classList.remove('open'); }
  modal.querySelector('[data-close-modal]').addEventListener('click', closeModal);
  function openModal(p) {
    modalBox.textContent = '';
    var close = el('button', 'close-x'); close.type = 'button'; close.setAttribute('aria-label', 'إغلاق التفاصيل');
    var ci = el('i', 'ri-close-line'); ci.setAttribute('aria-hidden', 'true'); close.appendChild(ci);
    close.addEventListener('click', closeModal); modalBox.appendChild(close);
    var main = el('img', 'main'); main.src = p.images[0]; main.alt = p.name; modalBox.appendChild(main);
    if (p.images.length > 1) {
      var thumbs = el('div', 'thumbs');
      p.images.forEach(function (src, i) {
        var b = el('button'); b.type = 'button'; b.setAttribute('aria-label', 'صورة ' + (i + 1) + ' لـ' + p.name);
        b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
        var t = el('img'); t.src = src; t.alt = ''; b.appendChild(t);
        b.addEventListener('click', function () {
          main.src = src;
          thumbs.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
          b.setAttribute('aria-pressed', 'true');
        });
        thumbs.appendChild(b);
      });
      modalBox.appendChild(thumbs);
    }
    modalBox.appendChild(el('h3', null, p.name));
    modalBox.appendChild(el('div', 'price', money(p.price)));
    if (p.details) modalBox.appendChild(el('p', null, p.details));
    var chosenOption = p.options && p.options.length ? p.options[0] : null;
    if (chosenOption) {
      modalBox.appendChild(el('p', null, 'اختار اللون:'));
      var chips = el('div', 'chips');
      p.options.forEach(function (o, i) {
        var c = el('button', 'chip', o.label); c.type = 'button';
        c.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
        c.addEventListener('click', function () {
          chosenOption = o; main.src = o.image;
          chips.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
          c.setAttribute('aria-pressed', 'true');
        });
        chips.appendChild(c);
      });
      modalBox.appendChild(chips);
    }
    var caseCb = null;
    if (p.type === 'glasses') {
      if (p.caseIncluded) {
        modalBox.appendChild(el('p', null, 'العلبة والمنديل مع النظارة أصلًا دون زيادة.'));
        var caseImgs = el('div', 'thumbs');
        ['assets/img/glasses-case-black.webp', 'assets/img/glasses-cleaning-cloth.webp'].map(function(x){return window.MAZIJ_FIX_IMG?window.MAZIJ_FIX_IMG(x):x;}).forEach(function (src) {
          var t = el('img'); t.src = src; t.alt = 'العلبة والمنديل'; t.style.width = '64px'; t.style.height = '64px';
          t.style.objectFit = 'cover'; t.style.borderRadius = '10px'; caseImgs.appendChild(t);
        });
        modalBox.appendChild(caseImgs);
      } else {
        var lbl = el('label');
        caseCb = el('input'); caseCb.type = 'checkbox';
        lbl.appendChild(caseCb);
        lbl.appendChild(el('span', null, ' إضافة علبة ومنديل (+50 جنيه)'));
        modalBox.appendChild(el('p')).appendChild(lbl);
      }
    }
    var add = el('button', 'btn', p.available ? 'أضف للسلة' : 'نفدت الكمية');
    add.type = 'button'; add.disabled = !p.available; add.style.marginTop = '16px'; add.style.width = '100%';
    add.addEventListener('click', function () {
      var extra = caseCb && caseCb.checked ? 50 : 0;
      var variant = (chosenOption ? chosenOption.label : '') + (extra ? (chosenOption ? ' — ' : '') + 'مع علبة ومنديل' : '');
      addToCart({ id: p.id + (chosenOption ? '-' + chosenOption.label : '') + (extra ? '-case' : ''),
        name: p.name, variant: variant, price: p.price + extra,
        image: chosenOption ? chosenOption.image : p.images[0] });
      closeModal();
    });
    modalBox.appendChild(add);
    modal.classList.add('open');
    close.focus();
  }

  // ---------- cart ----------
  var drawer = document.getElementById('cartDrawer');
  function openCart() { drawer.classList.add('open'); renderCart(); }
  function closeCart() { drawer.classList.remove('open'); }
  document.getElementById('cartBtn').addEventListener('click', openCart);
  drawer.querySelectorAll('[data-close-cart]').forEach(function (n) { n.addEventListener('click', closeCart); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeModal(); closeCart(); }
  });
  function addToCart(item) {
    var found = cart.find(function (c) { return c.id === item.id; });
    if (found) found.qty++; else { item.qty = 1; cart.push(item); }
    MazijStore.saveCart(cart); renderCartCount();
    toast('اتضاف للسلة: ' + item.name);
  }
  function renderCartCount() {
    document.getElementById('cartCount').textContent =
      cart.reduce(function (s, c) { return s + c.qty; }, 0);
  }
  function subtotal() { return cart.reduce(function (s, c) { return s + c.price * c.qty; }, 0); }
  function renderCart() {
    var host = document.getElementById('cartItems');
    host.textContent = '';
    document.getElementById('cartEmpty').hidden = cart.length > 0;
    document.getElementById('checkoutArea').hidden = cart.length === 0;
    cart.forEach(function (c, idx) {
      var row = el('div', 'cart-item');
      var img = el('img'); img.src = c.image; img.alt = ''; row.appendChild(img);
      var meta = el('div', 'meta');
      meta.appendChild(el('strong', null, c.name));
      if (c.variant) meta.appendChild(el('div', null, c.variant));
      meta.appendChild(el('div', 'price', money(c.price * c.qty)));
      var qty = el('span', 'qty');
      var minus = el('button', null, '−'); minus.type = 'button'; minus.setAttribute('aria-label', 'تقليل كمية ' + c.name);
      var plus = el('button', null, '+'); plus.type = 'button'; plus.setAttribute('aria-label', 'زيادة كمية ' + c.name);
      minus.addEventListener('click', function () {
        c.qty--; if (c.qty <= 0) cart.splice(idx, 1);
        MazijStore.saveCart(cart); renderCartCount(); renderCart();
      });
      plus.addEventListener('click', function () {
        c.qty++; MazijStore.saveCart(cart); renderCartCount(); renderCart();
      });
      qty.appendChild(minus); qty.appendChild(el('span', null, String(c.qty))); qty.appendChild(plus);
      meta.appendChild(qty);
      row.appendChild(meta); host.appendChild(row);
    });
    if (cart.length) {
      var t = MazijStore.calcTotals(subtotal());
      var totals = document.getElementById('totals');
      totals.textContent = '';
      [['مبلغ الطلب', money(t.subtotal)],
       ['الشحن', t.freeShipping ? 'مجاني' : money(t.shipping)],
       ['الديبوزيت المطلوب الآن', money(t.deposit)],
       ['الباقي عند الاستلام', money(t.remaining)]].forEach(function (r, i) {
        var d = el('div', i === 3 ? 'grand' : null);
        d.appendChild(el('span', null, r[0])); d.appendChild(el('span', null, r[1]));
        totals.appendChild(d);
      });
      var note = el('p', null, t.freeShipping
        ? 'طلبك فوق ' + settings.freeAbove + ' جنيه: الشحن مجاني والديبوزيت ' + settings.depositPercent + '% من مبلغ الطلب.'
        : 'الديبوزيت بقيمة الشحن، والباقي هو مبلغ الطلب عند الاستلام.');
      note.style.color = 'var(--muted)'; note.style.fontSize = '.88rem';
      totals.appendChild(note);
    }
  }

  // ---------- proof upload ----------
  document.getElementById('proofInput').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 800 / img.width);
        var canvas = document.createElement('canvas');
        canvas.width = img.width * scale; canvas.height = img.height * scale;
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        proofData = canvas.toDataURL('image/jpeg', 0.72);
        var prev = document.getElementById('proofPreview');
        prev.src = proofData; prev.hidden = false;
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  // ---------- checkout ----------
  document.getElementById('checkoutForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!cart.length) return;
    var fd = new FormData(e.target);
    var phone = String(fd.get('phone')).replace(/[\s-]/g, '');
    if (!/^01[0-9]{9}$/.test(phone)) { toast('اكتب رقم تلفون مصري صحيح من 11 رقم يبدأ بـ01'); return; }
    var t = MazijStore.calcTotals(subtotal());
    var orderId = 'MZ-' + Date.now().toString(36).toUpperCase().slice(-6);
    var order = {
      id: orderId, createdAt: new Date().toISOString(), status: 'جديد',
      customer: { name: fd.get('name'), phone: phone, governorate: fd.get('governorate'),
        address: fd.get('address'), notes: fd.get('notes') || '' },
      items: JSON.parse(JSON.stringify(cart)), totals: t,
      payMethod: fd.get('pay'), depositMethod: fd.get('depositPay'),
      proof: proofData || ''
    };
    MazijStore.addOrder(order);
    var lines = ['طلب جديد من متجر مَزيج', 'رقم الطلب: ' + orderId, 'الاسم: ' + order.customer.name,
      'التلفون: ' + phone, 'المحافظة: ' + order.customer.governorate, 'العنوان: ' + order.customer.address];
    if (order.customer.notes) lines.push('ملاحظات: ' + order.customer.notes);
    lines.push('--- المنتجات ---');
    cart.forEach(function (c) {
      lines.push('• ' + c.name + (c.variant ? ' (' + c.variant + ')' : '') + ' × ' + c.qty + ' = ' + money(c.price * c.qty));
    });
    lines.push('--- الحساب ---', 'مبلغ الطلب: ' + money(t.subtotal),
      'الشحن: ' + (t.freeShipping ? 'مجاني' : money(t.shipping)),
      'الديبوزيت: ' + money(t.deposit) + ' (' + order.depositMethod + ' على ' + window.MAZIJ_CONFIG.depositNumber + ')',
      'الباقي عند الاستلام: ' + money(t.remaining), 'طريقة دفع الباقي: ' + order.payMethod,
      'إثبات الديبوزيت: ' + (proofData ? 'تم رفعه في الموقع' : 'لم يُرفع بعد'));
    var wa = 'https://wa.me/' + window.MAZIJ_CONFIG.whatsapp + '?text=' + encodeURIComponent(lines.join('\n'));
    document.getElementById('orderDone').hidden = false;
    document.getElementById('orderDoneText').textContent = 'تم تسجيل طلبك برقم ' + orderId;
    document.getElementById('proofWa').href = 'https://wa.me/' + window.MAZIJ_CONFIG.whatsapp +
      '?text=' + encodeURIComponent('أنا رفعت إثبات تحويل الديبوزيت لطلب رقم ' + orderId + ' في متجر مَزيج');
    cart = []; MazijStore.saveCart(cart); renderCartCount();
    window.open(wa, '_blank');
    toast('تم تسجيل الطلب ' + orderId);
    renderCart();
    document.getElementById('checkoutArea').hidden = false;
    document.getElementById('cartEmpty').hidden = true;
  });

  renderCatalog();
  renderCartCount();
  refreshPkg();
})();
