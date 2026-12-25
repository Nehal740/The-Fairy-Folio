/* ==========================================================
   The Fairy Folio — storybook decoration layer
   Places the supplied fairy-tale elements in the side gutters
   of marketing pages. Purely decorative: aria-hidden, no pointer
   events, hidden when there is no spare room, still when the
   visitor prefers reduced motion. Safe to remove (delete this
   file, css/elements.css and their two tags in index.html).
   ========================================================== */
(function () {
  "use strict";
  var DIR = "assets/img/elements/";
  // slug, intrinsic aspect (w/h of the trimmed artwork), side, vertical offset, rotation, size factor
  var SEQ = [
    ["butterfly", 1.075, "r", 10, 12, 1.0],
    ["castle", 0.82, "r", 8, 0, 1.15],
    ["frog", 1.08, "r", 12, 6, 1.0],
    ["heel", 1.36, "l", 16, 10, 1.0],
    ["magical-flower", 0.91, "r", 10, -8, 1.05],
    ["pink-bow", 1.33, "l", 14, 8, 0.95],
    ["apple", 0.84, "r", 14, 10, 0.9],
    ["hand-mirror", 0.56, "l", 8, -12, 1.1],
    ["fairy-carriage", 0.9, "r", 12, 0, 1.1],
    ["tower", 0.37, "l", 6, 4, 1.35]
  ];
  var ROUTES = { "": 1, "category": 1, "about": 1, "shop": 1 };
  var main, mo, raf = 0, items = [], reduce = false;
  try { reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}

  function routeAllowed() {
    var h = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
    if (location.hash && location.hash.indexOf("#/") !== 0) return false;
    return ROUTES.hasOwnProperty(h);
  }

  function build() {
    if (!main) return;
    mo.disconnect();
    items = [];
    var old = main.querySelectorAll(".ff-deco, .ff-hero-el");
    for (var i = 0; i < old.length; i++) old[i].remove();
    var heroArt = main.querySelector(".hero-art");
    if (heroArt && routeAllowed()) {
      [["crown", 1.49, "a"], ["star", 1.02, "b"]].forEach(function (d) {
        var im = document.createElement("img");
        im.src = DIR + d[0] + "-256.webp"; im.srcset = DIR + d[0] + "-256.webp 256w, " + DIR + d[0] + "-512.webp 512w";
        im.sizes = "84px"; im.alt = ""; im.setAttribute("aria-hidden", "true"); im.decoding = "async";
        im.width = 256; im.height = Math.round(256 / d[1]); im.className = "ff-hero-el ff-hero-el--" + d[2];
        im.onerror = function () { this.remove(); };
        heroArt.appendChild(im);
      });
    }
    var hosts = main.querySelectorAll(".section");
    if (routeAllowed() && hosts.length) {
      var n = 0;
      for (var h = 0; h < hosts.length && n < SEQ.length; h++) {
        var host = hosts[h];
        // skip cramped or dark sections
        if (host.offsetHeight < 380) continue;
        var s = SEQ[n++];
        var layer = document.createElement("div");
        layer.className = "ff-deco ff-deco--" + s[2];
        layer.setAttribute("aria-hidden", "true");
        var img = document.createElement("img");
        img.src = DIR + s[0] + "-256.webp";
        img.srcset = DIR + s[0] + "-256.webp 256w, " + DIR + s[0] + "-512.webp 512w";
        img.sizes = "(max-width: 1500px) 110px, 150px";
        img.alt = ""; img.loading = "lazy"; img.decoding = "async";
        img.width = 256; img.height = Math.round(256 / s[1]);
        img.draggable = false;
        img.style.setProperty("--aspect", s[1]);
        img.onerror = function () { this.parentNode && this.parentNode.remove(); };
        layer.style.setProperty("--top", s[3] + "%");
        layer.style.setProperty("--rot", s[4] + "deg");
        layer.style.setProperty("--k", s[5]);
        layer.style.animationDelay = (-n * 1.3) + "s";
        layer.appendChild(img);
        host.classList.add("ff-has-deco");
        host.insertBefore(layer, host.firstChild);
        items.push({ host: host, el: layer });
      }
    }
    observe();
    tick();
  }

  function tick() {
    raf = 0;
    if (reduce || !items.length) return;
    var vh = window.innerHeight;
    for (var i = 0; i < items.length; i++) {
      var r = items[i].host.getBoundingClientRect();
      if (r.bottom < -50 || r.top > vh + 50) continue;
      // -1 (section entering) .. 1 (leaving): gentle drift only
      var p = ((r.top + r.height / 2) - vh / 2) / (vh / 2 + r.height / 2);
      items[i].el.style.setProperty("--py", (p * -26).toFixed(1) + "px");
    }
  }
  function onScroll() { if (!raf) raf = requestAnimationFrame(tick); }

  var deb;
  function schedule() { clearTimeout(deb); deb = setTimeout(build, 80); }
  function observe() { mo.observe(main, { childList: true }); }

  function init() {
    main = document.getElementById("main");
    if (!main) return;
    mo = new MutationObserver(schedule);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    schedule();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
