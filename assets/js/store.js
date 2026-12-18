// طبقة البيانات — منفصلة عن DOM. تعمل محليًا، وجاهزة للربط بـFirebase من config.js
(function () {
  var K = { products: 'mazij_products_v1', sections: 'mazij_sections_v1', settings: 'mazij_settings_v1', orders: 'mazij_orders_v1', cart: 'mazij_cart_v1' };
  var DEFAULT_SETTINGS = { shipping: 120, freeAbove: 3000, depositNormal: 120, depositPercent: 20, offerText: '',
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
    firebaseConfigured: function () {
      var f = (window.MAZIJ_CONFIG || {}).firebase || {};
      return Boolean(f.apiKey && f.projectId);
    },
    getProducts: function () { return read(K.products, null) || JSON.parse(JSON.stringify(window.MAZIJ_SEED.products)); },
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
    calcTotals: function (subtotal) {
      var s = this.getSettings();
      if (subtotal > s.freeAbove) {
        var dep = Math.round(subtotal * s.depositPercent / 100);
        return { subtotal: subtotal, shipping: 0, deposit: dep, remaining: subtotal - dep, freeShipping: true };
      }
      return { subtotal: subtotal, shipping: s.shipping, deposit: s.depositNormal, remaining: subtotal, freeShipping: false };
    }
  };
})();
