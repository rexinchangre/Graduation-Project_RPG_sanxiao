import { CELLS, EMPTY, FALLBACK, SIZE, Piece, idx, col, row, colorOf, kind, piece, type Level } from './Levels';

export type Board = number[];
export type Random = (limit: number) => number;
export interface Wave { hits: Set<number>; spawn: Map<number, number>; activated: Set<number>; bonus: number; }
interface Segment { cells: number[]; horizontal: boolean; }
export interface Fall { from: number; to: number; value: number; delivered?: boolean; }

export function seededRandom(seed: number): Random {
    let state = seed >>> 0;
    state = Math.imul(state ^ (state >>> 16), 0x7feb352d);
    state = Math.imul(state ^ (state >>> 15), 0x846ca68b);
    state = (state ^ (state >>> 16)) || 1;
    return limit => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return Math.floor((state >>> 0) * limit / 4294967296);
    };
}

export const edges: Array<[number, number]> = [];
const neighbors: number[][] = Array.from({ length: CELLS }, () => []);
for (let i = 0; i < CELLS; i++) {
    for (const j of [col(i) < SIZE - 1 ? i + 1 : -1, row(i) < SIZE - 1 ? i + SIZE : -1]) {
        if (j < 0) continue;
        edges.push([i, j]);
        neighbors[i].push(j);
        neighbors[j].push(i);
    }
}

export function adjacent(a: number, b: number): boolean { return !!neighbors[a]?.includes(b); }
export function exchange(board: Board, a: number, b: number): void {
    [board[a], board[b]] = [board[b], board[a]];
}

function runAt(board: Board, i: number, horizontal: boolean): number[] {
    const color = colorOf(board[i]);
    if (color < 0) return [];
    const axis = horizontal ? row : col;
    const line = axis(i);
    const stride = horizontal ? 1 : SIZE;
    let first = i;
    let last = i;
    while (first - stride >= 0 && axis(first - stride) === line && colorOf(board[first - stride]) === color) first -= stride;
    while (last + stride < CELLS && axis(last + stride) === line && colorOf(board[last + stride]) === color) last += stride;
    const length = (last - first) / stride + 1;
    return length >= 3 ? Array.from({ length }, (_, k) => first + stride * k) : [];
}

export function runs(board: Board, swapped: number[] = []): Segment[] {
    const cells = swapped.length ? swapped : board.keys();
    const found = new Map<number, Segment>();
    for (const i of cells) {
        for (const horizontal of [true, false]) {
            const matched = runAt(board, i, horizontal);
            if (matched.length) found.set(2 * matched[0] + Number(horizontal), { cells: matched, horizontal });
        }
    }
    // Creator 的 Web 构建会降级展开发生在迭代器上的语法，显式转换后再作为数组使用。
    return Array.from(found.values());
}

export function canSwap(board: Board, a: number, b: number): boolean {
    if (!adjacent(a, b)) return false;
    const first = kind(board[a]);
    const second = kind(board[b]);
    if (first === Piece.Escort || second === Piece.Escort) return false;
    if (first > Piece.Normal || second > Piece.Normal) return true;
    if (board[a] === board[b]) return false;
    exchange(board, a, b);
    const legal = runs(board, [a, b]).length > 0;
    exchange(board, a, b);
    return legal;
}

export const hasMove = (board: Board): boolean => edges.some(([a, b]) => canSwap(board, a, b));
export const stable = (board: Board): boolean => !runs(board).length && hasMove(board);

function fill(fixed: ReadonlyArray<readonly [number, number]>, random: Random, fallback: boolean): Board {
    const board: Board = Array(CELLS).fill(EMPTY);
    for (const [i, value] of fixed) board[i] = value;
    if (fallback) {
        for (const [i, value] of FALLBACK) {
            if (board[i] !== EMPTY) throw new Error('保底交换坐标与预置物冲突');
            board[i] = value;
        }
    }
    for (let i = 0; i < CELLS; i++) {
        if (board[i] !== EMPTY) continue;
        const candidates: number[] = [];
        for (let color = 0; color < 5; color++) {
            board[i] = color;
            if (!runAt(board, i, true).length && !runAt(board, i, false).length) candidates.push(color);
        }
        board[i] = candidates[fallback ? 0 : random(candidates.length)];
    }
    return board;
}

