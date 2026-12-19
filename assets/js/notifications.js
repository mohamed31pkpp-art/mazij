// صفحة إشعارات العميل: كل الإشعارات، تعليم مقروء/غير مقروء، حذف واحد/الكل.
// إشعار اكتمال الطلب يفضل ظاهر لحد ما العميل يعمله مقروء بنفسه، ووقتها
// بيتمسح (أو يحذفه يدويًا). إشعار طلب اتحذف بيختفي ويتمسح تلقائيًا.
(function () {
  'use strict';
  var host = document.getElementById('notifHost');
  var UI = window.MazijUI;
  var el = UI.el;
  var current = [], notifList = null, orderList = null, cleanedKey = '';

  function card(title) {
    var c = el('section', 'account-card');
    c.appendChild(el('h2', null, title));
    return c;
  }
  function act(promise, msg) {
    promise.then(function () { if (msg) UI.toast(msg); })
      .catch(function () { UI.toast('مكملش، حاول تاني'); });
  }
  function renderGuest() {
    host.textContent = '';
    var c = card('إشعاراتي');
    c.appendChild(el('p', null, 'سجل دخولك عشان تشوف إشعارات طلباتك هنا.'));
    var a = el('a', 'btn small', 'تسجيل الدخول');
    a.href = 'account.html';
    c.appendChild(a);
    host.appendChild(c);
  }
  function render() {
    var user = MazijCloud.user();
    if (!user) { renderGuest(); return; }
    host.textContent = '';
    var c = card('كل الإشعارات');
    var actions = el('div', 'notif-actions');
    var readAll = el('button', 'btn small ghost', 'تعليم الكل كمقروء');
    var unreadAll = el('button', 'btn small ghost', 'تعليم الكل كغير مقروء');
    var delAll = el('button', 'btn small ghost danger', 'حذف كل الإشعارات');
    [readAll, unreadAll, delAll].forEach(function (b) { b.type = 'button'; actions.appendChild(b); });
    c.appendChild(actions);
    var body = el('div', null, 'بنحمّل إشعاراتك…');
    c.appendChild(body);
    var back = el('a', 'btn ghost small', 'رجوع لحسابي وطلباتي');
    back.href = 'account.html'; back.style.marginTop = '8px';
    c.appendChild(back);
    host.appendChild(c);

    readAll.addEventListener('click', function () {
      if (current.length) act(MazijCloud.markNotificationsRead(current), 'اتعلمت كل الإشعارات كمقروءة');
    });
    unreadAll.addEventListener('click', function () {
      if (current.length) act(MazijCloud.markNotificationsUnread(current), 'بقت كل الإشعارات غير مقروءة');
    });
    delAll.addEventListener('click', function () {
      if (!current.length) return;
      if (!delAll.dataset.armed) {
        delAll.dataset.armed = '1'; delAll.textContent = 'متأكد؟ اضغط تاني لحذف الكل';
        setTimeout(function () { delete delAll.dataset.armed; delAll.textContent = 'حذف كل الإشعارات'; }, 4000);
        return;
      }
      delete delAll.dataset.armed; delAll.textContent = 'حذف كل الإشعارات';
      act(MazijCloud.deleteNotifications(current), 'اتحذفت كل الإشعارات');
    });

    function draw() {
      if (!notifList) return;
      var list = notifList;
      if (orderList) {
        var live = {};
        orderList.forEach(function (o) { live[o.id] = true; });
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
      [readAll, unreadAll, delAll].forEach(function (b) { b.disabled = !list.length; });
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
          act(n.read ? MazijCloud.markNotificationsUnread([n])
                     : MazijCloud.markNotificationsRead([n]),
              n.read ? 'بقى غير مقروء' : 'اتعلم كمقروء');
        });
        var del = el('button', 'btn small ghost danger', 'حذف الإشعار');
        del.type = 'button';
        del.addEventListener('click', function () {
          del.disabled = true;
          act(MazijCloud.deleteNotifications([n]), 'اتحذف الإشعار');
        });
        rowActions.appendChild(toggle); rowActions.appendChild(del);
        row.appendChild(rowActions);
        body.appendChild(row);
      });
    }
    MazijCloud.watchNotifications(function (list) { notifList = list; draw(); });
    MazijCloud.watchMyOrders(function (list) { orderList = list; draw(); });
  }
  MazijCloud.ready.then(render);
  MazijCloud.onAuth(function () { render(); });
})();
