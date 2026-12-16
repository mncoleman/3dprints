// Shared header and footer. Pages include <div id="site-header"></div> and <div id="site-footer"></div>.
(function () {
  var repo = "https://github.com/mncoleman/3dprints";
  var h = document.getElementById("site-header");
  if (h) {
    h.className = "site-header";
    h.innerHTML = '<div class="wrap"><a class="brand" href="/">3D prints</a><nav aria-label="Site">' +
      '<a href="/">Catalog</a><a href="' + repo + '">GitHub</a></nav></div>';
  }
  var f = document.getElementById("site-footer");
  if (f) {
    f.className = "site-footer";
    f.innerHTML = '<div class="wrap"><p>Code is MIT licensed. Printable designs are CC BY-NC-SA 4.0. Third-party parts keep their own licenses.</p>' +
      '<p>Not affiliated with Bambu Lab. <a href="' + repo + '">Source on GitHub</a></p></div>';
  }
})();
