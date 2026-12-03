import {
    bombWave, canSwap, closeWave, gravity, hasMove, matchWave, rebuild, seededRandom, shuffle, startBoard, swapWave,
    type Fall, type Random, type Wave,
} from './Board';
import { CELLS, COLORS, EMPTY, Piece, colorOf, kind, type Level } from './Levels';
import { cooldown, SKILLS, type Goal, type Loadout, type Result, type Skill, type Star } from './Profile';

export type Action = { kind: 'swap'; a: number; b: number } | { kind: 'bomb'; center: number } | { kind: 'shuffle' };
export type Phase = 'playing' | 'victory-choice' | 'chasing' | 'revive' | 'finished';
export interface Snapshot {
    board: readonly number[];
    ice: readonly number[];
    score: number;
    steps: number;
    goals: readonly Goal[];
    cd: Readonly<Record<Skill, number>>;
}
export interface Round {
    depth: number;
    removed: number[];
    spawned: number[];
    cracked: number[];
    falls: Fall[];
    beforeFall: Snapshot;
    afterFall: Snapshot;
}
export interface Turn {
    accepted: boolean;
    rounds: Round[];
    rearranged: boolean;
    message?: string;
}
export function rating(score: number, remain: number, level: Level): Star {
    return score >= level.t3 && remain >= 4 ? 3 : score >= level.t2 && remain >= 2 ? 2 : 1;
}

export class Match {
    readonly seed: number;
    readonly aid: number;
    readonly loadout: Loadout;
    board: number[];
    ice = Array<number>(CELLS).fill(0);
    colors = [0, 0, 0, 0, 0];
    delivered = 0;
    score = 0;
    steps: number;
    revives: number;
    cd: Record<Skill, number> = { bomb: 0, shuffle: 0 };
    phase: Phase = 'playing';
    best: Result | null = null;
    result: Result | null = null;
    private extraSteps: number;
    private readonly random: Random;

    constructor(readonly level: Level, loadout: Loadout, seed: number, failures: number, readonly runId: string) {
        this.loadout = { ...loadout, skills: { ...loadout.skills } };
        this.seed = seed;
        this.random = seededRandom(seed);
        this.board = startBoard(level, this.random);
        this.aid = failures >= 2 ? 3 : 0;
        this.extraSteps = this.aid;
        this.steps = 20 + Math.floor(Math.max(level.recommended, loadout.level) / 5) + loadout.bonusStep + this.aid;
        this.revives = loadout.revives;
        for (const cell of level.ice?.cells ?? []) this.ice[cell] = level.ice!.layers;
    }

    get remaining(): number { return Math.max(0, this.steps - this.extraSteps); }

    goals(): Goal[] {
        const goals: Goal[] = [];
        if (this.level.score) goals.push({ name: '分数', value: this.score, need: this.level.score });
        if (this.level.collect) {
            const [color, need] = this.level.collect;
            goals.push({ name: COLORS[color], value: this.colors[color], need });
        }
        if (this.level.ice?.goal) {
            const need = this.level.ice.cells.length * this.level.ice.layers;
            goals.push({ name: '清冰', value: need - this.ice.reduce((sum, layers) => sum + layers, 0), need });
        }
        if (this.level.escort?.length) goals.push({ name: '送达', value: this.delivered, need: this.level.escort.length });
        return goals;
    }

    snapshot(): Snapshot {
        return { board: this.board.slice(), ice: this.ice.slice(), score: this.score, steps: this.steps,
            goals: this.goals(), cd: { ...this.cd } };
    }

