import { prisma } from '../../prisma/index.js'
import { ApiError, ApiResponse, AsyncHandler } from '../utils/index.js'
import { findLedger, findMemberIds, findOwnGroup, changeGroup, readId } from '../utils/groups.js'
import { settleUp, splitEqually, toPaise } from '../utils/money.js'
import { PUBLIC_USER } from '../utils/publicUser.js'

const METHODS = ['Cash', 'UPI', 'Credit_Card', 'Debit_Card'];

// Works out who pays which part. "shares" is a custom split: [{ userId, amount }].
// Without it, the amount is split equally between "members", or everyone in the group.
const readShares = ({ shares, members }, amountPaise, memberIds) => {
    const isCustom = Array.isArray(shares) && shares.length > 0;
    const chosen = Array.isArray(members) && members.length > 0 ? members : memberIds;
    const people = (isCustom ? shares.map((share) => share?.userId) : chosen).map(Number);

    if (new Set(people).size !== people.length) throw new ApiError(400, 'Each person can be in the split only once');
    if (!people.every((id) => memberIds.includes(id))) throw new ApiError(400, 'Everyone in the split must be in the group');

    const parts = isCustom
        ? shares.map((share) => toPaise(share.amount, 'Each share'))
        : splitEqually(amountPaise, people.length);
    if (parts.reduce((sum, part) => sum + part, 0) !== amountPaise) {
        throw new ApiError(400, 'The shares must add up to the amount');
    }
    return people.map((userId, i) => ({ userId, sharePaise: parts[i] })).filter((share) => share.sharePaise > 0);
};

// createExpense to add an expense : POST /api/expense/create
const createExpense = AsyncHandler(async (req, res) => {
    const description = String(req.body.description ?? '').trim();
    if (!description || description.length > 191) throw new ApiError(400, 'Say what it was for, in up to 191 letters');

    const amountPaise = toPaise(req.body.amount);
    if (amountPaise === 0) throw new ApiError(400, 'Amount must be more than zero');
    const paidById = req.body.paidById === undefined ? req.user.id : readId(req.body.paidById, 'person who paid');

    const expense = await changeGroup(prisma, req.body.groupId, async (tx) => {
        const group = await findOwnGroup(tx, req.body.groupId, req.user.id);
        const memberIds = await findMemberIds(tx, group.id);
        if (!memberIds.includes(paidById)) throw new ApiError(400, 'The person who paid must be in the group');

        const shares = readShares(req.body, amountPaise, memberIds);
        return tx.expense.create({
            data: { groupId: group.id, description, amountPaise, paidById, addedById: req.user.id, shares: { create: shares } },
            include: { shares: true },
        });
    });

    return res.status(201).json(new ApiResponse(201, expense, 'Expense added'));
});

// deleteExpense to remove an expense : DELETE /api/expense/:id
// Only the person who added it, the person who paid, or the group admin can do this
const deleteExpense = AsyncHandler(async (req, res) => {
    const id = readId(req.params.id, 'expense id');

    const expense = await prisma.expense.findUnique({ where: { id } });
    if (!expense) throw new ApiError(404, 'Expense not found');

    await changeGroup(prisma, expense.groupId, async (tx) => {
        const group = await findOwnGroup(tx, expense.groupId, req.user.id);
        if (![expense.addedById, expense.paidById, group.adminId].includes(req.user.id)) {
            throw new ApiError(403, 'Only the person who added or paid it, or the admin, can delete an expense');
        }
        await stopIfSomeoneLeft(tx, group.id, id);
        await tx.expense.delete({ where: { id } }); // its shares go with it
    });

    return res.status(200).json(new ApiResponse(200, { id }, 'Expense deleted'));
});

// Someone can leave only when nothing is owed. Deleting an old expense of theirs would leave a debt nobody can settle.
const stopIfSomeoneLeft = async (tx, groupId, expenseId) => {
    const { memberIds, expenses } = await findLedger(tx, groupId);
    const expense = expenses.find(({ id }) => id === expenseId);
    if (!expense) throw new ApiError(404, 'Expense not found'); // someone else has just deleted it

    const { paidById, shares } = expense;
    if (![paidById, ...shares.map((share) => share.userId)].every((id) => memberIds.includes(id))) {
        throw new ApiError(400, 'Someone in this expense has left the group, so it cannot be deleted');
    }
};

// createPayment to record money that was already paid outside the app : POST /api/payment/create
const createPayment = AsyncHandler(async (req, res) => {
    const receiverId = readId(req.body.receiverId, 'person who got the money');
    const senderId = req.body.senderId === undefined ? req.user.id : readId(req.body.senderId, 'person who paid');
    const amountPaise = toPaise(req.body.amount);
    const paymentMethod = req.body.paymentMethod ?? 'Cash';

    if (amountPaise === 0) throw new ApiError(400, 'Amount must be more than zero');
    if (!METHODS.includes(paymentMethod)) throw new ApiError(400, `Payment method must be one of ${METHODS.join(', ')}`);
    if (senderId === receiverId) throw new ApiError(400, 'You cannot pay yourself');
    if (![senderId, receiverId].includes(req.user.id)) throw new ApiError(403, 'You can record only your own payments');

    const payment = await changeGroup(prisma, req.body.groupId, async (tx) => {
        const group = await findOwnGroup(tx, req.body.groupId, req.user.id);
        const { balances } = await findLedger(tx, group.id);
        if (!balances.has(senderId) || !balances.has(receiverId)) throw new ApiError(400, 'Both people must be in the group');

        // Paying more than is owed is almost always a typing mistake or a second click
        const most = Math.min(-balances.get(senderId), balances.get(receiverId));
        if (amountPaise > most) {
            throw new ApiError(400, most > 0 ? `At most ${(most / 100).toFixed(2)} is owed here` : 'Nothing is owed between these two');
        }
        return tx.transaction.create({
            data: { groupId: group.id, senderId, receiverId, amountPaise, paymentMethod, status: 'SUCCESS' },
        });
    });

    return res.status(201).json(new ApiResponse(201, payment, 'Payment recorded'));
});

// getBalances to see who owes whom, and the history : GET /api/group/:id/balances
const getBalances = AsyncHandler(async (req, res) => {
    const group = await findOwnGroup(prisma, req.params.id, req.user.id);
    const { expenses, payments, balances } = await findLedger(prisma, group.id);

    const settle = settleUp(balances);
    const everyone = new Set([...balances.keys(), ...expenses.map((expense) => expense.addedById)]);
    const people = await prisma.user.findMany({ where: { id: { in: [...everyone] } }, select: PUBLIC_USER });

    const data = {
        currency: group.currecy,
        totalPaise: expenses.reduce((sum, expense) => sum + expense.amountPaise, 0),
        people, // everyone named below, including people who have left
        balances: [...balances].map(([userId, paise]) => ({ userId, paise })),
        settle,
        expenses,
        payments,
    };
    return res.status(200).json(new ApiResponse(200, data, 'Balances found'));
});

export { createExpense, deleteExpense, createPayment, getBalances }
