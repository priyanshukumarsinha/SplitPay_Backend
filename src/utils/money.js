import { ApiError } from './ApiError.js';

// Money is kept as whole paise (or cents), because 0.1 + 0.2 is not 0.3 for a computer.
const HIGHEST = 100_00_00_000; // 1 crore rupees, which also fits the database column

// Reads "250", "250.5" or 250.55 as paise, or stops with a clear message
const toPaise = (value, name = 'Amount') => {
    const text = String(value ?? '').trim();
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(text)) {
        throw new ApiError(400, `${name} must be a number with at most two decimals`);
    }
    const [whole, part = ''] = text.split('.');
    const paise = Number(whole) * 100 + Number(part.padEnd(2, '0'));
    if (paise > HIGHEST) throw new ApiError(400, `${name} is too high`);
    return paise;
};

// Splits paise equally. The first few people pay one paisa more, so the parts always add up.
// Example: 10000 between 3 people is 3334, 3333 and 3333.
const splitEqually = (paise, people) => {
    const base = Math.floor(paise / people);
    const extra = paise % people;
    return Array.from({ length: people }, (_, i) => base + (i < extra ? 1 : 0));
};

// What each person is owed (above zero) or owes (below zero).
// Every expense and payment adds as much as it takes away, so the total is always zero.
const workOutBalances = (memberIds, expenses, payments) => {
    const balances = new Map(memberIds.map((id) => [id, 0]));
    const add = (id, paise) => balances.set(id, (balances.get(id) ?? 0) + paise);

    for (const { paidById, amountPaise, shares } of expenses) {
        add(paidById, amountPaise);
        for (const { userId, sharePaise } of shares) add(userId, -sharePaise);
    }
    for (const { senderId, receiverId, amountPaise } of payments) {
        add(senderId, amountPaise);
        add(receiverId, -amountPaise);
    }
    return balances;
};

// Pays off one circle of people whose balances add up to zero, with at most one payment fewer than people
const settleCircle = (people) => {
    const left = people.map(([id, paise]) => ({ id, paise })).sort((a, b) => a.paise - b.paise);
    const payments = [];
    let from = 0;
    let to = left.length - 1;
    while (from < to) {
        const amountPaise = Math.min(-left[from].paise, left[to].paise);
        payments.push({ from: left[from].id, to: left[to].id, amountPaise });
        left[from].paise += amountPaise;
        left[to].paise -= amountPaise;
        if (left[from].paise === 0) from++;
        if (left[to].paise === 0) to--;
    }
    return payments;
};

const MOST_FOR_EXACT = 12;

// The fewest payments that bring everyone to zero.
// A circle of n people needs n - 1 payments, so the more separate circles we find, the fewer
// payments we need. All ways to form circles are tried for up to 12 people. That number doubles
// with each person, so bigger groups are treated as one circle: correct, but maybe not the fewest.
const settleUp = (balances) => {
    const people = [...balances].filter(([, paise]) => paise !== 0);
    if (people.length > MOST_FOR_EXACT) return settleCircle(people);

    // Each number is a set of people: bit i is on when person i is in it
    const sets = 1 << people.length;
    const sum = new Array(sets).fill(0);
    const circles = new Array(sets).fill(0); // the most circles inside this set
    const last = new Array(sets).fill(0); // who was added last to get there
    for (let set = 1; set < sets; set++) {
        for (let i = 0; i < people.length; i++) {
            if (!(set & (1 << i))) continue;
            const before = set ^ (1 << i);
            sum[set] = sum[before] + people[i][1];
            if (circles[before] >= circles[set]) {
                circles[set] = circles[before];
                last[set] = i;
            }
        }
        if (sum[set] === 0) circles[set]++;
    }

    // Walk back through the best way, and close a circle each time the sum returns to zero
    const payments = [];
    let circle = [];
    for (let set = sets - 1; set > 0; set ^= 1 << last[set]) {
        if (sum[set] === 0 && circle.length > 0) {
            payments.push(...settleCircle(circle));
            circle = [];
        }
        circle.push(people[last[set]]);
    }
    return circle.length > 0 ? [...payments, ...settleCircle(circle)] : payments;
};

export { toPaise, splitEqually, workOutBalances, settleUp };
