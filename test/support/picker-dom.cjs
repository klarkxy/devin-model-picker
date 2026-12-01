'use strict';

// Minimal DOM/window harness shared by the picker integration tests. The
// selector engine intentionally covers only the tag/class/attribute/:not and
// descendant shapes media/picker.js uses.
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
    const head = makeNode(1, 'head');
    const body = makeNode(1, 'body');
    const htmlEl = makeNode(1, 'html');
    htmlEl.appendChild(head);
    htmlEl.appendChild(body);
    const store = new Map();
    const winListeners = new Map();
    const docListeners = new Map();
    const s = {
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
        createElement: tag => makeNode(1, tag),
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
    return { sandbox: s, body, winListeners };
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
