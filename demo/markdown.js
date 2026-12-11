// Small Markdown renderer for assistant replies.
// Safety: the whole text is HTML-escaped FIRST, then only fixed tags are added,
// so nothing from a model reply (or an email it read) can become a live element.
// Links are left as plain text on purpose.
(function (root) {
  "use strict";

  function escapeHtml(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function inline(s) {
    return s.split(/(`[^`]+`)/).map(function (part) {
      if (/^`[^`]+`$/.test(part)) return "<code>" + part.slice(1, -1) + "</code>";
      return part
        .replace(/\*\*(?=\S)(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^*\w])\*(?=\S)([^*]+?)\*(?!\w)/g, "$1<em>$2</em>");
    }).join("");
  }

  var BULLET = /^\s*[-*•]\s+/;
  var NUMBER = /^\s*\d+[.)]\s+/;
  var HEADING = /^(#{1,3})\s+(.*)$/;
  var FENCE = /^\s*```/;

  function renderMarkdown(text) {
    var lines = escapeHtml(String(text == null ? "" : text)).split(/\r?\n/);
    var out = [], i = 0, m;
    while (i < lines.length) {
      var line = lines[i];
      if (FENCE.test(line)) {
        var code = [];
        i++;
        while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push("<pre><code>" + code.join("\n") + "</code></pre>");
      } else if ((m = line.match(HEADING))) {
        var level = m[1].length + 2;
        out.push("<h" + level + ">" + inline(m[2]) + "</h" + level + ">");
        i++;
      } else if (BULLET.test(line) || NUMBER.test(line)) {
        var pattern = BULLET.test(line) ? BULLET : NUMBER;
        var tag = pattern === BULLET ? "ul" : "ol";
        var items = [];
        while (i < lines.length && pattern.test(lines[i])) {
          items.push("<li>" + inline(lines[i++].replace(pattern, "")) + "</li>");
        }
        out.push("<" + tag + ">" + items.join("") + "</" + tag + ">");
      } else if (!line.trim()) {
        i++;
      } else {
        var para = [];
        while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) &&
               !BULLET.test(lines[i]) && !NUMBER.test(lines[i])) {
          para.push(inline(lines[i++]));
        }
        out.push("<p>" + para.join("<br>") + "</p>");
      }
    }
    return out.join("");
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { renderMarkdown: renderMarkdown };
  else root.renderMarkdown = renderMarkdown;
})(this);
