// صفحة منتج ثابتة: شراء، اسأل واتساب، منتجات شبيهة، سعر حي من الداتا بيز
(function () {
  'use strict';
  var id = window.MAZIJ_PRODUCT_ID;
  if (!id) return;
  try {
    var rv = JSON.parse(localStorage.getItem('mazij_recent_v1') || '[]').filter(function (x) { return x !== id; });
    rv.unshift(id); localStorage.setItem('mazij_recent_v1', JSON.stringify(rv.slice(0, 12)));
  } catch (e) {}
  function wire() {
    var p = MazijStore.getProducts().find(function (x) { return x.id === id; });
    if (!p) return;
    document.dispatchEvent(new CustomEvent('mazij:product-view', { detail: { id: p.id, name: p.name } }));
    var original = p.type === 'perfume' && p.prices ? p.prices['100'] : p.price;
    var priceEl = document.getElementById('productPrice');
    if (priceEl && window.MazijUI) MazijUI.priceBlock(priceEl, original);
    // العنوان وقائمة الأحجام من الداتا بيز الحية، عشان تعديل السعر من
    // الداشبورد ما يسيبش الصفحة الثابتة بسعر قديم يبان خصم مكرر.
    if (original != null && window.MazijSale) {
      document.title = p.name + ' — ' + MazijSale(original) +
        ' جنيه بدل ' + original + ' | مَزيج';
    }
    var sizeList = document.querySelector('.size-list');
    if (sizeList && p.prices) {
      sizeList.textContent = '';
      Object.keys(p.prices).sort(function (a, b) { return b - a; })
        .forEach(function (size) {
          var li = document.createElement('li');
          var old = document.createElement('s');
          old.textContent = p.prices[size] + ' جنيه';
          var now = document.createElement('strong');
          now.style.color = '#e5484d';
          now.textContent = MazijSale(p.prices[size]) + ' جنيه';
          li.appendChild(document.createTextNode(size + ' مل — '));
          li.appendChild(old);
          li.appendChild(document.createTextNode(' '));
          li.appendChild(now);
          sizeList.appendChild(li);
        });
    }
    var stockEl = document.getElementById('productStock');
    if (stockEl && p.stock != null && p.stock > 0 && p.stock <= 3) {
      stockEl.textContent = 'باقي ' + p.stock + ' بس في المخزون';
      stockEl.hidden = false;
    }
    var buy = document.getElementById('productBuy');
    if (buy && !buy.dataset.wired) {
      buy.dataset.wired = '1';
      buy.addEventListener('click', function () {
        var fresh = MazijStore.getProducts().find(function (x) { return x.id === id; }) || p;
        MazijUI.openProductModal(fresh);
      });
    }
    var ask = document.getElementById('productAsk');
    if (ask) {
      ask.href = MazijUI.whatsapp + '?text=' + encodeURIComponent(
        'أهلًا مَزيج، عايز أسأل عن: ' + p.name + ' — سعره بعد الخصم ' +
        MazijUI.money(MazijSale(original)) + '\n' + location.href);
    }
  }
  if (window.MazijCloud && MazijCloud.configured) {
    MazijCloud.productsReady.then(wire);
    setTimeout(wire, 1200);
  } else wire();
})();
