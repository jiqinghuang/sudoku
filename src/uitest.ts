/* UI 接线测试：用最小 DOM stub 真正执行 dist/ui.js（index.html 加载的同一份界面脚本）
   目的是覆盖「求解 → 步骤表 → 上一步/下一步」这条链路，
   而不是只测纯函数 Sudoku.solve()。
   覆盖两条调度路径：U1–U7 在 Node 无 Worker，走的是「同步回退」分支
   （与浏览器 file:// 场景同一条）；U8 注入假 Worker，覆盖有 Worker 时的
   正常应答与各类失败降级。Worker 消息契约本身由 test.ts 的 [11] 段验证。 */
const fs = require('fs');
const Sudoku = require('./solver.js') as SudokuAPI;
Sudoku.setSeed(0x5EED2026);                                      // 整套 UI 测试可复现（U4 等用到随机出题）
const script = fs.readFileSync(__dirname + '/ui.js', 'utf8');   // 与 index.html 实际加载的一致

// 测试里直接访问 solve() 结果的松散字段（final 等），统一解包为 any
const solveAny = (g: number[]): any => Sudoku.solve(g);

let pass = 0, fail = 0;
const ok = (c: unknown, m: string): void => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m)); };

/* 分段执行：某一段抛出的运行时异常只记一次失败并继续跑完其余段落，
   不会中断整个测试文件。 */
function section(name: string, fn: () => void): void {
  console.log('\n[' + name + ']');
  try { fn(); } catch (e) { fail++; console.log('  FAIL 段落异常 [' + name + ']：' + (e as Error).message); }
}

/* ---------- 最小 DOM stub ---------- */
interface StubEl {
  tagName: string; textContent: string; value: string; type: string; className: string;
  checked: boolean; disabled: boolean; dataset: Record<string, string>; style: Record<string, unknown>;
  hidden: boolean;
  tabIndex: number; attrs: Record<string, string>;
  children: StubEl[]; onclick: any; ondblclick: any; onchange?: any;
  _html: string; innerHTML: string;
  appendChild(c: StubEl): StubEl;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  focus(): void;
  classList: { add(): void };
  scrollIntoView(opts?: unknown): void;
  querySelectorAll(sel: string): StubEl[];
  querySelector(sel: string): StubEl | null;
}

