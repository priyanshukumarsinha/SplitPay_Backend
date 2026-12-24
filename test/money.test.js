import { describe, expect, it } from 'vitest';
import { settleUp, splitEqually, toPaise, workOutBalances } from '../src/utils/money.js';

const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);

// Always gives the same numbers for the same seed, so a failure can be repeated
const randomFrom = (seed) => (below) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
};

const pay = (balances, payments) => {
    const left = new Map(balances);
    for (const { from, to, amountPaise } of payments) {
        expect(amountPaise).toBeGreaterThan(0);
        left.set(from, left.get(from) + amountPaise);
        left.set(to, left.get(to) - amountPaise);
    }
    return [...left.values()];
};

describe('amounts', () => {
    it('are read as exact paise', () => {
        expect([toPaise('250'), toPaise(0.1), toPaise('19.99'), toPaise(1.1), toPaise('0')]).toEqual([25000, 10, 1999, 110, 0]);
    });

    it('are refused when they are not clear', () => {
        for (const bad of ['', null, undefined, -5, '1.234', 'lots', '1e5', '1,000', NaN, Infinity, '99999999']) {
            expect(() => toPaise(bad), String(bad)).toThrow();
        }
    });

    it('are split without losing a paisa', () => {
        expect(splitEqually(10000, 3)).toEqual([3334, 3333, 3333]);
        for (let people = 1; people < 30; people++) expect(sum(splitEqually(99999, people))).toBe(99999);
    });
});

describe('balances', () => {
    it('follow expenses and payments', () => {
        const dinner = { paidById: 1, amountPaise: 9000, shares: [1, 2, 3].map((userId) => ({ userId, sharePaise: 3000 })) };
        const paid = { senderId: 2, receiverId: 1, amountPaise: 1000 };
        expect([...workOutBalances([1, 2, 3], [dinner], [paid])]).toEqual([[1, 5000], [2, -2000], [3, -3000]]);
    });

    it('always add up to zero, in 300 random groups', () => {
        const random = randomFrom(7);
        for (let round = 0; round < 300; round++) {
            const members = Array.from({ length: 1 + random(9) }, (_, i) => i + 1);
            const someone = () => members[random(members.length)];
            const expenses = Array.from({ length: random(12) }, () => {
                const amountPaise = 1 + random(500000);
                const parts = splitEqually(amountPaise, members.length);
                return { paidById: someone(), amountPaise, shares: members.map((userId, i) => ({ userId, sharePaise: parts[i] })) };
            });
            const payments = Array.from({ length: random(5) }, () => ({ senderId: someone(), receiverId: someone(), amountPaise: 1 + random(9000) }));
            expect(sum([...workOutBalances(members, expenses, payments).values()])).toBe(0);
        }
    });
});

describe('settling up', () => {
    it('finds the fewest payments, where paying the largest first does not', () => {
        // 1 and 2 can settle alone, and so can 3, 4 and 5
        const balances = new Map([[1, -700], [2, 700], [3, -500], [4, -400], [5, 900]]);
        const payments = settleUp(balances);
        expect(payments).toHaveLength(3);
        expect(pay(balances, payments)).toEqual([0, 0, 0, 0, 0]);
    });

    it('gives nothing to do when nobody owes', () => {
        expect(settleUp(new Map([[1, 0], [2, 0]]))).toEqual([]);
        expect(settleUp(new Map())).toEqual([]);
    });

    it('clears every debt in random groups, and never needs more than people minus one', () => {
        const random = randomFrom(42);
        for (let round = 0; round < 200; round++) {
            const size = 2 + random(14); // more than 12 uses the simpler way
            const amounts = Array.from({ length: size - 1 }, () => random(20) - 10);
            const balances = new Map([...amounts, -sum(amounts)].map((paise, id) => [id, paise]));
            const payments = settleUp(balances);
            expect(pay(balances, payments).every((paise) => paise === 0)).toBe(true);
            expect(payments.length).toBeLessThan(size);
        }
    });

    it('matches a slow search that tries every order of payments', () => {
        const slowest = (values) => {
            const left = values.filter((v) => v !== 0);
            if (left.length === 0) return 0;
            const [first, ...rest] = left;
            let best = Infinity;
            rest.forEach((other, i) => {
                if (Math.sign(other) === Math.sign(first)) return;
                best = Math.min(best, 1 + slowest(rest.map((v, j) => (i === j ? v + first : v))));
            });
            return best;
        };
        const random = randomFrom(3);
        for (let round = 0; round < 60; round++) {
            const amounts = Array.from({ length: 5 }, () => random(8) - 4);
            const values = [...amounts, -sum(amounts)];
            expect(settleUp(new Map(values.map((paise, id) => [id, paise]))).length, values.join()).toBe(slowest(values));
        }
    });
});
