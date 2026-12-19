// عرض منتجات متجر مَزيج وفلاترها وباكدج التيستر وفورم الطلب الخاص.
// البيانات من MazijStore فقط، وكل عنصر يُبنى بـcreateElement وtextContent.
(function () {
  'use strict';
  // انتظر مزامنة المنتجات من الداتا بيز قبل أول عرض (بحد أقصى داخل cloud.js)
  if (window.MazijCloud && MazijCloud.configured && !window.__mazijCatalogWaited) {
    window.__mazijCatalogWaited = true;
    MazijCloud.productsReady.then(function () {
      var script = document.createElement('script');
      script.src = window.MAZIJ_BASE + 'assets/js/catalog.js?v=20261219sec1';
      document.body.appendChild(script);
    });
    return;
  }
  var UI = window.MazijUI;
  var NO_ONHAND = { 'watch-142': 1, 'watch-83': 1, 'watch-144': 1 };
  var el = UI.el, money = UI.money;
  var products, sections;
  try {
    products = MazijStore.getProducts();
    sections = MazijStore.getSections().filter(function (x) { return !x.hidden; });
    if (!products || !products.length) throw new Error('empty');
  } catch (e) {
    var host = document.getElementById('catalogHost') || document.getElementById('gridHost');
    if (host) {
      var box = el('div', 'error-box');
      box.appendChild(UI.icon('ri-error-warning-line'));
      box.appendChild(el('p', null, 'حصلت مشكلة في تحميل المنتجات. حدّث الصفحة أو كلمنا واتساب على ' + MazijStore.getSettings().shopPhone + '.'));
      host.appendChild(box);
    }
    return;
  }

  var BOTTLES = {
    '100': 'assets/img/bottle-100ml.webp', '50': 'assets/img/bottle-50ml.webp',
    '30': 'assets/img/bottle-30ml.webp',
    plain30: 'assets/img/plain-bottle-30ml.webp',
    plain50: 'assets/img/plain-bottle-50ml.webp',
    tester: 'assets/img/testers-5-10ml.webp'
  };
  var VARIANTS = [
    { key: '100', label: '100 مل' }, { key: '50', label: '50 مل' }, { key: '30', label: '30 مل' },
    { key: 'plain30', label: 'زجاجة عادية 30 مل', price: 150 },
    { key: 'plain50', label: 'زجاجة عادية 50 مل', price: 200 },
    { key: 'tester10', label: 'تيستر 10 مل', price: 60 },
    { key: 'tester5', label: 'تيستر 5 مل', price: 30 }
  ];
  function variantPrice(p, v) { return v.price != null ? v.price : p.prices[v.key]; }
  function variantImage(v) {
    if (v.key === 'plain30') return BOTTLES.plain30;
    if (v.key === 'plain50') return BOTTLES.plain50;
    if (v.key.indexOf('tester') === 0) return BOTTLES.tester;
    return BOTTLES[v.key];
  }
  function sectionTitle(id) {
    var s = sections.find(function (x) { return x.id === id; });
    return s ? s.title : id;
  }

  function nameClass(p) {
    if (p.type === 'musk' || p.section === 'musk') return 'pname pname-musk';
    if (p.section === 'women-perfume') return 'pname pname-women';
    if (p.section === 'winter') return 'pname pname-winter';
    if (p.section === 'oud') return 'pname pname-oud';
    if (p.type === 'perfume') return 'pname pname-men';
    return 'pname';
  }
  function askBtn(p, original) {
    var a = el('a', 'btn small ghost ask-wa-card', 'اسأل واتساب');
    a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', 'اسأل عن ' + p.name + ' واتساب');
    a.href = UI.whatsapp + '?text=' + encodeURIComponent('أهلًا مَزيج، عايز أسأل عن: ' + p.name +
      ' — سعره بعد الخصم ' + money(MazijSale(original)));
    return a;
  }
  function lowStock(p, body) {
    if (p.stock != null && p.stock > 0 && p.stock <= (MazijStore.getSettings().lowStockThreshold != null ? MazijStore.getSettings().lowStockThreshold : 3)) {
      body.appendChild(el('p', 'stock-low', 'باقي ' + p.stock + ' بس في المخزون'));
    }
  }
  function favButton(p) {
    var b = el('button', 'fav-btn');
    b.type = 'button';
    function sync() {
      var on = window.MazijCloud && MazijCloud.isFavorite(p.id);
      b.classList.toggle('on', Boolean(on));
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', (on ? 'إزالة ' : 'إضافة ') + p.name + (on ? ' من المفضلة' : ' للمفضلة'));
      b.textContent = '';
      b.appendChild(UI.icon(on ? 'ri-heart-fill' : 'ri-heart-line'));
    }
    b.addEventListener('click', function () {
      if (!window.MazijCloud) return;
      var added = MazijCloud.toggleFavorite(p.id);
      UI.toast(added ? 'اتضاف للمفضلة: ' + p.name : 'اتشال من المفضلة: ' + p.name);
      sync();
    });
    document.addEventListener('mazij:favorites', sync);
    sync();
    return b;
  }

  // ---------- كروت ----------
  function perfumeCard(p, tag) {
    var card = el('article', 'card' + (p.available ? '' : ' out'));
    var ph = el('div', 'ph');
    if (tag) ph.appendChild(el('span', 'tag', tag));
    ph.appendChild(favButton(p));
    var img = el('img'); img.src = MazijImg(BOTTLES['100']); img.alt = p.name; img.loading = 'lazy';
    img.style.cursor = 'pointer';
    img.title = 'تفاصيل ومكونات ' + p.name;
    img.addEventListener('click', function () { UI.openProductModal(p); });
    ph.appendChild(img); card.appendChild(ph);
    var body = el('div', 'body');
    var title = el('h3', nameClass(p), p.name);
    title.style.cursor = 'pointer';
    title.title = 'تفاصيل ومكونات ' + p.name;
    title.addEventListener('click', function () { UI.openProductModal(p); });
    body.appendChild(title);
    var price = el('div', 'price');
    body.appendChild(price);
    var select = el('select', 'size-select');
    select.setAttribute('aria-label', 'اختيار حجم ' + p.name);
    VARIANTS.forEach(function (v, i) {
      var o = el('option', null, v.label + ' — ' + money(MazijSale(variantPrice(p, v))) + ' بدل ' + money(variantPrice(p, v)));
      o.value = String(i);
      select.appendChild(o);
    });
    body.appendChild(select);
    var actions = el('div', 'actions');
    var add = el('button', 'btn small', p.available ? 'أضف للسلة' : 'نفدت الكمية');
    add.type = 'button'; add.disabled = !p.available;
    add.setAttribute('aria-label', 'إضافة ' + p.name + ' للسلة');
    function current() { return VARIANTS[+select.value]; }
    function refresh() {
      UI.priceBlock(price, variantPrice(p, current()));
      img.src = MazijImg(variantImage(current()));
    }
    select.addEventListener('change', refresh);
    add.addEventListener('click', function () {
      var v = current();
      UI.addToCart({ id: p.id + '-' + v.key, productId: p.id, name: p.name, variant: v.label,
        price: MazijSale(variantPrice(p, v)), original: variantPrice(p, v), image: variantImage(v) });
    });
    var details = el('button', 'btn small details', 'التفاصيل والمكونات');
    details.type = 'button';
    details.setAttribute('aria-label', 'تفاصيل ومكونات ' + p.name);
    details.addEventListener('click', function () { UI.openProductModal(p); });
    actions.appendChild(add);
    actions.appendChild(details);
    body.appendChild(actions);
    lowStock(p, body);
    body.appendChild(askBtn(p, variantPrice(p, VARIANTS[0])));
    card.appendChild(body);
    refresh();
    return card;
  }

  function itemCard(p, tag) {
    var card = el('article', 'card' + (p.available ? '' : ' out'));
    var ph = el('div', 'ph');
    if (tag) ph.appendChild(el('span', 'tag', tag));
    ph.appendChild(favButton(p));
    var img = el('img');
    img.src = MazijImg((p.images && p.images[0]) || BOTTLES['100']);
    img.alt = p.name; img.loading = 'lazy';
    ph.appendChild(img);
    // علامات دائرية صغيرة لموديلات/ألوان المنتج: تمرير أو ضغط يبدّل الصورة
    if (p.options && p.options.length > 1) {
      var dots = el('div', 'variant-dots');
      p.options.forEach(function (opt, i) {
        var dot = el('button', 'variant-dot' + (i === 0 ? ' active' : ''));
        dot.type = 'button';
        dot.title = opt.label;
        dot.setAttribute('aria-label', 'عرض موديل ' + opt.label + ' من ' + p.name);
        var thumb = el('img'); thumb.src = MazijImg(opt.image); thumb.alt = ''; thumb.loading = 'lazy';
        dot.appendChild(thumb);
        function show(e) {
          if (e) e.stopPropagation();
          img.src = MazijImg(opt.image);
          dots.querySelectorAll('.variant-dot').forEach(function (d) { d.classList.remove('active'); });
          dot.classList.add('active');
        }
        dot.addEventListener('mouseenter', show);
        dot.addEventListener('focus', show);
        dot.addEventListener('click', show);
        dots.appendChild(dot);
      });
      ph.appendChild(dots);
    }
    card.appendChild(ph);
    var body = el('div', 'body');
    var ititle = el('h3', nameClass(p));
    var ilink = el('a', 'card-title-link', p.name);
    ilink.href = window.MAZIJ_BASE + 'product/' + encodeURIComponent(p.id) + '.html';
    ititle.appendChild(ilink);
    body.appendChild(ititle);
    var badges = el('div', 'badges');
    if (p.details && p.details.indexOf('ضد الماء') !== -1) {
      var wb = el('span', 'badge');
      wb.appendChild(UI.icon('ri-drop-line'));
      wb.appendChild(document.createTextNode('ضد الماء'));
      badges.appendChild(wb);
    }
    if (p.caseIncluded) badges.appendChild(el('span', 'badge', 'مع العلبة والمنديل'));
    if (p.type === 'musk') badges.appendChild(el('span', 'badge', 'بليه 7 جرام خام'));
    if (p.options && p.options.length) badges.appendChild(el('span', 'badge', 'متعدد الألوان'));
    if (p.type === 'watch' && !NO_ONHAND[p.id]) {
      var oh = el('button', 'badge onhand-hint', 'شوفها على الإيد');
      oh.type = 'button';
      oh.setAttribute('aria-label', 'عرض ' + p.name + ' على الإيد');
      oh.addEventListener('click', function () { UI.openProductModal(p, 'onhand'); });
      badges.appendChild(oh);
    }
    if (badges.children.length) body.appendChild(badges);
    var iprice = el('div', 'price'); UI.priceBlock(iprice, p.price); body.appendChild(iprice);

    var caseCb = null;
    if (p.type === 'glasses' && !p.caseIncluded) {
      var lbl = el('label', 'case-check');
      caseCb = el('input'); caseCb.type = 'checkbox';
      caseCb.setAttribute('aria-label', 'إضافة علبة ومنديل لـ' + p.name);
      lbl.appendChild(caseCb);
      lbl.appendChild(el('span', null, 'إضافة علبة ومنديل (+' + money(MazijSale(50)) + ' بدل ' + money(50) + ')'));
      body.appendChild(lbl);
    }

    var actions = el('div', 'actions');
    var add = el('button', 'btn small', p.available ? 'أضف للسلة' : 'نفدت الكمية');
    add.type = 'button'; add.disabled = !p.available;
    add.setAttribute('aria-label', 'إضافة ' + p.name + ' للسلة');
    add.addEventListener('click', function () {
      if (p.options && p.options.length) { UI.openProductModal(p); return; }
      var extra = caseCb && caseCb.checked ? MazijSale(50) : 0;
      UI.addToCart({
        id: p.id + (extra ? '-case' : ''), productId: p.id, name: p.name,
        variant: extra ? 'مع علبة ومنديل' : '', price: MazijSale(p.price) + extra, original: p.price + (extra ? 50 : 0),
        image: (p.images && p.images[0]) || BOTTLES['100']
      });
    });
    var details = el('button', 'btn small details', 'التفاصيل');
    details.type = 'button';
    details.setAttribute('aria-label', 'تفاصيل ' + p.name);
    details.addEventListener('click', function () { UI.openProductModal(p); });
    actions.appendChild(add);
    actions.appendChild(details);
    body.appendChild(actions);
    lowStock(p, body);
    body.appendChild(askBtn(p, p.price));
    card.appendChild(body);
    return card;
  }

  function cardFor(p, tag) {
    return p.type === 'perfume' ? perfumeCard(p, tag) : itemCard(p, tag);
  }
  function hideSkeleton() {
    var sk = document.getElementById('skeleton');
    if (sk) sk.hidden = true;
  }

  // ---------- تصنيف الساعات والنظارات للفلاتر ----------
  function watchMeta(p) {
    var d = p.details || '';
    if (p.sub === 'leather-men') return { gender: 'men', types: ['leather'] };
    if (p.sub === 'metal-men') return { gender: 'men', types: ['metal'] };
    if (p.sub === 'rubber-fabric') return { gender: 'men', types: ['rubber'] };
    if (p.sub === 'kids' || p.id === 'watch-108' || (p.name || '').indexOf('أطفال') !== -1) return { gender: 'kids', types: ['digital'] };
    if (p.sub === 'digital-sport') {
      if (p.id === 'watch-110') return { gender: 'women', types: ['digital', 'metal'] };
      if (p.id === 'watch-109') return { gender: 'men', types: ['digital', 'metal'] };
      if (p.id === 'watch-105' || p.id === 'watch-106') return { gender: 'men', types: ['digital', 'rubber'] };
      return { gender: 'men', types: ['digital'] };
    }
    // حريمي: النوع من وصف الحزام
    if (d.indexOf('رابر') !== -1) return { gender: 'women', types: ['rubber'] };
    if (d.indexOf('جلد') !== -1) return { gender: 'women', types: ['leather'] };
    return { gender: 'women', types: ['metal'] };
  }
  function glassesMeta(p) {
    var map = {
      'italian': ['men', 'italian'], 'brands': ['men', 'brands'],
      'lacoste': ['men', 'lacoste'], 'light-men': ['men', 'light'],
      'women': ['women', 'women'], 'kids-boys': ['kids', 'kids-boys'],
      'kids-girls': ['kids', 'kids-girls']
    };
    var m = map[p.sub] || ['men', p.sub || ''];
    return { gender: m[0], types: [m[1]] };
  }

  // ---------- محرك قوائم المنتجات ----------
  // cfg: {list, groups:[{id,label}]|null, groupOf(p), chipsHost, chipDefs, match(p,state)}
  function initListing(cfg) {
    var state = { chip: 'all', gender: 'all', type: 'all', q: '', price: '' };
    var initialQ = MazijSecurity.cap(
      new URLSearchParams(window.location.search).get('q') || '',
      MazijSecurity.limits.search);
    if (initialQ) state.q = UI.normalize(initialQ);
    var host = document.getElementById(cfg.hostId);
    var empty = document.getElementById('emptyState');
    var count = document.getElementById('resultsCount');

    function chipRow(hostId, defs, key) {
      var row = document.getElementById(hostId);
      if (!row) return;
      defs.forEach(function (def) {
        var b = el('button', 'chip', def.label);
        b.type = 'button';
        b.dataset.value = def.id;
        b.setAttribute('aria-pressed', state[key] === def.id ? 'true' : 'false');
        b.addEventListener('click', function () {
          state[key] = def.id;
          row.querySelectorAll('.chip').forEach(function (c) {
            c.setAttribute('aria-pressed', c.dataset.value === def.id ? 'true' : 'false');
          });
          render();
        });
        row.appendChild(b);
      });
    }
    if (cfg.chips) chipRow(cfg.chips.hostId, cfg.chips.defs, 'chip');
    if (cfg.genderChips) chipRow('genderChips', cfg.genderChips, 'gender');
    if (cfg.typeChips) chipRow('typeChips', cfg.typeChips, 'type');

    var search = document.getElementById('searchInput');
    if (search) search.maxLength = MazijSecurity.limits.search;
    if (search && initialQ) search.value = initialQ;
    if (search) search.addEventListener('input', function () {
      state.q = UI.normalize(MazijSecurity.cap(search.value, MazijSecurity.limits.search)); render();
    });
    var priceSel = document.getElementById('priceFilter');
    if (priceSel) priceSel.addEventListener('change', function () {
      state.price = priceSel.value; render();
    });
    var clear = document.getElementById('clearFilters');
    if (clear) clear.addEventListener('click', function () {
      state.q = ''; state.price = '';
      if (search) search.value = '';
      if (priceSel) priceSel.value = '';
      render();
    });

    function matches(p) {
      if (state.q && UI.normalize(p.name).indexOf(state.q) === -1) return false;
      if (state.price) {
        var parts = state.price.split('-');
        if (p.price < +parts[0] || p.price > +parts[1]) return false;
      }
      return cfg.match(p, state);
    }

    function render() {
      host.textContent = '';
      var list = cfg.list.filter(matches);
      if (count) count.textContent = 'عرض ' + list.length + ' منتج';
      if (empty) empty.hidden = list.length > 0;
      if (cfg.groups && state.chip === 'all') {
        cfg.groups.forEach(function (g) {
          var items = list.filter(function (p) { return cfg.groupOf(p) === g.id; });
          if (!items.length) return;
          var head = el('div', 'group-head'); head.id = g.id;
          head.appendChild(el('h2', null, g.title));
          head.appendChild(el('span', 'rule'));
          head.appendChild(el('span', 'count', items.length + ' منتج'));
          host.appendChild(head);
          var grid = el('div', 'grid');
          items.forEach(function (p) { grid.appendChild(cardFor(p)); });
          host.appendChild(grid);
        });
      } else {
        var grid2 = el('div', 'grid');
        list.forEach(function (p) { grid2.appendChild(cardFor(p)); });
        host.appendChild(grid2);
      }
      hideSkeleton();
    }
    render();
    return { render: render, state: state };
  }

  // ---------- الصفحات ----------
  var page = document.body.dataset.page;

  if (page === 'home') {
    var winterHost = document.getElementById('featuredWinter');
    products.filter(function (p) { return p.section === 'winter'; })
      .forEach(function (p) { winterHost.appendChild(perfumeCard(p, 'الاستوك الشتوي')); });
    var picksHost = document.getElementById('featuredPicks');
    var pickNames = ['بكرات روج', 'سوفاج', 'بلاك أوبيوم', 'مسك أبيض'];
    var pickIds = ['watch-83', 'glasses-165', 'wallet-199', 'watch-136'];
    pickNames.forEach(function (name) {
      var p = products.find(function (x) { return x.name === name; });
      if (p) picksHost.appendChild(cardFor(p, sectionTitle(p.section)));
    });
    pickIds.forEach(function (id) {
      var p = products.find(function (x) { return x.id === id; });
      if (p) picksHost.appendChild(cardFor(p, sectionTitle(p.section)));
    });
    var ps = document.getElementById('picksSkeleton'); if (ps) ps.hidden = true;
    try {
      var recentIds = JSON.parse(localStorage.getItem('mazij_recent_v1') || '[]');
      var recentHost = document.getElementById('recentlyViewed');
      var recentSec = document.getElementById('recentSection');
      var recent = recentIds.map(function (id) { return products.find(function (x) { return x.id === id; }); })
        .filter(Boolean).slice(0, 4);
      if (recentHost && recentSec && recent.length) {
        recentSec.hidden = false;
        recent.forEach(function (p) { recentHost.appendChild(cardFor(p, 'شوهد مؤخرًا')); });
      }
    } catch (e) {}
    if (!winterHost.children.length) winterHost.appendChild(el('p', 'empty-note', 'الاستوك الشتوي بيتحمل، افتح صفحة العطور لعرض كل الأنواع.'));
    if (!picksHost.children.length) { var pf = document.getElementById('picksFallback'); if (pf) pf.hidden = false; }
    hideSkeleton();
    if (window.MazijCloud && MazijCloud.listReviews) MazijCloud.ready.then(function () {
      return MazijCloud.listReviews();
    }).then(function (reviews) {
      var host = document.getElementById('reviewsGrid');
      if (!host || !reviews.length) return;
      reviews.forEach(function (r) {
        var card = el('article', 'review-card');
        card.appendChild(el('div', 'review-stars', '★★★★★'.slice(0, Math.max(1, Math.min(5, r.stars || 5)))));
        if (r.image && MazijSecurity.safeImageUrl(r.image)) { var rim = el('img'); rim.src = MazijSecurity.safeImageUrl(r.image); rim.alt = 'رأي عميل حقيقي في مَزيج'; rim.loading = 'lazy'; card.appendChild(rim); }
        if (r.text) card.appendChild(el('p', null, r.text));
        card.appendChild(el('strong', null, r.name || 'عميل مَزيج'));
        host.insertBefore(card, host.firstChild);
      });
    }).catch(function () {});
  }

  if (page === 'perfumes') {
    var cats = [
      { id: 'winter', label: 'الاستوك الشتوي' },
      { id: 'women-perfume', label: 'حريمي' },
      { id: 'fresh', label: 'رجالي فريش' },
      { id: 'oud', label: 'أعواد وشرقي' },
      { id: 'warm', label: 'دافئ وسهرة' },
      { id: 'musk', label: 'مسكات' }
    ];
    initListing({
      hostId: 'catalogHost',
      list: products.filter(function (p) {
        return cats.some(function (c) { return c.id === p.section; });
      }),
      chips: { hostId: 'catChips', defs: [{ id: 'all', label: 'الكل' }].concat(cats) },
      groups: cats.map(function (c) { return { id: c.id, title: sectionTitle(c.id) }; }),
      groupOf: function (p) { return p.section; },
      match: function (p, s) { return s.chip === 'all' || p.section === s.chip; }
    });
    initPackage();
  }

  if (page === 'watches') {
    initListing({
      hostId: 'gridHost',
      list: products.filter(function (p) { return p.section === 'watches'; }),
      genderChips: [
        { id: 'all', label: 'الكل' }, { id: 'men', label: 'رجالي' }, { id: 'women', label: 'حريمي' }, { id: 'kids', label: 'ساعات أطفال' }
      ],
      typeChips: [
        { id: 'all', label: 'كل الأنواع' }, { id: 'leather', label: 'جلد' },
        { id: 'metal', label: 'معدن' }, { id: 'digital', label: 'رقمية وسبورت' },
        { id: 'rubber', label: 'رابر وقماش' }
      ],
      match: function (p, s) {
        var m = watchMeta(p);
        return (s.gender === 'all' || m.gender === s.gender) &&
               (s.type === 'all' || m.types.indexOf(s.type) !== -1);
      }
    });
  }

  if (page === 'glasses') {
    initListing({
      hostId: 'gridHost',
      list: products.filter(function (p) { return p.section === 'glasses'; }),
      genderChips: [
        { id: 'all', label: 'الكل' }, { id: 'men', label: 'رجالي' },
        { id: 'women', label: 'حريمي' }, { id: 'kids', label: 'أطفال' }
      ],
      typeChips: [
        { id: 'all', label: 'كل الأنواع' }, { id: 'italian', label: 'إيطالي' },
        { id: 'brands', label: 'ماركات' }, { id: 'lacoste', label: 'لاكوست' },
        { id: 'light', label: 'خفيف' }, { id: 'women', label: 'حريمي' },
        { id: 'kids-boys', label: 'أطفال ولادي' }, { id: 'kids-girls', label: 'أطفال بناتي' }
      ],
      match: function (p, s) {
        var m = glassesMeta(p);
        return (s.gender === 'all' || m.gender === s.gender) &&
               (s.type === 'all' || m.types.indexOf(s.type) !== -1);
      }
    });
  }

  if (page === 'wallets') {
    initListing({
      hostId: 'gridHost',
      list: products.filter(function (p) { return p.section === 'wallets'; }),
      chips: { hostId: 'catChips', defs: [
        { id: 'all', label: 'الكل' }, { id: 'normal', label: 'جلد عادي' },
        { id: 'imported', label: 'جلد مستورد' }, { id: 'set', label: 'طقم هدية' }
      ] },
      match: function (p, s) { return s.chip === 'all' || p.sub === s.chip; }
    });
  }

  // ---------- باكدج التيستر ----------
  function initPackage() {
    var grid = document.getElementById('pkgGrid');
    if (!grid) return;
    var pkgSettings = MazijStore.getSettings();
    var pkgCount = Math.max(1, Number(pkgSettings.testerPackCount) || 6);
    if (pkgSettings.testerPackEnabled === false) {
      var pkgSec = document.getElementById('tester-package');
      if (pkgSec) pkgSec.hidden = true;
      return;
    }
    var names = [], genderOf = {};
    products.forEach(function (p) {
      if (p.type === 'perfume' && names.indexOf(p.name) === -1) {
        names.push(p.name);
        genderOf[p.name] = p.section === 'women-perfume' ? 'women' : 'men';
      }
    });
    var genderFilter = 'all';
    var selected = [];
    var size = 10;
    var labels = {};
    names.forEach(function (name) {
      var label = el('label');
      var cb = el('input'); cb.type = 'checkbox'; cb.value = name;
      cb.setAttribute('aria-label', 'اختيار ' + name + ' في الباكدج');
      cb.addEventListener('change', function () {
        if (cb.checked && selected.length < pkgCount) selected.push(name);
        else if (!cb.checked) selected = selected.filter(function (n) { return n !== name; });
        refresh();
      });
      label.appendChild(cb);
      label.appendChild(el('span', null, name));
      labels[name] = { label: label, cb: cb };
      grid.appendChild(label);
    });
    function refresh() {
      document.getElementById('pkgCount').textContent =
        'تم اختيار ' + selected.length + ' من ' + pkgCount;
      document.getElementById('pkgAdd').disabled = selected.length !== pkgCount;
      names.forEach(function (name) {
        var item = labels[name];
        item.cb.checked = selected.indexOf(name) !== -1;
        item.cb.disabled = !item.cb.checked && selected.length >= pkgCount;
      });
      var selHost = document.getElementById('pkgSelected');
      selHost.textContent = '';
      selected.forEach(function (name) {
        var chip = el('span', 'sel');
        chip.appendChild(el('span', null, name));
        var x = el('button', null, '×'); x.type = 'button';
        x.setAttribute('aria-label', 'إزالة ' + name + ' من الباكدج');
        x.addEventListener('click', function () {
          selected = selected.filter(function (n) { return n !== name; });
          refresh();
        });
        chip.appendChild(x);
        selHost.appendChild(chip);
      });
    }
    function setSize(s) {
      size = s;
      document.getElementById('pkg10').setAttribute('aria-pressed', s === 10 ? 'true' : 'false');
      document.getElementById('pkg5').setAttribute('aria-pressed', s === 5 ? 'true' : 'false');
    }
    document.getElementById('pkg10').addEventListener('click', function () { setSize(10); });
    document.getElementById('pkg5').addEventListener('click', function () { setSize(5); });
    var pkgSearch = document.getElementById('pkgSearch');
    if (pkgSearch) pkgSearch.maxLength = MazijSecurity.limits.search;
    function applyPkgFilter() {
      var q = pkgSearch ? UI.normalize(MazijSecurity.cap(pkgSearch.value, MazijSecurity.limits.search)) : '';
      names.forEach(function (name) {
        labels[name].label.hidden =
          (q && UI.normalize(name).indexOf(q) === -1) ||
          (genderFilter !== 'all' && genderOf[name] !== genderFilter);
      });
    }
    if (pkgSearch) pkgSearch.addEventListener('input', applyPkgFilter);
    document.querySelectorAll('[data-pkg-gender]').forEach(function (b) {
      b.addEventListener('click', function () {
        genderFilter = b.dataset.pkgGender;
        document.querySelectorAll('[data-pkg-gender]').forEach(function (x) {
          x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
        });
        applyPkgFilter();
      });
    });
    document.getElementById('pkgAdd').addEventListener('click', function () {
      if (selected.length !== pkgCount) return;
      UI.addToCart({
        id: 'pkg-' + size + '-' + selected.slice().sort().join('|'),
        name: 'باكدج تيستر ' + size + ' مل (' + pkgCount + ' أنواع)',
        variant: selected.join('، '),
        price: MazijSale(size === 10 ? pkgSettings.testerPack10Price : pkgSettings.testerPack5Price), original: (size === 10 ? pkgSettings.testerPack10Price : pkgSettings.testerPack5Price),
        image: BOTTLES.tester
      });
      selected = [];
      refresh();
    });
    refresh();
  }

  // ---------- فورم الطلب الخاص (واتساب فقط) ----------
  document.querySelectorAll('form.request-form').forEach(function (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(form);
      var phone = String(fd.get('phone')).replace(/[\s-]/g, '');
      if (!MazijRisk.validEgyptianMobile(phone)) {
        UI.toast('اكتب رقم موبايل مصري صحيح من 11 رقم يبدأ 010 أو 011 أو 012 أو 015');
        return;
      }
      if (!MazijStore.validFullName(fd.get('name'))) {
        UI.toast('اكتب اسمك'); return;
      }
      var productReq = MazijSecurity.cap(String(fd.get('product') || '').trim(), 200);
      var notesReq = MazijSecurity.cap(String(fd.get('notes') || '').trim(),
        MazijSecurity.limits.notes);
      if (productReq.length < 2) { UI.toast('اكتب بيانات المنتج المطلوب'); return; }
      var kind = form.dataset.kind || 'منتج';
      var lines = ['طلب خاص من متجر مَزيج',
        'بدوّر على ' + kind + ': ' + productReq,
        'الاسم: ' + MazijSecurity.cap(String(fd.get('name')).trim(), MazijSecurity.limits.name),
        'التلفون: ' + phone];
      if (notesReq) lines.push('تفاصيل إضافية: ' + notesReq);
      window.open(UI.whatsapp + '?text=' + encodeURIComponent(lines.join('\n')),
        '_blank', 'noopener,noreferrer');
      UI.toast('تم تجهيز طلبك، أكمل الإرسال على واتساب');
      form.reset();
    });
  });
})();

  // روابط السكاشن: بعد تحميل المنتجات انزل للسكشن المطلوب واثبت عنده
  (function hashScroll() {
    function go() {
      var id = decodeURIComponent((location.hash || '').slice(1));
      if (!id) return;
      var t = document.getElementById(id);
      if (t) t.scrollIntoView({ block: 'start' });
    }
    if (location.hash) { [50, 300, 800, 1600].forEach(function (ms) { setTimeout(go, ms); }); }
    window.addEventListener('hashchange', function () { setTimeout(go, 30); });
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href*="#"]');
      if (!a) return;
      var url;
      try { url = new URL(a.href, location.href); } catch (err) { return; }
      if (url.pathname === location.pathname && url.hash) {
        setTimeout(go, 30); setTimeout(go, 350);
      }
    });
  })();
