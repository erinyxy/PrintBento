const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function appHarness() {
  const elements = new Map();
  const drawCalls = [];
  const context = {
    save() {}, restore() {}, clearRect() {}, fillRect() {}, strokeRect() {},
    beginPath() {}, rect() {}, clip() {}, setLineDash() {}, fillText() {},
    drawImage(...args) { drawCalls.push(args); },
  };
  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        value: "", textContent: "", classList: { toggle() {} },
        clientWidth: 1000, clientHeight: 1200,
        listeners: new Map(),
        addEventListener(type, handler) { this.listeners.set(type, handler); },
        appendChild() {},
      });
    }
    return elements.get(id);
  }
  const canvas = element("stage");
  const captured = new Set();
  canvas.getContext = () => context;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  canvas.setPointerCapture = (id) => captured.add(id);
  canvas.hasPointerCapture = (id) => captured.has(id);
  canvas.releasePointerCapture = (id) => captured.delete(id);

  const sandbox = {
    atob,
    TextEncoder,
    document: { getElementById: element, createElement: () => ({}) },
    window: { addEventListener() {} },
  };
  const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  vm.runInNewContext(`${source}\nglobalThis.app = {
    state, draw, imageDimensions, onPointerDown, onPointerMove, onPointerUp,
    makePdfWithJpeg
  };`, sandbox);
  return { ...sandbox.app, element, drawCalls };
}

function pointer(app, id, x, y) {
  return { pointerId: id, clientX: x * app.state.scale, clientY: y * app.state.scale };
}

test("photo zoom and pan stay inside the fixed frame", () => {
  const app = appHarness();
  const item = app.state.items[0];
  item.image = { naturalWidth: 1200, naturalHeight: 600 };
  const centerX = item.x + item.w / 2;
  const centerY = item.y + item.h / 2;

  app.onPointerDown(pointer(app, 1, centerX, centerY));
  app.onPointerMove(pointer(app, 1, centerX + 20, centerY + 20));
  assert.equal(item.x, 12);
  assert.equal(item.offsetX, 20);
  assert.equal(item.offsetY, 0);
  app.onPointerUp({ pointerId: 1 });

  const slider = app.element("zoomInput");
  slider.value = "2";
  slider.listeners.get("input")();
  assert.equal(item.zoom, 2);
  assert.equal(app.element("zoomValue").value, "200%");
  assert.ok(app.imageDimensions(item).w > item.w);
  assert.ok(app.imageDimensions(item).h > item.h);

  app.onPointerDown(pointer(app, 2, centerX - 15, centerY));
  app.onPointerDown(pointer(app, 3, centerX + 15, centerY));
  app.onPointerMove(pointer(app, 2, centerX - 30, centerY));
  app.onPointerMove(pointer(app, 3, centerX + 30, centerY));
  assert.equal(item.zoom, 4);
  assert.equal(item.offsetX, 40);
  assert.equal(app.element("zoomValue").value, "400%");
  app.onPointerUp({ pointerId: 2 });
  app.onPointerUp({ pointerId: 3 });
  assert.equal(app.state.pointers.size, 0);
  assert.equal(app.state.pinch, null);
  assert.ok(app.drawCalls.length > 0);
});

test("zoomed image uses the same millimeter geometry in PDF output", () => {
  const app = appHarness();
  const item = app.state.items[0];
  item.image = { naturalWidth: 1200, naturalHeight: 600 };
  item.zoom = 3;
  app.draw();
  const [, , , width, height] = app.drawCalls.at(-1);
  assert.ok(width > item.w * app.state.scale);
  assert.ok(height > item.h * app.state.scale);

  const jpeg = `data:image/jpeg;base64,${Buffer.from([255, 216, 255, 217]).toString("base64")}`;
  const bytes = app.makePdfWithJpeg(jpeg, { w: 210, h: 297 }, 2480, 3508);
  const pdf = Buffer.from(bytes).toString("latin1");
  assert.match(pdf, /\/MediaBox \[0 0 595\.276 841\.890\]/);
});

test("contain mode can zoom past white borders without changing frame size", () => {
  const app = appHarness();
  const item = app.state.items[0];
  item.image = { naturalWidth: 1200, naturalHeight: 600 };
  item.fit = "contain";
  const frame = { w: item.w, h: item.h };
  assert.ok(app.imageDimensions(item).h < item.h);

  app.state.selectedId = item.id;
  const slider = app.element("zoomInput");
  slider.value = "1.5";
  slider.listeners.get("input")();
  assert.ok(app.imageDimensions(item).w >= item.w);
  assert.ok(app.imageDimensions(item).h >= item.h);
  assert.equal(item.w, frame.w);
  assert.equal(item.h, frame.h);
});
