// 아주 작은 가짜 DOM — 화면 코드(chat-view.js)를 브라우저 없이 실행해 보기 위한 것
// 지원: createElement, 속성·class·dataset·style, 자식 추가/교체/삭제, textContent, 이벤트(버블링·stopPropagation),
//       focus, 간단한 선택자(#id, .class, tag)

class ClassList {
  constructor(node) { this.node = node; this.set = new Set(); }
  add(...c) { c.forEach((x) => this.set.add(x)); }
  remove(...c) { c.forEach((x) => this.set.delete(x)); }
  contains(c) { return this.set.has(c); }
  toggle(c, force) {
    const on = force === undefined ? !this.set.has(c) : !!force;
    if (on) this.set.add(c); else this.set.delete(c);
    return on;
  }
  toString() { return [...this.set].join(' '); }
}

export class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.classList = new ClassList(this);
    this.dataset = {};
    this.style = {};
    this._text = '';
    this.innerHTMLValue = '';
    this.value = '';
    this.disabled = false;
    this.inert = false;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
  }
  get className() { return this.classList.toString(); }
  set className(v) { this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get id() { return this.attributes.id || ''; }
  set id(v) { this.attributes.id = v; }
  setAttribute(k, v) {
    if (k === 'class') this.className = v;
    else this.attributes[k] = String(v);
  }
  getAttribute(k) { return k === 'class' ? this.className : (this.attributes[k] ?? null); }
  removeAttribute(k) { delete this.attributes[k]; }

  get firstChild() { return this.children[0] || null; }
  appendChild(c) { if (c.parentNode) c.remove(); c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c, ref) {
    if (c.parentNode) c.remove();
    const i = ref ? this.children.indexOf(ref) : -1;
    c.parentNode = this;
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    return c;
  }
  prepend(c) { if (c) this.insertBefore(c, this.children[0]); }
  before(c) { this.parentNode.insertBefore(c, this); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
    this.parentNode = null;
  }
  replaceChildren(...cs) {
    this.children.forEach((c) => { c.parentNode = null; });
    this.children = [];
    cs.forEach((c) => this.appendChild(c));
  }

  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(); this._text = String(v); }
  get innerHTML() { return this.innerHTMLValue; }
  set innerHTML(v) { this.replaceChildren(); this.innerHTMLValue = String(v); } // 마크업은 해석하지 않는다

  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  dispatchEvent(ev) {
    ev.target ||= this;
    let stopped = false;
    ev.stopPropagation = () => { stopped = true; };
    ev.preventDefault ||= () => { ev.defaultPrevented = true; };
    for (let node = this; node && !stopped; node = node.parentNode || (node === node.ownerDocument?.body ? node.ownerDocument : null)) {
      for (const fn of node.listeners[ev.type] || []) fn.call(node, ev);
      if (node === node.ownerDocument) break;
    }
    return !ev.defaultPrevented;
  }
  click() { this.dispatchEvent({ type: 'click' }); }
  focus() { this.ownerDocument.activeElement = this; }

  matches(sel) {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) return sel.slice(1).split('.').every((c) => this.classList.contains(c));
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(sel) {
    // 공백으로 나뉜 자손 선택자 지원 (예: '.chat-msg.mine .chat-bubble')
    const parts = sel.trim().split(/\s+/);
    let scope = [this];
    for (const part of parts) {
      const next = [];
      for (const root of scope) {
        const walk = (n) => { for (const c of n.children) { if (c.matches(part)) next.push(c); walk(c); } };
        walk(root);
      }
      scope = [...new Set(next)];
    }
    return scope;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

export function createFakeDocument() {
  const doc = {
    listeners: {},
    activeElement: null,
    hidden: false,
    createElement: (tag) => new FakeNode(tag, doc),
    createTextNode: (text) => { const n = new FakeNode('#text', doc); n._text = String(text); return n; },
    getElementById: (id) => doc.body.querySelector(`#${id}`),
    querySelector: (sel) => doc.body.querySelector(sel),
    querySelectorAll: (sel) => doc.body.querySelectorAll(sel),
    addEventListener(type, fn) { (doc.listeners[type] ||= []).push(fn); },
    removeEventListener() {},
  };
  doc.body = new FakeNode('body', doc);
  return doc;
}
