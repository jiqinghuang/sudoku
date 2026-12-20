"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// 数独求解器测试（源码 src/test.ts → 编译产物 dist/test.js）
// 测试直接 require 同目录的 dist/solver.js 产物——测的就是浏览器实际加载的那份代码。
const Sudoku = require('./solver.js');
const fs = require('fs');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? (pass++, console.log('  PASS ' + m)) : (fail++, console.log('  FAIL ' + m)); };
/* 分段执行：某一段抛出的运行时异常只记一次失败并继续跑完其余段落，
   不会中断整个测试文件（旧版一处异常会吞掉后面所有段落的报告）。 */
function section(name, fn) {
    console.log('\n[' + name + ']');
    try {
        fn();
    }
    catch (e) {
        fail++;
        console.log('  FAIL 段落异常 [' + name + ']：' + e.message);
    }
}
// solve() 的返回是按 status 区分的联合类型；测试断言跟随运行时结果，
// 统一经此解包，保持与原 test.js 相同的松散访问风格。
const solve = (g, opts) => Sudoku.solve(g, opts);
// 固定出题随机种子：整套求解器测试可复现（各段需要特定序列时再显式 setSeed）
Sudoku.setSeed(0x5EED2026);
const parse = (s) => s.replace(/[^0-9]/g, '').split('').map(Number);
const WIKI_G = parse(`530070000600195000098000060800060003400803001700020006060000280000419005000080079`);
const WIKI_S = parse(`534678912672195348198342567859761423426853791713924856961537284287419635345286179`);
/* ---- 朴素 DFS：作为对拍参照（与求解器实现完全独立） ---- */
const PEER = [];
for (let i = 0; i < 81; i++) {
    const r = (i / 9) | 0, c = i % 9, p = [];
    for (let k = 0; k < 9; k++) {
        if (k !== c)
            p.push(r * 9 + k);
        if (k !== r)
            p.push(k * 9 + c);
    }
    const br = (r / 3 | 0) * 3, bc = (c / 3 | 0) * 3;
    for (let k = 0; k < 9; k++) {
        const x = br + ((k / 3) | 0), y = bc + k % 3;
        if (x !== r || y !== c)
            p.push(x * 9 + y);
    }
    PEER.push(p);
}
const naive = (g, lim) => {
    let n = 0;
    const v = g.slice();
    (function rec() {
        if (n >= lim)
            return;
        let i = -1;
        for (let k = 0; k < 81; k++)
            if (!v[k]) {
                i = k;
                break;
            }
        if (i < 0) {
            n++;
            return;
        }
        for (let d = 1; d <= 9; d++) {
            let o = true;
            for (const p of PEER[i])
                if (v[p] === d) {
                    o = false;
                    break;
                }
            if (!o)
                continue;
            v[i] = d;
            rec();
            v[i] = 0;
            if (n >= lim)
                return;
        }
    })();
    return n;
};
const noUnitDup = (g) => {
    for (let i = 0; i < 81; i++)
        if (g[i])
            for (const p of PEER[i])
                if (g[p] === g[i])
                    return false;
    return true;
};
/* 校验一个“解”确实是合法数独，且与谜面一致 */
const validSolution = (v, g) => {
    for (let i = 0; i < 81; i++)
        if (!v[i] || (g[i] && v[i] !== g[i]))
            return false;
    for (let u = 0; u < 9; u++) {
        const rs = new Set(), cs = new Set(), bs = new Set();
        for (let k = 0; k < 9; k++) {
            const ri = u * 9 + k, ci = k * 9 + u;
            const bi = ((u / 3 | 0) * 3 + ((k / 3) | 0)) * 9 + (u % 3) * 3 + k % 3;
            if (rs.has(v[ri]) || cs.has(v[ci]) || bs.has(v[bi]))
                return false;
            rs.add(v[ri]);
            cs.add(v[ci]);
            bs.add(v[bi]);
        }
    }
    return true;
};
let r; // 第 [1] 段求解的经典题结果，后续多段复用
section('1 经典题：唯一解 + 解正确', () => {
    r = solve(WIKI_G);
    ok(r.status === 'ok', 'status=ok (得到 ' + r.status + ')');
    ok(r.final && r.final.join('') === WIKI_S.join(''), '解与标准答案一致');
    ok(r.guesses === 0, '无需试填 (guesses=' + r.guesses + ')');
    ok(r.backtracks === 0, '无试错回溯 (backtracks=' + r.backtracks + ')');
    console.log('    步骤数=' + r.steps.length + '  技巧=' + JSON.stringify(r.stats) + '  回溯=' + r.backtracks);
});
section('2 回放一致性：逐步折叠第 k 步 == 求解器内部第 k 步', () => {
    let bad = 0, badCand = 0;
    for (let k = 0; k <= r.steps.length; k++) {
        const s = Sudoku.stateAt(WIKI_G, r.steps, k);
        const placed = r.steps.slice(0, k).reduce((n, x) => n + (x.kind === 'place' ? x.moves.length : 0), 0);
        const filled = Array.from(s.val).filter(Boolean).length;
        if (filled !== WIKI_G.filter(Boolean).length + placed)
            bad++;
        for (let i = 0; i < 81; i++)
            if (!s.val[i] && !s.cand[i])
                badCand++;
        // 候选集必须是真实可能值的子集（不能含同行列宫已占的数字）
        for (let i = 0; i < 81; i++)
            if (s.val[i] && s.cand[i])
                bad++;
    }
    ok(bad === 0, '每一步的已填格数自洽 (' + bad + ' 处异常)');
    ok(badCand === 0, '过程中无「空且零候选」的矛盾格 (' + badCand + ' 处)');
    const fin = Sudoku.stateAt(WIKI_G, r.steps, r.steps.length);
    ok(Array.from(fin.val).join('') === WIKI_S.join(''), '回放到底 == 标准答案');
});
section('3 每一步的理由与合法性', () => {
    ok(r.steps.every((s) => s.reason && s.reason.length > 20), '每步都有非空理由');
    ok(r.steps.every((s) => s.kind === 'place'
        ? s.moves.every((mv) => mv.reason.includes('【'))
        : s.reason.includes('【')), '每格理由都带技巧标签');
    {
        let bad = 0;
        for (let k = 1; k <= r.steps.length; k++) {
            const st = r.steps[k - 1], s = Sudoku.stateAt(WIKI_G, r.steps, k - 1);
            if (st.kind === 'place') {
                const seen = new Set();
                for (const mv of st.moves) {
                    if (s.val[mv.i])
                        bad++; // 不能重复填
                    if (!(s.cand[mv.i] & (1 << (mv.v - 1))))
                        bad++; // 值必须在当时候选内
                    if (seen.has(mv.i))
                        bad++; // 同一批不能重复填同一格
                    seen.add(mv.i);
                    if (!mv.reason || mv.reason.length < 20)
                        bad++; // 每格都要有理由
                }
            }
            else {
                if (!st.cells.length)
                    bad++;
                if (st.cells.some((i) => s.val[i]))
                    bad++; // 不能排除已填格
                if (st.cells.some((i) => !(s.cand[i] & st.mask)))
                    bad++; // 当时确实含该候选
            }
        }
        ok(bad === 0, '每步都基于当时盘面合法 (' + bad + ' 处异常)');
        const filled = r.steps.reduce((n, s) => n + (s.kind === 'place' ? s.moves.length : 0), 0);
        ok(filled === 81 - WIKI_G.filter(Boolean).length, `填数步数 ${filled} == 空格数 ${81 - WIKI_G.filter(Boolean).length}`);
        // 隐性唯一数的理由里「已填 N 格」必须与实际一致。
        // 注意：批量步改成「按技巧分组的确定格」后，隐性唯一数是 naked 全部填完之后才轮到的技巧，
        // 经典题全程都能用唯一候选数推完（0 条 hidden），因此这里跨多道题取样，而不是只查这一道。
        const parseDots = (s) => s.split('').map(c => c === '.' ? 0 : +c);
        const samples = [WIKI_G,
            parseDots('..46..9......9...8...34.5...5...14...2.....9.7.....856..15.7..4.8.4...3..........'),
            parseDots('.7..28...32....59...........1.....468.4.9.1......3.....6.28..5....9.4.7.1........')];
        for (let t = 0; t < 4; t++)
            samples.push(Sudoku.generatePuzzle([34, 28, 28, 24][t]));
        let wrongCount = 0, hiddenN = 0;
        for (const g of samples) {
            const rr = solve(g);
            if (rr.status !== 'ok')
                continue;
            for (let k = 1; k <= rr.steps.length; k++) {
                const st = rr.steps[k - 1];
                if (st.kind !== 'place')
                    continue;
                const s = Sudoku.stateAt(g, rr.steps, k - 1);
                for (const mv of st.moves) {
                    if (mv.tech !== 'hidden')
                        continue;
                    hiddenN++;
                    const unit = /【(.+?)唯一】/.exec(mv.reason)[1];
                    let u;
                    if (unit.endsWith('行'))
                        u = +unit.slice(1, -1) - 1;
                    else if (unit.endsWith('列'))
                        u = 9 + +unit.slice(1, -1) - 1;
                    else
                        u = 18 + +unit.slice(1, -1) - 1;
                    const filled = Sudoku.UNITS[u].filter(i => s.val[i]).length;
                    if (+/已填 (\d+) 格/.exec(mv.reason)[1] !== filled)
                        wrongCount++;
                }
            }
        }
        ok(hiddenN > 0 && wrongCount === 0, `隐性唯一数理由的「已填 N 格」与实际一致（${hiddenN} 条，${wrongCount} 条错误）`);
        // ui.ts 以 esc() 转义后拼 innerHTML：求解器自由文本不含 HTML 特殊字符是前置约束
        ok(r.steps.every((s) => !/[<>&]/.test(s.reason || '')
            && (s.kind !== 'place' || s.moves.every((mv) => !/[<>&]/.test(mv.reason || '')))), '理由文本不含 HTML 特殊字符（ui 层 esc 的前置约束）');
    }
});
section('4 题目错误（已知数字冲突）', () => {
    const bad = WIKI_G.slice();
    bad[0] = 5;
    bad[1] = 5; // R1C1 和 R1C2 都是 5
    const x = solve(bad);
    ok(x.status === 'invalid', 'status=invalid (得到 ' + x.status + ')');
    ok(/第1行/.test(x.msg) && /R1C1/.test(x.msg) && /R1C2/.test(x.msg), '行重复定位到行: ' + x.msg);
    ok(!/R1C1、R1C1/.test(x.msg), '冲突列表不重复列同一格');
    const col = WIKI_G.slice();
    col[18] = 5; // R3C1 与 R1C1 同列
    const y = solve(col);
    ok(y.status === 'invalid' && /第1列/.test(y.msg), '列重复定位到列: ' + y.msg);
    const box = WIKI_G.slice();
    box[19] = 5; // R3C2 与 R1C1 同宫
    const z = solve(box);
    ok(z.status === 'invalid' && /第1宫/.test(z.msg), '宫重复定位到宫: ' + z.msg);
});
section('5 无解（已知数字不重复，但全局无解）', () => {
    let seed = 424242;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let found = 0, tried = 0, totalBacktracks = 0;
    while (found < 3 && tried < 40000) {
        tried++;
        const p = WIKI_G.slice();
        for (let k = 0; k < 5; k++) {
            const i = (rnd() * 81) | 0;
            p[i] = 1 + ((rnd() * 9) | 0);
        }
        if (!noUnitDup(p))
            continue;
        if (naive(p, 1) !== 0)
            continue; // 确认确实无解
        found++;
        const rr = solve(p);
        totalBacktracks += rr.backtracks;
        ok(rr.status === 'nosol', `无解题 #${found}（${p.filter(Boolean).length} 个已知数字）-> status=nosol`);
        ok(/无解/.test(rr.msg || ''), `  报错文案说明无解: ${(rr.msg || '').slice(0, 46)}…`);
        if (found === 1)
            console.log('    样例谜面: ' + p.slice(0, 9).join('') + ' / ' + p.slice(9, 18).join('') + ' / …');
    }
    ok(found >= 3, `构造出 ${found} 个无解样本（尝试 ${tried} 次）`);
    ok(Number.isInteger(totalBacktracks) && totalBacktracks >= 0, `无解题回溯计数是合法整数 ${totalBacktracks}（回归：NaN）`);
});
section('6 多解', () => {
    let found = 0;
    for (let i = 0; i < 81 && found < 2; i++) {
        const p = WIKI_G.slice();
        p[i] = 0;
        const x = solve(p);
        if (x.status === 'multi') {
            found++;
            ok(/不唯一/.test(x.msg), `挖空第${i}格 -> 报不唯一: ${(x.msg || '').split('\n')[0]}`);
        }
    }
    ok(found >= 1, '至少找到 1 个多解样本 (' + found + ')');
    const p = WIKI_G.slice();
    p[80] = 0; // 最后一格通常是唯一可推的
    ok(solve(p).status === 'ok', '只去掉唯一可推格时仍是唯一解');
});
section('7 边界与性能', () => {
    const t0 = Date.now();
    const empty = solve(new Array(81).fill(0));
    ok(Date.now() - t0 < 8000, `空盘不死循环/不过慢 (${Date.now() - t0}ms, status=${empty.status})`);
    const f = solve(WIKI_S.slice());
    ok(f.status === 'ok' && f.steps.length === 0, '已填满的合法盘返回 ok 且无步骤');
    const badfull = WIKI_S.slice();
    badfull[0] = 1;
    ok(['invalid', 'nosol'].includes(solve(badfull).status), '填满但冲突 -> ' + solve(badfull).status);
    const t1 = Date.now();
    let uniq = 0, gens = 0;
    const clueCounts = [];
    for (const mc of [40, 34, 28, 24]) {
        for (let rep = 0; rep < 3; rep++) {
            const p = Sudoku.generatePuzzle(mc);
            gens++;
            clueCounts.push(p.filter(Boolean).length);
            const sols = Sudoku.findAll(p, 2).solutions;
            const rr = solve(p);
            if (sols.length === 1 && rr.status === 'ok' && rr.final.join('') === sols[0].join(''))
                uniq++;
            else
                console.log('    gen fail mc=' + mc + ' clues=' + p.filter(Boolean).length + ' status=' + rr.status +
                    '\n      puzzle=' + p.map((x) => x || '.').join(''));
        }
    }
    ok(uniq === gens, `生成器 ${gens} 道题全部唯一且解正确 (${uniq}/${gens})，耗时 ${Date.now() - t1}ms`);
    ok(clueCounts.every(c => c >= 24 && c <= 45), 'clue 数在合理区间: ' + clueCounts.join(','));
});
section('8 回归：与朴素 DFS 对拍（防止过度剪枝 / 漏解）', () => {
    let seed = 777;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let mismatch = 0, tested = 0, exact = 0;
    for (let trial = 0; trial < 220; trial++) {
        const order = Array.from({ length: 81 }, (_, i) => i);
        for (let i = 80; i > 0; i--) {
            const j = (rnd() * (i + 1)) | 0;
            [order[i], order[j]] = [order[j], order[i]];
        }
        const p = WIKI_S.slice();
        const mc = 17 + ((rnd() * 26) | 0); // 17~42 个已知数
        for (const i of order) {
            if (p.filter(Boolean).length <= mc)
                break;
            if (rnd() < 0.45)
                p[i] = 0;
        }
        const sols = Sudoku.findAll(p, 3).solutions;
        const a = sols.length;
        const b = naive(p, 3);
        tested++;
        if (sols.some(v => !validSolution(v, p))) {
            mismatch++;
            if (mismatch <= 3)
                console.log(`    非法解 clues=${p.filter(Boolean).length}`);
        }
        if (a !== b) {
            mismatch++;
            if (mismatch <= 3)
                console.log(`    mismatch clues=${p.filter(Boolean).length} findAll=${a} naive=${b}`);
        }
        if (a === b)
            exact++;
        // 同时验证：若 findAll 判唯一，则解必须与终盘一致（题是从 WIKI_S 挖的）
        if (a === 1) {
            const rr = solve(p);
            if (rr.status !== 'ok' || rr.final.join('') !== WIKI_S.join('')) {
                mismatch++;
                console.log('    唯一解不符 clues=' + p.filter(Boolean).length + ' status=' + rr.status);
            }
        }
    }
    ok(mismatch === 0, `${tested} 道随机题与朴素 DFS 解数完全一致 (一致 ${exact}，不符 ${mismatch})`);
});
section('9 技巧回归：隐性数组 / X-Wing 必须能触发（旧版隐性数对是死代码）', () => {
    const parseDots = (s) => s.split('').map(c => c === '.' ? 0 : +c);
    const cases = [
        ['hiddenSub', '..46..9......9...8...34.5...5...14...2.....9.7.....856..15.7..4.8.4...3..........'],
        ['xwing', '.7..28...32....59...........1.....468.4.9.1......3.....6.28..5....9.4.7.1........'],
    ];
    for (const [tech, str] of cases) {
        const g = parseDots(str);
        const rr = solve(g);
        ok(rr.status === 'ok' && (rr.stats[tech] || 0) > 0, `${tech} 被使用 ${rr.stats[tech] || 0} 次，status=${rr.status}`);
        ok(Number.isInteger(rr.backtracks) && rr.backtracks > 0, `${tech} 题确实发生回溯 ${rr.backtracks} 次（回归：NaN/恒 0）`);
        const sols = Sudoku.findAll(g, 2).solutions;
        ok(sols.length === 1 && rr.final.join('') === sols[0].join(''), `${tech} 题唯一解且答案一致`);
    }
});
section('10 批量填数：一步多格、同技巧、互不依赖', () => {
    const multi = r.steps.filter((s) => s.kind === 'place' && s.moves.length > 1);
    const maxN = Math.max(0, ...multi.map((s) => s.moves.length));
    ok(multi.length > 0, `存在多格步骤（${multi.length} 步批量，单步最多 ${maxN} 格）`);
    // 分组回归：以前同一批里 naked 与 hidden 混着塞，单步最多 28 格，逐格讲解被压没
    ok(multi.every((s) => new Set(s.moves.map((m) => m.tech)).size === 1), '每个批量步只含一种技巧（不再混技巧）');
    ok(maxN <= Sudoku.MAX_BATCH, `批量步设上限：单步最多 ${Sudoku.MAX_BATCH} 格（实测最多 ${maxN} 格），复杂推理单独成步、不挤进批量`);
    const totalPlaced = r.steps.reduce((n, s) => n + (s.kind === 'place' ? s.moves.length : 0), 0);
    ok(totalPlaced === 81 - WIKI_G.filter(Boolean).length, `总填格数 ${totalPlaced} == 空格数 ${81 - WIKI_G.filter(Boolean).length}`);
    let bad = 0;
    for (let k = 1; k <= r.steps.length; k++) {
        const st = r.steps[k - 1];
        if (st.kind !== 'place')
            continue;
        const s = Sudoku.stateAt(WIKI_G, r.steps, k - 1);
        const seen = new Set();
        for (const mv of st.moves) {
            if (seen.has(mv.i) || s.val[mv.i] || !(s.cand[mv.i] & (1 << (mv.v - 1))))
                bad++;
            seen.add(mv.i);
        }
    }
    ok(bad === 0, `批量步骤每格都合法且不重复 (${bad} 处异常)`);
    const bi = r.steps.findIndex((s) => s.kind === 'place' && s.moves.length > 1);
    if (bi >= 0) {
        const flipped = r.steps.map((s, i) => i === bi ? Object.assign({}, s, { moves: s.moves.slice().reverse() }) : s);
        const a = Sudoku.stateAt(WIKI_G, r.steps, bi + 1);
        const b = Sudoku.stateAt(WIKI_G, flipped, bi + 1);
        ok(a.val.join('') === b.val.join('') && a.cand.join('') === b.cand.join(''), '批量内顺序不影响回放结果（互不依赖）');
    }
});
section('11 Worker 协议：dist/worker.js 与 ui.ts 的消息契约', () => {
    const src = fs.readFileSync(__dirname + '/worker.js', 'utf8');
    const posted = [];
    const loaded = [];
    const stubSelf = {
        importScripts(u) { loaded.push(u); }, // 测试里 Sudoku 已注入，无需真加载；记录加载的 URL
        postMessage(m) { posted.push(m); },
        onmessage: null,
    };
    // 以参数注入 worker.js 用到的两个自由变量（self / Sudoku）——与浏览器 Worker 内一致
    const initWorker = new Function('self', 'Sudoku', src);
    initWorker(stubSelf, Sudoku);
    ok(loaded.length === 1 && loaded[0] === 'solver.js', 'Worker 无版本查询串时按原样加载 solver.js（兼容直接打开）');
    {
        const loadedV = [];
        const stubV = { location: { search: '?v=3' }, importScripts(u) { loadedV.push(u); }, postMessage() { }, onmessage: null };
        initWorker(stubV, Sudoku);
        ok(loadedV.length === 1 && loadedV[0] === 'solver.js?v=3', 'Worker 继承自身 URL 的 ?v=3 去加载 solver.js?v=3（与页面缓存键同步）');
    }
    const fire = (msg) => { posted.length = 0; stubSelf.onmessage({ data: msg }); return posted[0]; };
    const a = fire({ type: 'solve', given: WIKI_G, id: 7, mode: 'fast' });
    ok(a && a.id === 7 && a.data.status === 'ok', 'solve：回带请求 id，status=ok');
    ok(a.data.final.join('') === WIKI_S.join(''), 'solve：解与标准答案一致');
    ok(JSON.stringify(a.data.steps) === JSON.stringify(solve(WIKI_G, { mode: 'fast' }).steps), 'solve：步骤表与主线程求解完全一致');
    // mode 必须一路透传到 Sudoku.solve：讲解模式下 Worker 也要回一步一格的步骤表
    const a2 = fire({ type: 'solve', given: WIKI_G, id: 10, mode: 'teach' });
    ok(a2 && a2.id === 10 && a2.data.steps.every((s) => s.kind !== 'place' || s.moves.length === 1), 'solve：mode=teach 时 Worker 返回一步一格的步骤表');
    ok(a2.data.steps.length > a.data.steps.length, `solve：teach 步数多于 fast（${a2.data.steps.length} > ${a.data.steps.length}）`);
    ok(a2.data.final.join('') === a.data.final.join(''), 'solve：两种 mode 的终盘一致');
    const a3 = fire({ type: 'solve', given: WIKI_G, id: 11 }); // 老客户端不带 mode
    ok(a3.data.steps.length === a.data.steps.length, 'solve：省略 mode 时与 fast 一致（向后兼容）');
    const b = fire({ type: 'generate', minClues: 34, id: 8 });
    ok(b && b.id === 8 && Array.isArray(b.data) && b.data.length === 81, 'generate：回带 id，产出 81 格谜面');
    ok(b.data.filter(Boolean).length >= 24 && solve(b.data).status === 'ok', 'generate：谜面唯一可解');
    // difficulty 走新式按难度出题：只验证路由（真跑 generateByDifficulty 要几十次挖空，单测太慢），
    // 出题质量由 [7] 段覆盖。这里注入桩，把生成 stub 成固定谜面，只确认 Worker 调对了函数、传对了参数
    const seenDiff = [];
    const stubSelf2 = { importScripts() { }, postMessage(m) { posted.push(m); }, onmessage: null };
    const wrapped = Object.assign({}, Sudoku, { generateByDifficulty: (d) => { seenDiff.push(d); return WIKI_G.slice(); } });
    initWorker(stubSelf2, wrapped);
    posted.length = 0;
    stubSelf2.onmessage({ data: { type: 'generate', difficulty: 'easy', id: 12 } });
    const b2 = posted[0];
    ok(seenDiff.join(',') === 'easy' && b2 && b2.id === 12 && Array.isArray(b2.data) && b2.data.length === 81, 'generate：difficulty 路由到 generateByDifficulty（不走旧 minClues）');
    ok(fire({ type: 'unknown', id: 9 }) === undefined, '未知消息类型被忽略（不回复、不崩溃）');
});
section('12 讲解模式（mode=teach）：一步一格，且与 fast 模式同解同量', () => {
    const given = Sudoku.generatePuzzle(28);
    const fast = solve(given);
    const teach = solve(given, { mode: 'teach' });
    const cells = (x) => x.steps.reduce((n, s) => n + (s.kind === 'place' ? s.moves.length : 0), 0);
    ok(teach.status === 'ok' && teach.steps.length > 0, `teach 求解成功（${teach.steps.length} 步）`);
    ok(teach.batches === fast.steps.length && fast.batches === fast.steps.length, `batches＝原始推理步数（fast ${fast.steps.length} 步，teach 透传 ${teach.batches}）`);
    ok(teach.steps.every((s) => s.kind !== 'place' || s.moves.length === 1), '每步最多填一格');
    ok(teach.steps.length >= fast.steps.length, `teach 步数不少于 fast（${teach.steps.length} >= ${fast.steps.length}）`);
    ok(cells(teach) === cells(fast), `填格总数一致（${cells(teach)} / ${cells(fast)}）`);
    // 排除步不是填数，不该被拆分
    ok(teach.steps.filter((s) => s.kind === 'elim').length === fast.steps.filter((s) => s.kind === 'elim').length, '排除步数量不变（不参与拆分）');
    const fEnd = Array.from(Sudoku.stateAt(given, fast.steps, fast.steps.length).val).join('');
    const tEnd = Array.from(Sudoku.stateAt(given, teach.steps, teach.steps.length).val).join('');
    ok(fEnd === tEnd && tEnd === fast.final.join(''), '两种模式回放到底都是同一个解');
    // 拆分是纯展示层改动：每一步填的值都必须在「拆分后自己那一步」的时刻仍然合法
    let bad = 0;
    for (let k = 1; k <= teach.steps.length; k++) {
        const st = teach.steps[k - 1];
        if (st.kind !== 'place')
            continue;
        const s = Sudoku.stateAt(given, teach.steps, k - 1);
        const mv = st.moves[0];
        if (s.val[mv.i] || !(s.cand[mv.i] & (1 << (mv.v - 1))))
            bad++;
        if (!mv.reason || !mv.reason.includes('【'))
            bad++;
    }
    ok(bad === 0, `拆分后每步仍基于当时盘面合法且带理由（${bad} 处异常）`);
    // 原始推理序号 round：teach 的每一步都能追溯回 fast 表的第几条；同一次推理拆出的多格共享同一个 round
    let roundBad = 0;
    for (const st of teach.steps)
        if (!Number.isInteger(st.round) || st.round < 1 || st.round > fast.steps.length)
            roundBad++;
    if (fast.steps.some((st) => typeof st.round !== 'undefined'))
        roundBad++;
    for (let i = 0; i < fast.steps.length; i++) {
        const f = fast.steps[i];
        const expanded = teach.steps.filter((st) => st.round === i + 1);
        const expect = f.kind === 'place' ? f.moves.length : 1;
        if (expanded.length !== expect)
            roundBad++;
        if (expanded.some((st) => st.tech !== f.tech))
            roundBad++;
    }
    ok(roundBad === 0, `teach 每步带 round 且与 fast 步骤一一对应（${teach.steps.length} 步 → ${fast.steps.length} 次原始推理，异常 ${roundBad} 处）`);
    ok(teach.steps[0].round === 1 && teach.steps[teach.steps.length - 1].round === fast.steps.length, 'round 从 1 递增覆盖到原始推理总数');
    // 异常题在 teach 模式下也不能产生步骤表
    const bad2 = given.slice();
    bad2[0] = bad2[1] = given.find(Boolean);
    const inv = solve(bad2, { mode: 'teach' });
    ok(inv.status !== 'ok' || inv.steps.length === 0, `异常题在 teach 模式下不产生步骤（status=${inv.status}）`);
});
section('13 一步一格：每步挑当前最显眼的一格（技巧基础 + 单元完成度高）', () => {
    const given = WIKI_G; // 用固定谜面，保证可复现
    const fast = solve(given);
    const teach = solve(given, { mode: 'teach' });
    ok(fast.status === 'ok' && teach.status === 'ok', 'fast / teach 求解成功');
    // 取每个步骤在表中的下标（用于回放该步开始时的盘面）
    const kOf = (steps, st) => steps.indexOf(st);
    // 显眼度 = 该格所属行/列/宫中「已填格数」的峰值（该圈填得越满，这格越直观）。
    // 断言排序不变量：同一步（同一批）内按显眼度降序排列，同分保持原扫描顺序。
    // 注意比较范围是「同一步的批次内」——每步结束后盘面就变了，
    // 拿后一步才出现的格来比较是错的（teach 模式下每步只填一格）。
    const peak = (st, i) => {
        const [r, c] = Sudoku.RC(i);
        let best = 0;
        for (const u of [r, 9 + c, 18 + (Math.floor(r / 3) * 3 + Math.floor(c / 3))]) {
            const n = Sudoku.UNITS[u].filter(j => st.val[j]).length;
            if (n > best)
                best = n;
        }
        return best;
    };
    let notSorted = 0, checked = 0, multiSeen = 0;
    for (const st of fast.steps) {
        if (st.kind !== 'place' || st.moves.length < 2)
            continue;
        multiSeen++;
        const s = Sudoku.stateAt(given, fast.steps, kOf(fast.steps, st));
        const scores = st.moves.map((mv) => peak(s, mv.i));
        checked++;
        for (let x = 1; x < scores.length; x++)
            if (scores[x] > scores[x - 1])
                notSorted++; // 必须非递增
    }
    ok(multiSeen > 0 && checked > 0 && notSorted === 0, `批量步内按显眼度降序排列（${checked} 个批量步，逆序 ${notSorted} 处）`);
    ok(multiSeen > 0 && checked > 0, `存在多格批量步可供校验（${multiSeen} 个）`);
    // 效果验证：把排序关掉时应看到不同顺序——用一次朴素扫描做对照，
    // 确认排序确实改变了输出（否则本测试可能只是碰巧全过）
    const naiveFirst = (() => {
        const s0 = Sudoku.stateAt(given, [], 0);
        let firstNaked = -1;
        for (let i = 0; i < 81; i++) {
            if (s0.val[i])
                continue;
            const m = s0.cand[i];
            if (m && !(m & (m - 1))) {
                firstNaked = i;
                break;
            }
        }
        return firstNaked;
    })();
    const actualFirst = fast.steps[0].kind === 'place' ? fast.steps[0].moves[0].i : -1;
    ok(naiveFirst >= 0 && actualFirst >= 0, '对照数据可用（初始盘面存在唯一候选数）');
    const s0 = Sudoku.stateAt(given, [], 0);
    ok(peak(s0, actualFirst) >= peak(s0, naiveFirst), `排序把更显眼的格提到了最前（选中 ${Sudoku.nm(actualFirst)} peak=${peak(s0, actualFirst)} ≥ 朴素首个 ${Sudoku.nm(naiveFirst)} peak=${peak(s0, naiveFirst)}）`);
    // teach 模式下每步一格，界面读到的顺序应与 fast 批内顺序一致
    const teachCells = teach.steps.filter((s) => s.kind === 'place').slice(0, 4)
        .map((s) => s.moves[0].i);
    const fastCells = fast.steps[0].moves.slice(0, 4).map(m => m.i);
    ok(JSON.stringify(teachCells) === JSON.stringify(fastCells), `teach 逐步顺序与 fast 批内顺序一致（${teachCells.map(Sudoku.nm).join(' ')}）`);
    // 效果验证（经典题首盘面固定，可复现）：第 1 步应是中心格 R5C5，
    // 而不是按格号扫描会先遇到的边角 R1C1
    const first = fast.steps[0];
    ok(first.kind === 'place', '第 1 步是填数步');
    const fi = first.kind === 'place' ? first.moves[0].i : -1;
    ok(Sudoku.nm(fi) === 'R5C5', `第 1 步选中中心格 ${Sudoku.nm(fi)}（朴素扫描会先遇到边角 R1C1）`);
});
section('14 难度分级：按实际用到的最高技巧定级，不用线索数', () => {
    // difficultyOf 是纯函数：直接对已知技巧的步骤表断言
    const mk = (tech) => tech === 'guess'
        ? { kind: 'place', moves: [{ i: 0, v: 1, tech: 'guess', reason: 'x', meta: null }], tech: 'guess' }
        : { kind: 'elim', tech, mask: 1, cells: [0], reason: 'x', meta: { units: [], focus: [], marks: {} } };
    const place = { kind: 'place', moves: [{ i: 0, v: 1, tech: 'naked', reason: 'x', meta: null }], tech: 'naked' };
    ok(Sudoku.difficultyOf([place]) === 'easy', '只用唯一候选数 → 简单');
    ok(Sudoku.difficultyOf([place, mk('locked')]) === 'medium', '用到区块摒除 → 中等');
    ok(Sudoku.difficultyOf([place, mk('hiddenSub')]) === 'hard', '用到隐性数组 → 困难');
    ok(Sudoku.difficultyOf([place, mk('xwing')]) === 'hard', '用到 X-Wing → 困难');
    ok(Sudoku.difficultyOf([place, mk('locked'), mk('xwing')]) === 'hard', '高级技巧优先于中级 → 困难');
    ok(Sudoku.difficultyOf([place, mk('guess')]) === 'expert', '含试填 → 专家（最高优先级）');
    ok(Sudoku.difficultyOf([place, mk('locked'), mk('locked'), mk('locked'), mk('locked')]) === 'hard', '排除步够多（≥4）即使无高级技巧也算困难');
    ok(Sudoku.difficultyOf([place, mk('locked'), mk('locked'), mk('locked')]) === 'medium', '排除步不足 4 次仍算中等');
    // 出题：固定种子、每档多抽几次，既验证「请求 = 实际」的命中率，也验证唯一解与耗时上界。
    // 旧版每档只抽一次就断言，且随机种子取自时间：中等/困难偶发抽不中或耗时超阈值时 CI 会随机失败。
    const diffs = ['easy', 'medium', 'hard', 'expert'];
    const DRAWS = 6;
    for (let di = 0; di < diffs.length; di++) {
        const d = diffs[di], label = Sudoku.DIFF_LABEL[d];
        let hit = 0, uniq = 0, maxOne = 0;
        const clueCounts = [];
        const t0 = Date.now();
        for (let i = 0; i < DRAWS; i++) {
            Sudoku.setSeed(0x51E00000 + di * 1009 + i * 7919);
            const t1 = Date.now();
            const p = Sudoku.generateByDifficulty(d);
            maxOne = Math.max(maxOne, Date.now() - t1);
            const got = Sudoku.difficultyOf(solve(p).steps);
            if (got === d)
                hit++;
            if (Sudoku.findAll(p, 2).solutions.length === 1)
                uniq++;
            clueCounts.push(p.filter(Boolean).length);
        }
        const avgMs = Math.round((Date.now() - t0) / DRAWS);
        ok(hit === DRAWS, `「${label}」按钮出题 ${DRAWS} 次全部命中目标难度（${hit}/${DRAWS}，线索 ${Math.min(...clueCounts)}–${Math.max(...clueCounts)}，平均 ${avgMs}ms/次，最慢 ${maxOne}ms）`);
        ok(uniq === DRAWS, `「${label}」出题 ${DRAWS} 次全部唯一解（${uniq}/${DRAWS}）`);
        ok(maxOne < 15000, `「${label}」单次出题最慢 ${maxOne}ms < 15000ms（宽松上界，只拦分钟级卡顿；旧版随机终盘回溯可能远超此值）`);
    }
});
section('15 回归：出题可复现、随机终盘有界、技巧统计不掺失败分支、子集标签精确', () => {
    // 15.1 setSeed 可复现同一串题；同一进程连续取题仍会得到不同题面
    Sudoku.setSeed(0xABCD1234);
    const seq1 = [Sudoku.generatePuzzle(28).join(''), Sudoku.generatePuzzle(28).join(''), Sudoku.generatePuzzle(28).join('')];
    Sudoku.setSeed(0xABCD1234);
    const seq2 = [Sudoku.generatePuzzle(28).join(''), Sudoku.generatePuzzle(28).join(''), Sudoku.generatePuzzle(28).join('')];
    ok(seq1.join('|') === seq2.join('|'), 'setSeed 后重放得到完全相同的 3 道题（测试可复现）');
    const more = [Sudoku.generatePuzzle(28).join(''), Sudoku.generatePuzzle(28).join('')];
    ok(more[0] !== more[1] && more[0] !== seq1[2], '继续出题不会退化成同一道题（随机性仍在推进）');
    // 15.2 旧版随机终盘用 findAll 解稀疏随机盘，种子 3001 的第 23 次调用曾在无解证明上穷举到十几秒以上。
    //      新实现直接随机回溯构造终盘，应稳定、有界、全部唯一可解。
    Sudoku.setSeed(3001);
    const tOld = Date.now();
    let okCount = 0, uniqCount = 0;
    for (let i = 0; i < 23; i++) {
        const p = Sudoku.generatePuzzle(23);
        const rr = solve(p);
        if (rr.status === 'ok' && validSolution(rr.final, p))
            okCount++;
        if (Sudoku.findAll(p, 2).solutions.length === 1)
            uniqCount++;
    }
    const oldMs = Date.now() - tOld;
    ok(okCount === 23 && uniqCount === 23, `种子 3001 连续生成 23 道 23 线索题：全部可解且唯一（${okCount}/${uniqCount}）`);
    ok(oldMs < 12000, `同一批题耗时 ${oldMs}ms < 12000ms（回归：旧版个别种子单次就卡 10 秒～数分钟）`);
    // 15.3 含试填/回溯的题：技巧统计必须与最终步骤表逐项一致（旧版把失败分支的推理也累计进 stats）
    const ex = solve(parse('020060900000708000009000000000000030060209000240000180090001003400500006000004050'));
    const expect = {};
    for (const st of ex.steps) {
        if (st.kind === 'place')
            for (const mv of st.moves)
                expect[mv.tech] = (expect[mv.tech] || 0) + 1;
        else
            expect[st.tech] = (expect[st.tech] || 0) + 1;
    }
    const statKeys = Object.keys(ex.stats).filter((k) => k !== 'backtracks');
    const statMismatch = statKeys.filter((k) => ex.stats[k] !== (expect[k] || 0)).concat(Object.keys(expect).filter(k => !(k in ex.stats)));
    ok(ex.status === 'ok' && ex.guesses === 2 && ex.backtracks === 1, `回归题：含 2 步试填、1 次回溯（status=${ex.status}）`);
    ok(statMismatch.length === 0, `技巧统计 = 最终步骤表计数（stats ${JSON.stringify(ex.stats)}，异常键 ${statMismatch.join(',') || '无'}）`);
    ok(ex.stats.backtracks === ex.backtracks && (ex.stats.guess || 0) === ex.guesses, 'backtracks/guess 作为过程指标单独保留且数值正确');
    // 15.4 数对/三数组：理由标题、步骤 tech 自带的 k、TECH_LABEL 三者一致，不再出现「显性数组」「隐性数组」
    ok(Sudoku.TECH_LABEL('nakedSub', 2) === '显性数对' && Sudoku.TECH_LABEL('nakedSub', 3) === '显性三数组' &&
        Sudoku.TECH_LABEL('hiddenSub', 2) === '隐性数对' && Sudoku.TECH_LABEL('hiddenSub', 3) === '隐性三数组', 'TECH_LABEL 按阶数给出精确标签');
    ok(Sudoku.TECH_LABEL('nakedSub') === '显性数对/三数组' && Sudoku.TECH_LABEL('hiddenSub') === '隐性数对/三数组' && Sudoku.TECH_LABEL('guess') === '试填（非唯一）', '无阶数上下文时使用通用标签（统计面板）；试填文案与界面一致');
    const subsetCases = [
        ['020000000800079000000600003050080041070900300100000700209530000500020004006108002', 'nakedSub', 2],
        ['600000000789000030000600100004030050000005200070080000400760090301900784057040000', 'nakedSub', 3],
        ['009080000028703900103002800040009000090600301000800720000000000017060005000937000', 'hiddenSub', 3],
    ];
    let labelBad = 0;
    const seenLabels = [];
    for (const [str, tech, k] of subsetCases) {
        const rr = solve(parse(str));
        const st = rr.steps.find((s) => s.kind === 'elim' && s.tech === tech && s.k === k);
        if (!st) {
            labelBad++;
            continue;
        }
        const label = Sudoku.TECH_LABEL(st.tech, st.k);
        seenLabels.push(label);
        if (!st.reason.startsWith('【' + label + '】'))
            labelBad++;
        if (/【[^】]*(?<!三)数组】/.test(st.reason))
            labelBad++;
    }
    ok(labelBad === 0 && seenLabels.length === 3, `固定题面的排除步骤：理由标题与标签一致（${seenLabels.join('、')}，异常 ${labelBad}）`);
});
console.log(`\n========== 通过 ${pass} / 失败 ${fail} ==========`);
process.exit(fail ? 1 : 0);
