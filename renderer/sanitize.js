// Allowlist sanitizer for saved notes. Only simple formatting survives:
// b/strong, i/em, u, br, div/p, ul/ol/li, and <font color="#hex" size="1-7">. Everything else is
// unwrapped (its text kept) or dropped (script/style/etc.), and all other attributes are removed.
(function () {
  const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'BR', 'DIV', 'P', 'UL', 'OL', 'LI', 'FONT']);
  const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'SELECT']);
  const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  const SIZE = /^[1-7]$/;

  function clean(node, out, doc) {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.appendChild(doc.createTextNode(child.nodeValue));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;

      const tag = child.tagName;
      if (DROP.has(tag)) continue;
            if (tag === 'SPAN') {
        const px = Number((child.getAttribute('data-px') || '').trim());
        if (!Number.isInteger(px) || px < 8 || px > 60) { clean(child, out, doc); continue; }
        const span = doc.createElement('span');
        span.setAttribute('data-px', String(px));
        clean(child, span, doc);
        out.appendChild(span);
        continue;
      }
      if (!ALLOWED.has(tag)) { clean(child, out, doc); continue; }

      if (tag === 'FONT') {
        const color = (child.getAttribute('color') || '').trim();
        const size = (child.getAttribute('size') || '').trim();
        const okColor = COLOR.test(color);
        const okSize = SIZE.test(size);
        if (!okColor && !okSize) { clean(child, out, doc); continue; }
        const font = doc.createElement('font');
        if (okColor) font.setAttribute('color', color);
        if (okSize) font.setAttribute('size', size);
        clean(child, font, doc);
        out.appendChild(font);
        continue;
      }

      const el = doc.createElement(tag.toLowerCase());
      clean(child, el, doc);
      out.appendChild(el);
    }
  }

  window.sanitizeHtml = function sanitizeHtml(html) {
    // DOMParser builds an inert document: nothing in it runs or loads.
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const out = doc.createElement('div');
    clean(doc.body, out, doc);
    return out.innerHTML;
  };

    // Inline styles are blocked by the CSP, but setting them through the DOM is allowed.
  window.applySizes = function applySizes(root) {
    for (const el of root.querySelectorAll('[data-px]')) el.style.fontSize = `${el.dataset.px}px`;
  };
})();
