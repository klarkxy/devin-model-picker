'use strict';

// Minimal DOM/window harness shared by the picker integration tests. The
// selector engine intentionally covers only the tag/class/attribute/:not/*
// and descendant shapes media/picker.js uses. Open shadow roots are modelled
// as nodeType 11 fragments that sit in their children's parentElement chain,
// so closest()/contains() stop at the boundary like the real DOM does.
function createPickerDomHarness() {
  const frames = [];
  const timers = [];
  let timerId = 1;
  function matchSimple(node, part) {
    if (!node || node.nodeType !== 1) return false;
    let rest = part.trim();
    const nots = [];
    rest = rest.replace(/:not\(([^)]+)\)/g, (_, inner) => { nots.push(inner); return ''; });
    for (const neg of nots) if (matchSimple(node, neg)) return false;
    if (rest[0] === '*') rest = rest.slice(1);
    const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (node.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length) {
      if (rest[0] === '.') {
        const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '#') {
        const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = rest.match(/^\[([^=\]]+)(?:="([^"]*)")?\]/);
        if (!m) return false;
        if (!node.hasAttribute(m[1])) return false;
        if (m[2] !== undefined && node.getAttribute(m[1]) !== m[2]) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }
  function matchSelector(node, sel) {
    const parts = sel.trim().split(/\s+/);
    if (!matchSimple(node, parts[parts.length - 1])) return false;
    let cur = node.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !matchSimple(cur, parts[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }
  function makeNode(nodeType, tagOrText) {
    const attrs = Object.create(null);
    const children = [];
    const listeners = new Map();
    const classes = new Set();
    let idVal = '';
    const node = {
      nodeType,
      tagName: nodeType === 1 ? String(tagOrText).toUpperCase() : undefined,
      childNodes: children,
      get children() { return children.filter(c => c.nodeType === 1); },
      get firstChild() { return children[0] || null; },
      get nextSibling() {
        const p = node.parentElement;
        if (!p) return null;
        const i = p.childNodes.indexOf(node);
        return i >= 0 ? p.childNodes[i + 1] || null : null;
      },
      get previousElementSibling() {
        const p = node.parentElement;
        if (!p) return null;
        const els = p.children;
        const i = els.indexOf(node);
        return i > 0 ? els[i - 1] : null;
      },
      parentElement: null,
      style: {},
      offsetWidth: 720,
      scrollTop: 0,
      disabled: false,
      value: '',
      title: '',
      placeholder: '',
      get id() { return idVal; },
      set id(v) { idVal = String(v || ''); if (idVal) attrs.id = idVal; else delete attrs.id; },
      classList: {
        add(...names) { for (const n of names) if (n) classes.add(n); },
        remove(...names) { for (const n of names) classes.delete(n); },
        toggle(n, force) {
          const on = force === undefined ? !classes.has(n) : !!force;
          if (on) classes.add(n); else classes.delete(n);
          return on;
        },
        contains(n) { return classes.has(n); },
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/)) if (c) classes.add(c); },
      setAttribute(name, value) {
        const val = value == null ? '' : String(value);
        attrs[name] = val;
        if (name === 'id') idVal = val;
      },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null; },
      hasAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name); },
      removeAttribute(name) { delete attrs[name]; if (name === 'id') idVal = ''; },
      appendChild(child) {
        if (child.parentElement) child.parentElement.removeChild(child);
        children.push(child);
        child.parentElement = node;
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return node.appendChild(child);
        if (child.parentElement) child.parentElement.removeChild(child);
        const i = children.indexOf(ref);
        if (i < 0) children.push(child); else children.splice(i, 0, child);
        child.parentElement = node;
        return child;
      },
      removeChild(child) {
        const i = children.indexOf(child);
        if (i >= 0) { children.splice(i, 1); child.parentElement = null; }
        return child;
      },
      replaceChildren(...items) {
        while (children.length) node.removeChild(children[0]);
        for (const item of items) node.appendChild(item);
      },
      remove() { if (node.parentElement) node.parentElement.removeChild(node); },
      contains(target) {
        if (target === node) return true;
        return children.some(c => c.contains(target));
      },
      matches(sel) { return node.nodeType === 1 && sel.split(',').some(s => matchSelector(node, s)); },
      closest(sel) {
        let cur = node;
        while (cur) {
          if (cur.nodeType === 1 && sel.split(',').some(s => matchSelector(cur, s))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const parts = sel.split(',');
        const walk = cur => {
          for (const c of cur.children) {
            if (parts.some(p => matchSelector(c, p))) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (list) listeners.set(type, list.filter(f => f !== fn));
      },
      dispatchEvent(ev) {
        ev.target = ev.target || node;
        for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev);
      },
      click() { node.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {}, stopImmediatePropagation() {} }); },
      focus() {},
      getBoundingClientRect() { return { top: 400, bottom: 424, left: 100, right: 200, width: 100, height: 24 }; },
    };
    if (nodeType === 3) {
      let val = String(tagOrText || '');
      Object.defineProperty(node, 'nodeValue', { get: () => val, set: v => { val = String(v); } });
      Object.defineProperty(node, 'textContent', { get: () => val, set: v => { val = String(v); } });
    } else {
      Object.defineProperty(node, 'textContent', {
        get: () => children.map(c => c.textContent).join(''),
        set: v => {
          while (children.length) node.removeChild(children[0]);
          if (v !== '' && v != null) node.appendChild(makeNode(3, String(v)));
        },
      });
    }
    return node;
  }
  const createDomSandbox = () => {
    // Per-sandbox Element so picker.js can wrap attachShadow like it does in
    // the renderer, without leaking the wrapper into other sandboxes.
    function Element() {}
    const element = tag => Object.setPrototypeOf(makeNode(1, tag), Element.prototype);
    const head = element('head');
    const body = element('body');
    const htmlEl = element('html');
    htmlEl.appendChild(head);
    htmlEl.appendChild(body);
    const store = new Map();
    const winListeners = new Map();
    const docListeners = new Map();
    Element.prototype.attachShadow = function attachShadow(init) {
      const root = makeNode(11);
      Object.assign(root, { host: this, mode: init?.mode, adoptedStyleSheets: [], activeElement: null });
      this.shadowRoot = init?.mode === 'open' ? root : null;
      return root;
    };
    Element.prototype.getRootNode = function getRootNode() {
      let top = this;
      while (top.parentElement) top = top.parentElement;
      return top === htmlEl ? s.document : top;
    };
    Object.defineProperty(Element.prototype, 'parentNode', { get() { return this.parentElement; } });
    Object.defineProperty(Element.prototype, 'isConnected', {
      get() {
        let root = this.getRootNode();
        while (root?.host) root = root.host.getRootNode();
        return root === s.document;
      },
    });
    const s = {
      Element,
      CSSStyleSheet: class { replaceSync(text) { this.cssText = String(text); } },
      console: { log() {}, warn() {}, error() {} },
      Response,
      AbortSignal,
      AbortController,
      URL,
      NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
      MutationObserver: class { observe() {} disconnect() {} },
      localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
      matchMedia: () => ({ matches: false }),
      getComputedStyle: () => ({ backgroundColor: 'rgb(255, 255, 255)', fontFamily: 'sans-serif' }),
      requestAnimationFrame: fn => frames.push(fn),
      setTimeout: (fn, delay = 0) => { const id = timerId++; timers.push({ id, fn, delay }); return id; },
      clearTimeout: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = winListeners.get(type);
        if (list) winListeners.set(type, list.filter(f => f !== fn));
      },
      document: {
        documentElement: htmlEl,
        head,
        body,
        activeElement: null,
        createElement: element,
        createTextNode: text => makeNode(3, text),
        getElementById: id => htmlEl.querySelector('#' + id),
        querySelector: sel => htmlEl.querySelector(sel),
        querySelectorAll: sel => htmlEl.querySelectorAll(sel),
        elementsFromPoint: () => [],
        addEventListener(type, fn) {
          if (!docListeners.has(type)) docListeners.set(type, []);
          docListeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
          const list = docListeners.get(type);
          if (list) docListeners.set(type, list.filter(f => f !== fn));
        },
        createTreeWalker(root, _what, filter) {
          const nodes = [];
          const walk = cur => {
            for (const c of cur.childNodes) {
              if (c.nodeType === 3 && (!filter || filter.acceptNode(c) === 1)) nodes.push(c);
              walk(c);
            }
          };
          walk(root);
          let idx = -1;
          return { nextNode() { idx++; return nodes[idx] || null; } };
        },
      },
    };
    s.window = s;
    s.globalThis = s;
    s.self = s;

    // A browser-shaped dispatch: window capture, document capture, then the
    // composed path bubbling up from `node`. Window and document listeners see
    // event.target retargeted to the outermost shadow host, exactly as in
    // Chromium; only composedPath() reaches inside the roots.
    const dispatch = (type, node, init = {}) => {
      const path = [];
      let target = node;
      for (let cur = node; cur; cur = cur.parentElement || cur.host || null) {
        path.push(cur);
        if (cur.nodeType === 11) target = cur.host;
      }
      if (path[path.length - 1] === htmlEl) path.push(s.document, s);
      let stopped = false;
      const ev = { type, target, altKey: false, ...init, composedPath: () => path.slice(),
        defaultPrevented: false,
        preventDefault() { ev.defaultPrevented = true; },
        stopPropagation() { stopped = true; },
        stopImmediatePropagation() { stopped = true; } };
      for (const list of [winListeners, docListeners]) {
        for (const fn of [...(list.get(type) || [])]) { fn(ev); if (stopped) return ev; }
      }
      for (const cur of path) {
        if (cur === s.document || cur === s) break;
        cur.dispatchEvent(ev);
        if (stopped) break;
      }
      return ev;
    };
    const userClick = (node, init) => {
      for (const type of ['pointerdown', 'mousedown', 'click']) dispatch(type, node, init);
    };
    return { sandbox: s, body, winListeners, dispatch, userClick };
  };

  const flush = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise(resolve => setTimeout(resolve, 0));
      while (frames.length) frames.shift()();
      while (timers.length) {
        timers.sort((a, b) => a.delay - b.delay);
        timers.shift().fn();
      }
      while (frames.length) frames.shift()();
    }
  };

  const clickTrigger = (winListeners, button) => {
    for (const fn of winListeners.get('click') || []) {
      fn({ target: button, altKey: false, preventDefault() {}, stopImmediatePropagation() {} });
    }
  };

  return { createDomSandbox, flush, clickTrigger };
}

module.exports = { createPickerDomHarness };