export function startBoard(level: Level, random: Random): Board {
    const fixed: Array<readonly [number, number]> = (level.escort ?? []).map(i => [i, piece(Piece.Escort)]);
    if (level.preset) fixed.push(level.preset);
    for (let attempt = 0; attempt < 50; attempt++) {
        const board = fill(fixed, random, false);
        if (stable(board)) return board;
    }
    return fill(fixed, random, true);
}

export function rebuild(board: Board, random: Random): Board {
    const fixed = Array.from(board.keys()).filter(i => kind(board[i]) === Piece.Escort).map(i => [i, board[i]] as const);
    return fill(fixed, random, true);
}

export function shuffle(board: Board, random: Random, keepSpecials: boolean): Board | null {
    const positions = Array.from(board.keys()).filter(i => kind(board[i]) !== Piece.Escort
        && (!keepSpecials || kind(board[i]) === Piece.Normal));
    for (let attempt = 0; attempt < 20; attempt++) {
        const shuffled = board.slice();
        for (let k = positions.length - 1; k > 0; k--) exchange(shuffled, positions[k], positions[random(k + 1)]);
        if (stable(shuffled)) return shuffled;
    }
    return null;
}

const byCell = (a: number, b: number): number => a - b;
function newWave(): Wave { return { hits: new Set(), spawn: new Map(), activated: new Set(), bonus: 0 }; }

export function matchWave(board: Board, swapped: number[] = []): Wave {
    const wave = newWave();
    const groups: Array<{ cells: Set<number>; segments: Segment[] }> = [];
    for (const segment of runs(board, swapped)) {
        const merged = { cells: new Set(segment.cells), segments: [segment] };
        for (let i = groups.length - 1; i >= 0; i--) {
            if (!segment.cells.some(cell => groups[i].cells.has(cell))) continue;
            for (const cell of groups[i].cells) merged.cells.add(cell);
            merged.segments.push(...groups[i].segments);
            groups.splice(i, 1);
        }
        groups.push(merged);
    }
    for (const { cells, segments } of groups) {
        for (const cell of cells) wave.hits.add(cell);
        const longest = Math.max(...segments.map(segment => segment.cells.length));
        const special = longest >= 5 ? Piece.Rainbow : segments.length > 1 ? Piece.Bomb
            : longest === 4 ? (segments[0].horizontal ? Piece.Horizontal : Piece.Vertical) : Piece.Normal;
        if (special === Piece.Normal) continue;
        const candidates = Array.from(cells).filter(i => kind(board[i]) === Piece.Normal).sort(byCell);
        const crosses = candidates.filter(i => segments.filter(segment => segment.cells.includes(i)).length > 1);
        const straight = segments[0].cells;
        const chosen = [swapped[1], swapped[0], ...crosses, straight[Math.floor((straight.length - 1) / 2)], ...candidates]
            .find(i => candidates.includes(i));
        if (chosen === undefined) continue;
        wave.spawn.set(chosen, piece(special, special === Piece.Rainbow ? 0 : colorOf(board[chosen])));
        wave.bonus += special === Piece.Rainbow ? 250 : special === Piece.Bomb ? 150 : 100;
    }
    return wave;
}

export function area(center: number, rows: number, columns: number, omitCorners = false): number[] {
    const result: number[] = [];
    const halfRows = Math.floor(rows / 2);
    const halfColumns = Math.floor(columns / 2);
    for (let r = Math.max(0, row(center) - halfRows); r <= Math.min(SIZE - 1, row(center) + halfRows); r++) {
        for (let c = Math.max(0, col(center) - halfColumns); c <= Math.min(SIZE - 1, col(center) + halfColumns); c++) {
            if (omitCorners && Math.abs(r - row(center)) === halfRows && Math.abs(c - col(center)) === halfColumns) continue;
            result.push(idx(c, r));
        }
    }
    return result;
}

function lines(center: number, rows: number, columns: number): number[] {
    return Array.from({ length: CELLS }, (_, i) => i).filter(i =>
        (rows > 0 && Math.abs(row(i) - row(center)) <= (rows - 1) / 2)
        || (columns > 0 && Math.abs(col(i) - col(center)) <= (columns - 1) / 2));
}

