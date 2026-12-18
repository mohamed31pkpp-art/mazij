// طبقة البيانات — منفصلة عن DOM. تعمل محليًا، وجاهزة للربط بـFirebase من config.js
(function () {
  var K = { products: 'mazij_products_v1', sections: 'mazij_sections_v1', settings: 'mazij_settings_v1', orders: 'mazij_orders_v1', cart: 'mazij_cart_v1' };
  var DEFAULT_SETTINGS = { shipping: 120, shippingMitSalsil: 10, shippingDakahlia: 60, shippingOutside: 120, freeAbove: 3000, depositNormal: 120, depositPercent: 20, offerText: 'بمناسبة افتتاح موقع مَزيج: خصم 10% على طلبك بكوبون MAZIJ10',
    policyText: 'الاستبدال والاسترجاع خلال 24 ساعة من استلام الأوردر بالتواصل معنا، ولو عدّت المدة ولم يتواصل العميل فلا استرجاع ولا استبدال.' };
  function read(key, fallback) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  // حلّ مسار الصورة: في النسخة المنشورة تُضمّن الصور كـdata URI في MAZIJ_IMAGES
  window.MazijImg = function (path) {
    return (window.MAZIJ_IMAGES && window.MAZIJ_IMAGES[path]) || path;
  };
  window.MazijStore = {
    keys: K,
    // اسم حقيقي رباعي: 4 كلمات حروف فقط على الأقل، كل كلمة حرفين أو أكثر
    validFullName: function (name) {
      var words = String(name || '').trim().replace(/\s+/g, ' ').split(' ');
      if (words.length < 4) return false;
      return words.every(function (w) { return /^[\u0621-\u064A\u066E-\u06D3A-Za-z]{2,}$/.test(w); });
    },
    firebaseConfigured: function () {
      var f = (window.MAZIJ_CONFIG || {}).firebase || {};
      return Boolean(f.apiKey && f.projectId);
    },
    getProducts: function () {
      var list = read(K.products, null) || JSON.parse(JSON.stringify(window.MAZIJ_SEED.products));
      // نوتات العطور من الكتالوج دائمًا، حتى لو الكاش المحلي أقدم منها
      var seedNotes = {};
      window.MAZIJ_SEED.products.forEach(function (sp) {
        if (sp.notes) seedNotes[sp.id] = sp.notes;
      });
      list.forEach(function (p) { if (seedNotes[p.id]) p.notes = seedNotes[p.id]; });
      return list;
    },
    saveProducts: function (p) { return write(K.products, p); },
    getSections: function () { return read(K.sections, null) || JSON.parse(JSON.stringify(window.MAZIJ_SEED.sections)); },
    saveSections: function (s) { return write(K.sections, s); },
    getSettings: function () { return Object.assign({}, DEFAULT_SETTINGS, read(K.settings, {})); },
    saveSettings: function (s) { return write(K.settings, s); },
    getOrders: function () { return read(K.orders, []); },
    saveOrders: function (o) { return write(K.orders, o); },
    addOrder: function (order) { var o = this.getOrders(); o.unshift(order); return write(K.orders, o); },
    getCart: function () { return read(K.cart, []); },
    saveCart: function (c) { return write(K.cart, c); },
    shippingFor: function (zone) {
      var s = this.getSettings();
      if (zone === 'mit-salsil') return s.shippingMitSalsil != null ? s.shippingMitSalsil : 10;
      if (zone === 'dakahlia') return s.shippingDakahlia != null ? s.shippingDakahlia : 60;
      return s.shippingOutside != null ? s.shippingOutside : (s.shipping || 120);
    },
    calcTotals: function (subtotal, discount, zone) {
      var s = this.getSettings();
      discount = Math.min(discount || 0, subtotal);
      var net = subtotal - discount;
      if (zone === 'pickup') {
        return { subtotal: subtotal, discount: discount, net: net, shipping: 0, deposit: 0, remaining: net, freeShipping: false, pickup: true };
      }
      if (net > s.freeAbove) {
        var dep = Math.round(net * s.depositPercent / 100);
        return { subtotal: subtotal, discount: discount, net: net, shipping: 0, deposit: dep, remaining: net - dep, freeShipping: true };
      }
      var ship = this.shippingFor(zone);
      return { subtotal: subtotal, discount: discount, net: net, shipping: ship, deposit: ship, remaining: net, freeShipping: false };
    }
  };
})();
