/* 天枢画布动效库运行时。
   与交互库运行时互相独立：只处理「怎么动」，不处理点击/开合等交互。
   沙箱约束（画布 iframe 与导出站均已满足）：
     - 只用内存状态，绝不读写浏览器持久化存储；
     - 绝不发起网络请求；
     - 不引用任何外部脚本/字体/图片。
   只有页面出现 data-ts-m-rise 或 data-ts-m-pausable 时才需要注入。 */
(function () {
  'use strict';
  if (window.__tianshu_motions__) return;
  window.__tianshu_motions__ = true;

  function qsa(root, sel) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function reduceMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /* 滚动入场：先武装（允许初始位移），进入视口后只显现一次。
     无 IntersectionObserver 或用户要求减少动效时直接呈现终态，绝不永久隐形。 */
  function initRise() {
    var roots = qsa(document, '[data-ts-m-rise]');
    if (!roots.length) return;

    function show(el) { el.classList.add('ts-m-rise--visible'); }

    if (reduceMotion() || typeof IntersectionObserver !== 'function') {
      roots.forEach(show);
      return;
    }

    roots.forEach(function (el) { el.classList.add('ts-m-rise--armed'); });

    var observer = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].isIntersecting) continue;
        show(entries[i].target);
        observer.unobserve(entries[i].target);
      }
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.1 });

    roots.forEach(function (el) { observer.observe(el); });
  }

  /* 页面级暂停：给 data-ts-m-pausable 的容器加 ts-m-paused。
     带 data-ts-m-pause-toggle 的按钮负责切换，并同步 aria-pressed 与文案。 */
  function initPause() {
    qsa(document, '[data-ts-m-pausable]').forEach(function (root) {
      qsa(root, '[data-ts-m-pause-toggle]').forEach(function (button) {
        var pausedLabel = button.getAttribute('data-ts-m-paused-label') || '继续演示';
        var runningLabel = button.getAttribute('data-ts-m-running-label') || button.textContent || '暂停演示';
        function apply(paused) {
          root.classList.toggle('ts-m-paused', paused);
          button.setAttribute('aria-pressed', paused ? 'true' : 'false');
          button.textContent = paused ? pausedLabel : runningLabel;
        }
        button.addEventListener('click', function () {
          apply(!root.classList.contains('ts-m-paused'));
        });
        apply(false);
      });
    });
  }

  function init() {
    initRise();
    initPause();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