function mkEl(tag?: string): StubEl {
  const t = (tag || 'div').toUpperCase();
  const el: StubEl = {
    tagName: t, textContent: '', value: '', type: '', className: '', checked: false, disabled: false,
    hidden: false,
    tabIndex: -1, attrs: {},
    dataset: {}, style: {}, children: [], onclick: null, ondblclick: null,
    _html: '',
    get innerHTML() {                       // 只按出现次数造子节点，够测试用
      return this._html;
    },
    set innerHTML(v: string) {
      this._html = String(v);
      this.children = [...String(v).matchAll(/<(li|button|div|span|i)\b/g)].map(m => mkEl(m[1]));
    },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    focus() { focused.push(this); },
    classList: { add() {} },
    scrollIntoView() {},
    querySelectorAll(sel) {
      const want = sel.replace(/[^a-z]/gi, '').toUpperCase();
      return this.children.filter(c => c.tagName === want);
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  };
  return el;
}
const cache: Record<string, StubEl> = {};
const document = {
  querySelector: (sel: string): StubEl => (cache[sel] || (cache[sel] = mkEl())),
  querySelectorAll: (): StubEl[] => [],
  createElement: (tag: string): StubEl => mkEl(tag),
  addEventListener(): void {},
};
let keyHandler: ((e: any) => void) | null = null;
const focused: StubEl[] = [];   // focus() 调用记录：断言焦点跟随选中格

interface UiApi {
  doSolve(): void; goto(n: number): void; stop(): void; editGiven(i: number, v: number): void;
  bitsOf(m: number): number[];
  readonly cur: number; readonly steps: Step[]; readonly sel: number;
  given: number[];
  /* 讲解模式开关、折叠状态、任务调度状态：供各段直接驱动/断言，与界面同一份模块状态 */
  stepMode: boolean;
  moveOpen(key: string): boolean;
  toggleExpand(): void;
  readonly busy: boolean;
  readonly askedDiff: Difficulty | null;
  readonly pendingCount: number;
  readonly epoch: number;
  readonly workerBroken: boolean;
}

/* 每次调用都跑出一份全新的界面实例（模块级状态相互独立），供 U8 反复注入不同的 Worker。 */
const loadUi = (): UiApi => new Function('document', 'addEventListener', 'alert', 'Sudoku', script + `
  ;return { doSolve, goto, stop, editGiven, bitsOf,
           get cur() { return cur; }, get steps() { return steps; },
           get sel() { return sel; },
           get stepMode() { return stepMode; }, set stepMode(v) { stepMode = v; },
           moveOpen: (k) => openMoves.has(k),
           toggleExpand: () => $('#bExpand').onclick(),
           get given() { return given; }, set given(v) { given = v; },
           get busy() { return busy; }, get askedDiff() { return askedDiff; },
           get pendingCount() { return pending.size; }, get epoch() { return epoch; },
           get workerBroken() { return workerBroken; } };
`)(document, (type: string, fn: (e: any) => void): void => { if (type === 'keydown') keyHandler = fn; }, (): void => {}, Sudoku) as UiApi;

const api = loadUi();

/* 取一个「干净」的界面实例：清空共享的 DOM stub 缓存。
   缓存是按选择器共享的，不清空的话 $('#x').onclick 绑的是最后一次 loadUi 的闭包
   （U8 的 W5），而断言读的却是自己实例的状态——两边不是同一个实例，测试会假失败。
   真实页面只有一个 ui.js 实例，不存在这个问题。 */
const freshUi = (): UiApi => {
  for (const k of Object.keys(cache)) delete cache[k];
  return loadUi();
};

const WIKI = '530070000600195000098000060800060003400803001700020006060000280000419005000080079'
  .split('').map(Number);

section('U1 求解 → 步骤表 → 上一步/下一步', () => {
  api.given = WIKI.slice();
  api.doSolve();
  ok(/唯一解/.test(cache['#diag'].innerHTML), '诊断面板判定为唯一解');
  ok(api.steps.length > 0, `求解后 steps 非空（实际 ${api.steps.length} 步）`);
  ok(api.cur === 0, '求解后 cur 归零');
  ok(/共 \d+ 步/.test(cache['#tState'].textContent), `状态标签更新: "${cache['#tState'].textContent}"`);
  ok(cache['#board'].children.length === 81, `棋盘节点只建一次（${cache['#board'].children.length} 格）`);

  api.goto(1);
  ok(api.cur === 1, `点「下一步」cur 前进到 1（实际 ${api.cur}）`);
  const reasonAfter1 = cache['#reason'].innerHTML;
  ok(/R\dC\d/.test(reasonAfter1), '理由面板显示了格子位置');
  ok(/【.+】/.test(reasonAfter1), '理由面板显示了技巧标签');
  ok(cache['#rIdx'].textContent.includes('/'), `右上角显示步号: "${cache['#rIdx'].textContent}"`);

  api.goto(3); ok(api.cur === 3, `连续前进到第 3 步（实际 ${api.cur}）`);
  api.goto(2); ok(api.cur === 2, `点「上一步」回退到第 2 步（实际 ${api.cur}）`);
  api.goto(0); ok(api.cur === 0, '回到开头');
  api.goto(-5); ok(api.cur === 0, `越界后退不会变负（实际 ${api.cur}）`);
  api.goto(9999); ok(api.cur === api.steps.length, `越界前进夹在末步（${api.cur} / ${api.steps.length}）`);

  const liCount = cache['#steps'].querySelectorAll('li').length;
  ok(liCount === api.steps.length, `步骤列表渲染了 ${liCount} 行，与步骤数一致`);
  ok(/步（填数/.test(cache['#sCnt'].textContent), `步骤计数: "${cache['#sCnt'].textContent}"`);
});

section('U2 逐步回放的盘面必须与步骤严格对应', () => {
  const g = api.given, st = api.steps;
  let mismatch = 0;
  for (let k = 1; k <= st.length; k++) {
    const s = Sudoku.stateAt(g, st, k);
    if (Array.from(s.val).filter(Boolean).length !==
        g.filter(Boolean).length + st.slice(0, k).reduce((n, x) => n + (x.kind === 'place' ? x.moves.length : 0), 0)) mismatch++;
  }
  ok(mismatch === 0, `${st.length} 步回放，每步已填格数自洽（异常 ${mismatch} 处）`);
  const fin = Sudoku.stateAt(g, st, st.length);
  const sol = solveAny(g);
  ok(Array.from(fin.val).join('') === sol.final.join(''), '回放到底的盘面 == 唯一解');
});

section('U3 题目异常时步骤表必须为空，状态标签不能残留旧值', () => {
  const save = api.given.slice();
  const bad = save.slice(); bad[0] = 5; bad[1] = 5;          // 同行重复
  api.given = bad; api.doSolve();
  ok(api.steps.length === 0, '冲突题 -> 步骤表为空');
  ok(/重复/.test(cache['#diag'].innerHTML), '冲突题 -> 诊断面板说明原因');
  ok(cache['#tState'].textContent === '题目有误', `冲突题 -> 状态标签更新: "${cache['#tState'].textContent}"`);
  api.goto(5); ok(api.cur === 0, '冲突题点「下一步」不会有任何变化');

  const multi = new Array(81).fill(0);                        // 空盘 = 多解
  api.given = multi; api.doSolve();
  ok(api.steps.length === 0, '多解题 -> 步骤表为空');
  ok(/不唯一/.test(cache['#diag'].innerHTML), '多解题 -> 诊断面板说明原因');
  ok(cache['#tState'].textContent === '多解', `多解题 -> 状态标签更新: "${cache['#tState'].textContent}"`);

  api.given = Array.from(solveAny(save).final);               // 填满
  api.doSolve();
  ok(api.steps.length === 0, '已填满 -> 无需推理');
  api.given = save;
});

section('U4 生成题目后可直接回放', () => {
  api.given = new Array(81).fill(0);
  api.doSolve();
  ok(api.steps.length === 0, '空盘判定为多解且不产生步骤');

  for (const mc of [40, 34, 28, 24]) {
    const p = Sudoku.generatePuzzle(mc);
    api.given = p; api.doSolve();
    const okS = api.steps.length > 0 && api.cur === 0;
    api.goto(1); const moved = api.cur === 1;
    api.goto(api.steps.length);
    const fin = Array.from(Sudoku.stateAt(p, api.steps, api.steps.length).val).join('');
    ok(okS && moved && fin === solveAny(p).final.join(''),
       `clues≈${p.filter(Boolean).length} 的题：${api.steps.length} 步，可前进，可回放到解`);
  }
});

section('U5 键盘/数字键盘修改谜面路径一致，状态标签不残留', () => {
  api.given = WIKI.slice(); api.doSolve();
  ok(/共 \d+ 步/.test(cache['#tState'].textContent), '求解成功后状态标签为步数');

  // 键盘路径
  const selBefore = api.sel;
  keyHandler!({ key: '5', target: { tagName: 'DIV' }, preventDefault() {} });
  ok(api.given[selBefore] === 5 && api.steps.length === 0 && api.cur === 0, '键盘填数：写入谜面并清空步骤');
  ok(cache['#tState'].textContent === '未解题', `键盘填数后状态标签重置: "${cache['#tState'].textContent}"`);
  ok(/已修改谜面/.test(cache['#diag'].innerHTML), '键盘填数后诊断面板提示重新求解');

  // 数字键盘路径（直接调 editGiven，与按钮 onclick 同一函数）
  api.editGiven(0, 9);
  ok(api.given[0] === 9 && api.steps.length === 0, '数字键盘路径同样清空步骤');
  ok(cache['#tState'].textContent === '未解题', '数字键盘路径同样重置状态标签');
  ok(cache['#board'].children.length === 81, `多次重绘后棋盘节点不重复堆积（${cache['#board'].children.length} 格）`);
});

section('U6 批量步骤的界面渲染与技巧分组（fast 模式）', () => {
  api.given = WIKI.slice();
  api.stepMode = false; api.doSolve();                // 批量步只在 fast 模式出现
  const batch = api.steps.find(s => s.kind === 'place' && s.moves.length > 1) as PlaceStep | undefined;
  ok(!!batch, `存在批量步骤（${batch ? batch.moves.length : 0} 格）`);
  const techs = batch ? [...new Set(batch.moves.map(m => m.tech))] : [];
  ok(techs.length === 1, `批量步只含一种技巧（实际 ${techs.map(t => Sudoku.TECH_LABEL(t)).join('、') || '无'}）`);
  const mixedN = api.steps.filter(s => s.kind === 'place'
    && new Set((s as PlaceStep).moves.map(m => m.tech)).size !== 1).length;
  ok(mixedN === 0, `全表没有混技巧的步骤（${mixedN} 步）`);

  const bi = api.steps.indexOf(batch!);
  api.goto(bi + 1);
  const html = cache['#reason'].innerHTML;
  const st = batch!;
  ok(new RegExp(`本步 ${st.moves.length} 格`).test(html), '理由面板显示本步格数');
  ok(st.moves.every(mv => html.includes(Sudoku.nm(mv.i))), '理由面板列出每一格的推理');
  ok(/涉及单元/.test(html) && /推理格/.test(html), '理由面板带图例');
  ok(cache['#rIdx'].textContent.includes('本步'), `标题标出本步格数: "${cache['#rIdx'].textContent}"`);
  ok(cache['#sCnt'].textContent.includes(`填数 ${st.moves.length}`) || /填数 \d+/.test(cache['#sCnt'].textContent), `步骤计数按格统计: "${cache['#sCnt'].textContent}"`);
});

section('U7 排除步骤：被划掉的候选必须回显且带删除线', () => {
  const xw = '.7..28...32....59...........1.....468.4.9.1......3.....6.28..5....9.4.7.1........'
    .split('').map(c => c === '.' ? 0 : +c);
  api.given = xw; api.doSolve();
  const bi = api.steps.findIndex(s => s.kind === 'elim');
  ok(bi >= 0, `存在排除步骤（第 ${bi + 1} 步）`);
  api.goto(bi + 1);
  const st = api.steps[bi] as ElimStep | undefined;
  let strikeCells = 0, shownDigits = 0;
  const cells = st?.cells ?? [];
  for (const i of cells) {
    const html = cache['#board'].children[i].children[1].innerHTML;
    if (/class="strike"/.test(html)) strikeCells++;
    for (const d of Sudoku.bits(st?.mask ?? 0)) if (html.includes(`>${d}</i>`)) shownDigits++;
  }
  ok(strikeCells > 0, `排除格回显了被划掉的候选（${strikeCells}/${cells.length} 格）`);
  ok(shownDigits > 0, `划掉的数字仍在候选里显示（${shownDigits} 处）`);
});

/* ---------- U8: Worker 分支（Node 默认环境下 ui.js 走不到的唯一一段） ----------
   ui.js 里 Worker 是自由变量，在 new Function 沙箱中解析到 globalThis：
   注入假 Worker 即可覆盖「有 Worker」的全部路径（含降级），无需真实浏览器。 */
section('U8 Worker 分支：正常应答 / 各类失败降级均不卡死', () => {
  const g = globalThis as unknown as { Worker?: unknown };
  const savedWorker = g.Worker, savedWarn = console.warn;
  console.warn = (): void => {};                 // 屏蔽 [worker] 降级告警，保持测试输出干净
  const solved = (g2: any): number => g2.steps.length;
  try {
    // W1 正常异步应答：Worker 算完回 { id, data }
    g.Worker = class { onmessage: any = null; onerror: any = null;
      postMessage(m: any): void { this.onmessage({ data: { id: m.id, data: Sudoku.solve(m.given) } }); } };
    const w1 = loadUi(); w1.given = WIKI.slice(); w1.doSolve();
    ok(solved(w1) > 0, `W1 Worker 正常应答：按 id 收到结果并渲染（${solved(w1)} 步）`);
    ok(/唯一解/.test(cache['#diag'].innerHTML), 'W1 诊断面板判定为唯一解');
    ok(cache['#bSolve'].disabled === false, 'W1 任务完成后按钮恢复可用');

    // W2 脚本加载/运行失败（404、CSP、Worker 内抛错）→ onerror 结清在途任务并退回同步
    g.Worker = class { onmessage: any = null; onerror: any = null;
      postMessage(): void { this.onerror({ type: 'error', message: 'stub: load failed' }); } };
    const w2 = loadUi(); w2.given = WIKI.slice(); w2.doSolve();
    ok(solved(w2) > 0, `W2 onerror 降级：同步回退拿到完整步骤（${solved(w2)} 步）`);
    ok(cache['#bSolve'].disabled === false, 'W2 降级后按钮恢复可用（未卡在禁用态）');

    // W3 投递期抛错（结构化克隆失败等）→ 就地退回同步
    g.Worker = class { onmessage: any = null; onerror: any = null;
      postMessage(): void { throw new Error('stub: DataCloneError'); } };
    const w3 = loadUi(); w3.given = WIKI.slice(); w3.doSolve();
    ok(solved(w3) > 0, `W3 投递抛错降级：任务仍被结清（${solved(w3)} 步）`);
    ok(cache['#bSolve'].disabled === false, 'W3 投递失败后按钮恢复可用');

    // W4 构造即抛错（file:// 双击打开的 SecurityError）
    g.Worker = class { constructor() { throw new Error('stub: SecurityError'); } };
    const w4 = loadUi(); w4.given = WIKI.slice(); w4.doSolve();
    ok(solved(w4) > 0, `W4 Worker 构造抛错：同步路径完全可用（${solved(w4)} 步）`);

    // W5 降级后同步求解也抛错 → fail 回调收尾，界面恢复可交互（回归：busy 永久卡死）
    g.Worker = class { onmessage: any = null; onerror: any = null;
      postMessage(): void { this.onerror({ type: 'error', message: 'stub: boom' }); } };
    const w5 = loadUi(); w5.given = WIKI.slice();
    const realSolve = (Sudoku as any).solve;
    (Sudoku as any).solve = (): never => { throw new Error('stub: solver boom'); };
    try { w5.doSolve(); } finally { (Sudoku as any).solve = realSolve; }
    ok(solved(w5) === 0, 'W5 求解抛错：不产生半成品步骤');
    ok(cache['#bSolve'].disabled === false, 'W5 求解抛错后按钮恢复可用（回归：卡死）');
    ok(/求解出错/.test(cache['#diag'].innerHTML), 'W5 诊断面板如实报错');
    ok(cache['#tState'].textContent === '求解失败', 'W5 状态标签切到失败态');

    // W6 取消在途任务：真正 terminate 旧 Worker、换新实例；即使旧回调被某些实现迟到触发，也按 epoch/pending 丢弃
    class W6Fake { onmessage: any = null; onerror: any = null; sent: any[] = []; terminated = false;
      postMessage(m: any): void { this.sent.push(m); }
      terminate(): void { this.terminated = true; } }
    const w6inst: W6Fake[] = [];
    g.Worker = class extends W6Fake { constructor() { super(); w6inst.push(this); } };
    const w6 = loadUi(); w6.given = WIKI.slice(); w6.doSolve();
    const old6 = w6inst[0], staleHandler6 = old6.onmessage;
    const staleId6 = old6.sent[0].id;
    ok(cache['#bSolve'].disabled === true, 'W6 任务在途：求解按钮禁用');
    ok(cache['#bCancel'].hidden === false, 'W6 任务在途：取消按钮可见');
    ok(cache['#bClr'].disabled === true && cache['#cMode'].disabled === true, 'W6 任务在途：清空棋盘/一步一格开关一并禁用');
    cache['#bCancel'].onclick();
    ok(old6.terminated === true, 'W6 取消真正终止旧 Worker（不再让它在后台空转占住队列）');
    ok(w6inst.length === 2 && w6.pendingCount === 0, `W6 取消后重建干净 Worker 并清空 pending（实例 ${w6inst.length}，pending ${w6.pendingCount}）`);
    ok(cache['#bSolve'].disabled === false, 'W6 取消后按钮恢复可用');
    ok(cache['#bCancel'].hidden === true, 'W6 取消后取消按钮隐藏');
    ok(w6.busy === false && w6.steps.length === 0, 'W6 取消后不残留忙碌态/半成品步骤');
    // 取消后立刻重来：新任务交给新 Worker；旧任务的迟到应答（这里绕过已置空的 onmessage 直接调旧处理器）不能清掉新任务的 busy
    w6.doSolve();
    const new6 = w6inst[1];
    ok(w6inst.length === 2 && new6.sent.length === 1 && w6.busy === true && cache['#bSolve'].disabled === true,
      'W6 取消后立即重新求解：新任务进入新 Worker，忙碌态正确');
    staleHandler6 && staleHandler6({ data: { id: staleId6, data: Sudoku.solve(WIKI) } });
    ok(w6.busy === true && cache['#bSolve'].disabled === true && cache['#bCancel'].hidden === false && w6.steps.length === 0 && w6.pendingCount === 1,
      `W6 旧任务迟到完成不会解开新任务的忙碌锁（busy=${w6.busy}，按钮禁用=${cache['#bSolve'].disabled}，pending=${w6.pendingCount}）`);
    new6.onmessage({ data: { id: new6.sent[0].id, data: Sudoku.solve(WIKI) } });
    ok(w6.busy === false && w6.steps.length > 0 && cache['#bSolve'].disabled === false && w6.pendingCount === 0,
      `W6 新任务正常完成后才解除忙碌并渲染（${solved(w6)} 步）`);
  } finally {
    console.warn = savedWarn;
    if (savedWorker === undefined) delete g.Worker; else g.Worker = savedWorker;
  }
});

section('U9 讲解模式开关：一步一格，且切模式后仍与唯一解一致', () => {
  const u = freshUi();
  u.given = WIKI.slice();
  u.stepMode = false; u.doSolve();
  const fastSteps = u.steps.slice();
  const fastN = fastSteps.length;
  const fastCells = fastSteps.reduce((n, s) => n + (s.kind === 'place' ? s.moves.length : 0), 0);

  u.stepMode = true; u.doSolve();                     // 默认即批量模式，这里显式切到一步一格，不依赖上一段
  const teachN = u.steps.length;
  const onePerStep = u.steps.every(s => s.kind !== 'place' || s.moves.length === 1);
  ok(onePerStep, '讲解模式：每个填数步都只有一格');
  ok(teachN > fastN, `讲解模式步数多于 fast 模式（${teachN} > ${fastN}）`);
  const teachCells = u.steps.reduce((n, s) => n + (s.kind === 'place' ? s.moves.length : 0), 0);
  ok(teachCells === fastCells, `两种模式填格总数一致（${teachCells} / ${fastCells}）`);
  ok(/讲解模式/.test(cache['#diag'].innerHTML), '诊断面板说明当前是讲解模式（一步一格）');
  // 原始推理序号 round：fast 表里第 i 条被拆成几步，这些步的 round 都等于 i+1
  ok(fastSteps.every(s => typeof s.round === 'undefined'), 'fast 步骤表不带 round 标注（不改变原有批量展示）');
  const roundsOk = u.steps.every(s => Number.isInteger(s.round) && (s.round as number) >= 1 && (s.round as number) <= fastN);
  ok(roundsOk, 'teach 每一步都带合法的原始推理序号 round');
  let roundMapBad = 0;
  for (let i = 0; i < fastN; i++) {
    const f = fastSteps[i];
    const expect = f.kind === 'place' ? f.moves.length : 1;
    const got = u.steps.filter(s => s.round === i + 1).length;
    if (got !== expect) roundMapBad++;
    if (u.steps.some(s => s.round === i + 1 && s.tech !== f.tech)) roundMapBad++;
  }
  ok(roundMapBad === 0, `round 与 fast 步骤一一对应：同一次推理拆出的多格共享序号（异常 ${roundMapBad} 处）`);
  const splitRounds = new Set(u.steps.filter(s => s.round === 1).map(s => (s as PlaceStep).moves[0].i));
  const fastFirst = fastSteps[0] as PlaceStep;
  ok(fastFirst.kind === 'place' && fastFirst.moves.length > 1 && splitRounds.size === fastFirst.moves.length,
    `fast 第 1 步 ${fastFirst.moves.length} 格在 teach 里成为 ${splitRounds.size} 个同序号步骤`);
  u.goto(1);
  ok(/第 1 次推理/.test(cache['#rIdx'].textContent) && /class="rnd"[^>]*>第 1 次推理<\/span>/.test(cache['#reason'].innerHTML),
    `讲解模式理由栏真实渲染「第 N 次推理」徽标（rIdx: "${cache['#rIdx'].textContent}"）`);
  ok((cache['#steps'].innerHTML.match(/data-round="/g) || []).length === teachN, `步骤条每一步都带 data-round 分组标注（${teachN} 项）`);
  const teachEnd = Array.from(Sudoku.stateAt(WIKI, u.steps, u.steps.length).val).join('');

  u.stepMode = false; u.doSolve();
  const fastEnd = Array.from(Sudoku.stateAt(WIKI, u.steps, u.steps.length).val).join('');
  ok(teachEnd === fastEnd && fastEnd === solveAny(WIKI).final.join(''), '两种模式回放到底都是同一个唯一解');
  ok(u.cur === 0 && u.steps.length > 0 && fastN > 0, `切模式后步骤表可用且回到开头（fast ${fastN} / teach ${teachN} 步）`);
});

section('U10 逐格理由可折叠：默认只开一条，展开按钮与状态保留', () => {
  const u = freshUi();
  u.given = WIKI.slice();
  u.stepMode = false; u.doSolve();
  const batch = u.steps.find(s => s.kind === 'place' && s.moves.length > 2) as PlaceStep | undefined;
  ok(!!batch, `存在多格批量步（${batch ? batch.moves.length : 0} 格）`);
  const bi = u.steps.indexOf(batch!);
  const n = batch!.moves.length;

  u.goto(bi + 1);
  const html = cache['#reason'].innerHTML;
  ok((html.match(/<details/g) || []).length === n, `每格一个可折叠块（${(html.match(/<details/g) || []).length} / ${n}）`);
  ok((html.match(/<details[^>]*\bopen\b/g) || []).length === 1, '默认只展开第一条理由');
  ok(/展开理由/.test(html) && /<summary/.test(html), '折叠标题带摘要行');

  u.toggleExpand();                                   // 展开全部
  const openAll = (cache['#reason'].innerHTML.match(/<details[^>]*\bopen\b/g) || []).length;
  ok(openAll === n, `「展开逐格理由」一次展开全部（${openAll} / ${n}）`);
  ok(u.moveOpen(`${bi}:0`) && u.moveOpen(`${bi}:${n - 1}`), '展开状态被记入 openMoves');

  u.toggleExpand();                                   // 再点一次收起
  ok((cache['#reason'].innerHTML.match(/<details[^>]*\bopen\b/g) || []).length === 1, '再点一次收起，恢复只展开第一条');

  u.goto(bi + 2); u.goto(bi + 1);                     // 来回切步后折叠状态不丢
  ok((cache['#reason'].innerHTML.match(/<details[^>]*\bopen\b/g) || []).length === 1, '切步重绘后折叠状态稳定');

  u.stepMode = true; u.doSolve();                     // 讲解模式下每步一格，不再有可折叠的批量块
  ok(u.steps.every(s => s.kind !== 'place' || s.moves.length === 1), '讲解模式下批量块退场（每步一格）');
});

section('U11 键盘可达性：棋盘语义、roving tabindex、方向键跟随焦点', () => {
  const u = freshUi();
  u.given = WIKI.slice(); u.doSolve();
  const board = cache['#board'];
  ok(board.getAttribute('role') === 'grid', '棋盘 role=grid');
  ok(board.children.length === 81 && board.children.every(c => c.getAttribute('role') === 'gridcell'), '81 格均为 role=gridcell');
  ok(board.children[u.sel].tabIndex === 0 && board.children.filter((_, i) => i !== u.sel).every(c => c.tabIndex === -1),
    'roving tabindex：只有选中格可 Tab 到达');
  ok(board.children[u.sel].getAttribute('aria-selected') === 'true', '选中格 aria-selected=true');
  const before = u.sel;
  focused.length = 0;
  keyHandler!({ key: 'ArrowRight', target: { tagName: 'DIV' }, preventDefault() {} });
  const expect = ((before / 9) | 0) * 9 + (before + 1) % 9;   // 行内右移（与 ui 内 wrap 逻辑一致）
  ok(u.sel === expect, `方向键右移选中（${before}→${u.sel}）`);
  ok(board.children[expect].tabIndex === 0 && board.children[before].tabIndex === -1, 'tabindex 跟随选中');
  ok(board.children[expect].getAttribute('aria-selected') === 'true', 'aria-selected 跟随选中');
  ok(focused[focused.length - 1] === board.children[expect], '焦点跟随选中格');
});

section('U12 任务在途保护：禁用粒度开关/清空；忙时切换被忽略；空闲切换才按新粒度重算', () => {
  const g = globalThis as unknown as { Worker?: unknown };
  const savedWorker = g.Worker;
  class Controlled { onmessage: any = null; onerror: any = null; sent: any[] = []; terminated = false;
    postMessage(m: any): void { this.sent.push(m); }
    terminate(): void { this.terminated = true; } }
  const inst: Controlled[] = [];
  g.Worker = class extends Controlled { constructor() { super(); inst.push(this); } };
  try {
    const u = freshUi();
    u.given = WIKI.slice(); u.stepMode = false; u.doSolve();
    ok(u.busy && cache['#cMode'].disabled === true && cache['#bClr'].disabled === true && cache['#cMode'].checked === false,
      '任务在途：一步一格开关、清空棋盘均禁用');
    // 程序化绕过 disabled 直接触发 onchange：也应被忽略，不改变模式、不重发任务
    const c = cache['#cMode']; c.checked = true; c.onchange({ target: c });
    ok((u.stepMode as boolean) === false && cache['#cMode'].checked === false && inst[0].sent.length === 1 && inst[0].sent[0].mode === 'fast',
      '在途时切换「一步一格」被忽略：仍只有 1 个 fast 任务，勾选状态回弹');
    cache['#bClr'].onclick();
    ok(u.busy === true && u.pendingCount === 1 && u.given.filter(Boolean).length === 30 && /求解中/.test(cache['#tState'].textContent),
      '在途时清空棋盘被拒绝：盘面、状态标签、pending 都不变（不再出现「已清空却还在忙」）');
    const m1 = inst[0].sent[0];
    inst[0].onmessage({ data: { id: m1.id, data: Sudoku.solve(m1.given, { mode: m1.mode }) } });
    ok(u.busy === false && cache['#cMode'].disabled === false && cache['#bClr'].disabled === false && cache['#bSolve'].disabled === false,
      '任务完成后开关与按钮恢复可用');
    ok(u.stepMode === false && u.steps.some(s => s.kind === 'place' && s.moves.length > 1) && u.steps.every(s => typeof s.round === 'undefined'),
      '返回并展示的是与当前模式一致的 fast 批量步骤（无错配、无 round 标注）');
    // 空闲后真正切换 → 立刻用新粒度重算
    c.checked = true; c.onchange({ target: c });
    ok((u.stepMode as boolean) === true && u.busy === true && inst[0].sent.length === 2 && inst[0].sent[1].mode === 'teach' && u.cur === 0,
      '空闲时勾选「一步一格」：立即按 teach 模式重算并回到开头');
    const m2 = inst[0].sent[1];
    inst[0].onmessage({ data: { id: m2.id, data: Sudoku.solve(m2.given, { mode: m2.mode }) } });
    ok(u.busy === false && u.steps.length > 0 && u.steps.every(s => s.kind !== 'place' || s.moves.length === 1) && u.steps.every(s => typeof s.round === 'number'),
      `重算结果是带原始推理序号的 teach 一步一格（${u.steps.length} 步）`);
    ok(/讲解模式/.test(cache['#diag'].innerHTML) && /第 N 次推理/.test(cache['#diag'].innerHTML), '诊断面板说明一步一格与「第 N 次推理」徽标');
  } finally {
    if (savedWorker === undefined) delete g.Worker; else g.Worker = savedWorker;
  }
});

section('U13 键盘：原生控件保留 Enter/空格的激活行为；棋盘快捷键只在非交互目标生效', () => {
  const u = freshUi();
  ok(/随机出题/.test(cache['#diag'].innerHTML) && !/「随机题」/.test(cache['#diag'].innerHTML), '首屏提示指向真实存在的「随机出题」按钮');
  u.given = WIKI.slice(); u.stepMode = false; u.doSolve();
  let prevented = 0;
  const ev = (key: string, target: any, extra?: any): any => Object.assign({ key, target, preventDefault() { prevented++; } }, extra || {});
  const cur0 = u.cur;
  const btn = { tagName: 'BUTTON', closest: (s: string): any => ({}) };
  keyHandler!(ev('Enter', btn));
  ok(u.cur === cur0 && prevented === 0, '焦点在按钮上按 Enter：不拦截、不前进（交给浏览器原生 click）');
  keyHandler!(ev(' ', { tagName: 'BUTTON', closest: (s: string): any => ({}) }));
  ok(u.cur === cur0 && prevented === 0 && cache['#bPlay'].textContent !== '⏸ 暂停', '焦点在按钮上按空格：不触发自动播放、不 preventDefault');
  keyHandler!(ev('Enter', { tagName: 'SUMMARY', closest: (s: string): any => ({}) }));
  ok(u.cur === cur0 && prevented === 0, '焦点在 <summary> 上按 Enter：不拦截（保留原生展开/收起）');
  keyHandler!(ev(' ', { tagName: 'SUMMARY', closest: (s: string): any => ({}) }));
  ok(u.cur === cur0 && prevented === 0 && cache['#bPlay'].textContent !== '⏸ 暂停', '焦点在 <summary> 上按空格：不触发自动播放');
  const inner = { tagName: 'SPAN', closest: (s: string): any => /button/.test(s) ? {} : null };
  keyHandler!(ev('Enter', inner));
  ok(u.cur === cur0 && prevented === 0, '按钮内部子元素冒泡上来的 Enter 同样放行（closest 命中）');
  const before = u.sel;
  keyHandler!(ev(' ', { tagName: 'INPUT' }));
  ok(u.cur === cur0 && prevented === 0 && u.sel === before, '复选框/滑杆等 INPUT 控件：空格、方向键等交还原生行为');
  keyHandler!(ev('Enter', { tagName: 'DIV' }));
  ok(u.cur === cur0 + 1 && prevented === 1, '棋盘/普通区域按 Enter：仍然前进一步并 preventDefault');
  keyHandler!(ev('Enter', { tagName: 'DIV' }, { isComposing: true }));
  ok(u.cur === cur0 + 1 && prevented === 1, '输入法组字中的 Enter 不触发快捷键');
});

section('U14 资源版本：index.html 两个脚本同一版本；ui.js 把自身 ?v= 传给 Worker', () => {
  const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
  const vm = /dist\/solver\.js\?v=([^"']+)/.exec(html), um = /dist\/ui\.js\?v=([^"']+)/.exec(html);
  ok(!!vm && !!um && vm[1] === um[1], `index.html 的 solver.js / ui.js 使用同一个版本号（${vm ? vm[1] : '缺失'} / ${um ? um[1] : '缺失'}）`);
  ok(!/new Worker\(['"]dist\/worker\.js['"]\)/.test(script), 'ui.js 不再硬编码无版本号的 dist/worker.js');
  const g = globalThis as unknown as { Worker?: unknown };
  const savedWorker = g.Worker, urls: string[] = [];
  g.Worker = class { onmessage: any = null; onerror: any = null; constructor(url: string) { urls.push(url); } postMessage(): void {} terminate(): void {} };
  const doc = document as unknown as { currentScript?: unknown };
  doc.currentScript = { src: 'https://example.test/sudoku/dist/ui.js?v=9' };
  try { freshUi(); } finally { delete doc.currentScript; if (savedWorker === undefined) delete g.Worker; else g.Worker = savedWorker; }
  ok(urls.length === 1 && urls[0] === 'dist/worker.js?v=9', `ui.js?v=9 创建 Worker 时透传版本：${urls[0] || '未创建'}`);
});

section('U15 折叠状态生命周期：展开状态不跨题残留，收起只影响当前步', () => {
  const u = freshUi();
  u.given = WIKI.slice(); u.stepMode = false; u.doSolve();
  const bi = u.steps.findIndex(s => s.kind === 'place' && s.moves.length > 1);
  const n = bi >= 0 ? (u.steps[bi] as PlaceStep).moves.length : 0;
  u.goto(bi + 1); u.toggleExpand();
  ok(n > 1 && u.moveOpen(`${bi}:0`) && u.moveOpen(`${bi}:${n - 1}`), `第一步题内展开全部批量格（${n} 格）并记入 openMoves`);
  const next = Sudoku.generatePuzzle(34);
  u.given = next; u.doSolve();
  ok(u.steps.length > 0 && !u.moveOpen(`${bi}:0`) && !u.moveOpen(`${bi}:${n - 1}`), '换题重新求解后旧题的折叠键被清空，不会把旧展开状态套到新题相同步号上');
  const bi2 = u.steps.findIndex(s => s.kind === 'place' && s.moves.length > 1);
  if (bi2 >= 0) {
    u.goto(bi2 + 1);
    const html = cache['#reason'].innerHTML;
    ok((html.match(/<details[^>]*\bopen\b/g) || []).length === 1, '新题批量步恢复默认：只展开第一条逐格理由');
  }
});

console.log(`\n========== UI 测试 通过 ${pass} / 失败 ${fail} ==========`);
process.exit(fail ? 1 : 0);

export {};