function addEffect(wave: Wave, board: Board, base: number[], extra: number): void {
    const region = new Set(base);
    for (const cell of region) wave.hits.add(cell);
    const fringe = new Set<number>();
    for (const cell of region) for (const neighbor of neighbors[cell]) fringe.add(neighbor);
    for (const cell of Array.from(fringe).sort(byCell)) {
        if (!extra) break;
        if (wave.hits.has(cell) || kind(board[cell]) === Piece.Escort || wave.spawn.has(cell)) continue;
        wave.hits.add(cell);
        extra--;
    }
}

export function combination(board: Board, a: number, b: number): number[] {
    const [first, second] = [kind(board[a]), kind(board[b])];
    if (first === Piece.Rainbow || second === Piece.Rainbow) {
        if (first === second) return Array.from(board.keys());
        const other = first === Piece.Rainbow ? board[b] : board[a];
        const colored = Array.from(board.keys()).filter(i => colorOf(board[i]) === colorOf(other));
        const type = kind(other);
        if (type === Piece.Normal) return colored;
        const result: number[] = [];
        for (const cell of colored) {
            result.push(...(type === Piece.Bomb ? area(cell, 3, 3)
                : lines(cell, Number(type === Piece.Horizontal), Number(type === Piece.Vertical))));
        }
        return result;
    }
    if (first === Piece.Bomb && second === Piece.Bomb) return area(b, 5, 5);
    if (first === Piece.Bomb || second === Piece.Bomb) return lines(b, 3, 3);
    return lines(b, 1, 1);
}

export function closeWave(wave: Wave, board: Board, extra: number): Wave {
    while (true) {
        const pending = Array.from(wave.hits).filter(i => !wave.activated.has(i) && !wave.spawn.has(i)
            && kind(board[i]) > Piece.Normal && kind(board[i]) <= Piece.Rainbow).sort(byCell);
        if (!pending.length) return wave;
        const i = pending[0];
        const type = kind(board[i]);
        wave.activated.add(i);
        const region = type === Piece.Horizontal ? lines(i, 1, 0) : type === Piece.Vertical ? lines(i, 0, 1)
            : type === Piece.Bomb ? area(i, 3, 3) : [];
        addEffect(wave, board, region, extra);
    }
}

export function swapWave(board: Board, a: number, b: number, extra: number): Wave {
    exchange(board, a, b);
    const first = kind(board[a]);
    const second = kind(board[b]);
    if (!(first || second)) return closeWave(matchWave(board, [a, b]), board, extra);
    const wave = newWave();
    if (first === Piece.Rainbow || second === Piece.Rainbow || (first && second)) {
        wave.activated.add(a);
        wave.activated.add(b);
        addEffect(wave, board, [...combination(board, a, b), a, b], extra);
    } else {
        wave.hits.add(first ? a : b);
    }
    return closeWave(wave, board, extra);
}

export function bombWave(board: Board, center: number, rank: number, extra: number): Wave {
    const wave = newWave();
    const size = rank === 3 ? 5 : 3;
    addEffect(wave, board, area(center, size, size, size === 5), rank >= 2 ? extra : 0);
    return closeWave(wave, board, extra);
}

export function gravity(board: Board, random: Random): { falls: Fall[]; delivered: number } {
    const falls: Fall[] = [];
    let delivered = 0;
    for (let c = 0; c < SIZE; c++) {
        let target = SIZE - 1;
        for (let r = SIZE - 1; r >= 0; r--) {
            const from = idx(c, r);
            const to = idx(c, target);
            const value = board[from];
            if (value === EMPTY) continue;
            if (target === SIZE - 1 && kind(value) === Piece.Escort) {
                delivered++;
                falls.push({ from, to, value, delivered: true });
                continue;
            }
            if (from !== to) falls.push({ from, to, value });
            board[to] = value;
            target--;
        }
        for (let r = 0; r <= target; r++) {
            const to = idx(c, r);
            const value = random(5);
            board[to] = value;
            falls.push({ from: idx(c, r - target - 1), to, value });
        }
    }
    return { falls, delivered };
}
