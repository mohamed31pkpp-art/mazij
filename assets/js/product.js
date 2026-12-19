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
    var stockEl = document.getElementById('productStock');
    if (stockEl && p.stock != null && p.stock > 0 && p.stock <= 3) {
      stockEl.textContent = 'باقي ' + p.stock + ' بس في المخزون';
      stockEl.hidden = false;
    }
    var buy = document.getElementById('productBuy');
    if (buy) buy.addEventListener('click', function () { MazijUI.openProductModal(p); });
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