    play(action: Action): Turn {
        const turn: Turn = { accepted: false, rounds: [], rearranged: false };
        if ((this.phase !== 'playing' && this.phase !== 'chasing') || this.steps <= 0) return turn;
        if (action.kind !== 'swap' && (!this.loadout.skills[action.kind] || this.cd[action.kind])) return turn;
        if (action.kind === 'shuffle') {
            const candidate = shuffle(this.board, this.random, this.loadout.skills.shuffle === 3);
            if (!candidate) return { ...turn, message: '这次未洗出可用盘面，请重试。' };
            this.board = candidate;
            this.cd.shuffle = cooldown('shuffle', this.loadout.skills.shuffle, this.loadout.chg);
            turn.rearranged = true;
        } else {
            let wave: Wave;
            if (action.kind === 'swap') {
                if (!canSwap(this.board, action.a, action.b)) return { ...turn, message: '这次交换无法消除。' };
                wave = swapWave(this.board, action.a, action.b, this.loadout.extra);
                this.steps--;
                for (const skill of SKILLS) this.cd[skill] = Math.max(0, this.cd[skill] - 1);
            } else {
                if (!Number.isInteger(action.center) || action.center < 0 || action.center >= CELLS) return turn;
                wave = bombWave(this.board, action.center, this.loadout.skills.bomb, this.loadout.extra);
                this.cd.bomb = cooldown('bomb', this.loadout.skills.bomb, this.loadout.chg);
            }
            for (let depth = 1; wave.hits.size; depth++) {
                turn.rounds.push(this.resolve(wave, depth));
                wave = matchWave(this.board);
                if (depth === 8) {
                    if (wave.hits.size) {
                        this.board = rebuild(this.board, this.random);
                        turn.rearranged = true;
                    }
                    break;
                }
                closeWave(wave, this.board, this.loadout.extra);
            }
        }
        this.checkEnd();
        if ((this.phase === 'playing' || this.phase === 'chasing' || this.phase === 'victory-choice')
            && this.steps > 0 && !hasMove(this.board)) {
            this.recoverBoard();
            turn.rearranged = true;
        }
        turn.accepted = true;
        return turn;
    }

    recoverBoard(): void {
        this.board = shuffle(this.board, this.random, false) ?? rebuild(this.board, this.random);
    }

    private resolve(wave: Wave, depth: number): Round {
        const removed: number[] = [];
        const cracked: number[] = [];
        for (const cell of wave.hits) {
            if (wave.spawn.has(cell) || kind(this.board[cell]) === Piece.Escort) continue;
            const color = colorOf(this.board[cell]);
            if (color >= 0) this.colors[color]++;
            if (this.ice[cell] > 0) {
                this.ice[cell]--;
                cracked.push(cell);
            }
            this.board[cell] = EMPTY;
            removed.push(cell);
        }
        for (const [cell, value] of wave.spawn) this.board[cell] = value;
        this.score += Math.round(60 * removed.length * (1 + 0.5 * (depth - 1)) * (1 + 0.02 * (this.loadout.level - 1))) + wave.bonus;
        const beforeFall = this.snapshot();
        const { falls, delivered } = gravity(this.board, this.random);
        this.delivered += delivered;
        return { depth, removed, cracked, spawned: Array.from(wave.spawn.keys()), falls, beforeFall, afterFall: this.snapshot() };
    }

    private record(star: Star): Result {
        return { runId: this.runId, levelId: this.level.id, score: this.score, star, goals: this.goals(), remaining: this.remaining };
    }

    private checkEnd(): void {
        if (this.goals().every(goal => goal.value >= goal.need)) {
            const first = !this.best;
            const candidate = this.record(rating(this.score, this.remaining, this.level));
            if (!this.best || candidate.star > this.best.star
                || (candidate.star === this.best.star && candidate.score > this.best.score)) this.best = candidate;
            if (this.best.star === 3 || this.remaining < 2) this.finish();
            else if (first) this.phase = 'victory-choice';
        } else if (!this.steps) {
            if (this.revives) this.phase = 'revive';
            else this.finish();
        }
    }

    continueChasing(): void {
        if (this.phase === 'victory-choice') this.phase = 'chasing';
    }

    resolveRevive(accept: boolean): void {
        if (this.phase !== 'revive') return;
        if (accept && this.revives > 0) {
            this.revives--;
            this.steps += 3;
            this.extraSteps += 3;
            this.phase = 'playing';
            if (!hasMove(this.board)) this.recoverBoard();
        } else this.finish();
    }

    finish(): void {
        if (!this.best && this.phase !== 'revive' && this.steps > 0) return;
        if (!this.result) this.result = this.best ?? this.record(0);
        this.phase = 'finished';
    }
}
